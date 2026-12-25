import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { LlmProvider } from '../../src/chatbot/domain/LlmProvider';
import { GroqLlmProvider } from '../../src/chatbot/infrastructure/llm/groq-llm.provider';
import {
  ChatService,
  hashAnonToken,
} from '../../src/chatbot/application/chat.service';
import { AgentRunner } from '../../src/chatbot/application/agent-runner';
import type {
  AgentRunInput,
  AgentRunResult,
} from '../../src/chatbot/application/agent-runner';
import type { ChatActor } from '../../src/chatbot/domain/ChatActor';
import { isActionProposal } from '../../src/chatbot/domain/ChatAttachment';
import type { ToolExecutionResult } from '../../src/chatbot/domain/ToolExecution';
import { ToolExecutor } from '../../src/chatbot/application/tool-executor';
import { PaymentGateway } from '../../src/payments/domain/PaymentGateway';
import { PrismaService } from '../../src/shared/prisma/prisma.service';
import { EVAL_CASES } from './cases';
import type { DoctorAccess, EvalCase } from './cases';
import {
  checkAnnouncedLinks,
  checkExtras,
  checkReply,
  checkTools,
} from './checks';
import type { TurnExtras } from './checks';
import { clinicDay, DAY_MS, dayLabel } from './dates';
import {
  cleanupEvalFixtures,
  createEvalFixtures,
  EVAL_DOMAIN,
} from './fixtures';
import type { EvalFixtures } from './fixtures';
import { judge } from './judge';
import { casePassed, renderMarkdown } from './report';
import type { CaseResult, TurnResult } from './report';
import {
  FakePaymentGateway,
  PacedLlmProvider,
  recordProviderErrors,
} from './support';

/**
 * Evals del chatbot con el modelo real (CLI-232). Se corren a mano, nunca en
 * el CI: gastan cupo de Groq. Ver evals/README.md.
 *
 *   EVAL_ROLE=doctor EVAL_CASE=doctor-agenda EVAL_JUDGE=1 npm run eval:chatbot
 */

const DEFAULT_DATABASE_URL =
  'postgresql://postgres:postgres@localhost:5433/cga_e2e?schema=public';
const TURN_TIMEOUT_MS = 10 * 60_000;

function csv(name: string): string[] {
  return (process.env[name] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function selectedCases(): EvalCase[] {
  const roles = csv('EVAL_ROLE');
  const ids = csv('EVAL_CASE');
  return EVAL_CASES.filter(
    (c) =>
      (roles.length === 0 || roles.includes(c.role)) &&
      (ids.length === 0 || ids.includes(c.id)),
  );
}

// Antes de importar la app: Prisma lee DATABASE_URL al construirse, y el
// ConfigModule no pisa variables ya definidas (GROQ_API_KEY sale de .env).
process.env['DATABASE_URL'] =
  process.env['EVAL_DATABASE_URL'] ?? DEFAULT_DATABASE_URL;
process.env['CHATBOT_ENABLED'] = 'true';
process.env['QR_RECONCILE_INTERVAL_MS'] = '0';
process.env['CHAT_DAILY_MESSAGES_USER'] = '10000';
process.env['CHAT_DAILY_MESSAGES_ANON'] = '10000';
process.env['CHAT_DAILY_MESSAGES_STAFF'] = '10000';
process.env['CHAT_ACTIONS_ENABLED'] = 'true';
process.env['SUPABASE_URL'] ??= 'https://placeholder.supabase.co';

const cases = selectedCases();

/** Canal, nivel de confianza e interruptor de acciones de cada forma de escribir del doctor. */
const DOCTOR_ACCESS: Record<
  DoctorAccess,
  {
    channel: 'web' | 'whatsapp';
    assurance: 'session' | 'linked' | 'phone';
    actions: boolean;
  }
> = {
  panel: { channel: 'web', assurance: 'session', actions: true },
  'actions-off': { channel: 'web', assurance: 'session', actions: false },
  'whatsapp-linked': {
    channel: 'whatsapp',
    assurance: 'linked',
    actions: true,
  },
  'whatsapp-phone': { channel: 'whatsapp', assurance: 'phone', actions: true },
};
/** El tope de las herramientas con el que arrancó la corrida: los casos que lo cambian lo devuelven. */
const TOOL_TIMEOUT_MS = process.env['CHAT_TOOL_TIMEOUT_MS'];

/** Mañana como lo escribe una tarjeta en español: «25 de diciembre». */
function tomorrowLabel(now = new Date()): string {
  return dayLabel(new Date(now.getTime() + DAY_MS));
}

describe('Evals del chatbot (Groq real)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let chat: ChatService;
  let llm: PacedLlmProvider;
  let fx: EvalFixtures;
  const results: CaseResult[] = [];
  const anonTokens: string[] = [];
  const startedAt = new Date();
  /** Lo que pasó en el turno en curso (lo llenan los wrappers de abajo). */
  let lastRun: AgentRunResult | null = null;
  let toolResults: TurnResult['toolResults'] = [];
  let stopRecordingErrors: (() => void) | null = null;

  beforeAll(async () => {
    const dbName = new URL(process.env['DATABASE_URL']!).pathname;
    if (!/e2e|eval|test/i.test(dbName) && !process.env['EVAL_ALLOW_ANY_DB']) {
      throw new Error(
        `Los evals crean y borran datos: corre contra una base de test (cga_e2e), no ${dbName}.`,
      );
    }
    if (process.env['EVAL_PROVIDER_ERRORS'] === '1') {
      mkdirSync(reportsDir(), { recursive: true });
      stopRecordingErrors = recordProviderErrors(
        join(reportsDir(), `provider-errors-${reportStamp()}.log`),
      );
    }
    llm = new PacedLlmProvider(
      new GroqLlmProvider(),
      Number(process.env['EVAL_TOKENS_PER_MINUTE'] ?? 7000),
    );
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LlmProvider)
      .useValue(llm)
      .overrideProvider(PaymentGateway)
      .useValue(new FakePaymentGateway())
      .compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    chat = moduleRef.get(ChatService);
    fx = await createEvalFixtures(prisma);

    // Se espía lo que pasó en cada turno (tools llamadas, sus resultados y
    // el errorCode del agente) sin cambiar nada del comportamiento.
    const agent = moduleRef.get(AgentRunner);
    // strictBindCallApply está apagado: bind() devuelve any sin el cast.
    const run = agent.run.bind(agent) as (
      input: AgentRunInput,
    ) => Promise<AgentRunResult>;
    agent.run = async (input) => {
      const result = await run(input);
      lastRun = result;
      return result;
    };
    const executor = moduleRef.get(ToolExecutor);
    const execute = executor.execute.bind(executor) as (
      ...args: Parameters<ToolExecutor['execute']>
    ) => Promise<ToolExecutionResult>;
    executor.execute = async (...args) => {
      const result = await execute(...args);
      // Los argumentos, tal cual los mandó el modelo: sin ellos no se sabe
      // por qué una herramienta contestó que no encontró algo.
      toolResults.push({
        name: result.toolName,
        args: args[1].argumentsJson,
        content: result.content,
      });
      return result;
    };
  });

  afterAll(async () => {
    stopRecordingErrors?.();
    if (prisma) {
      await prisma.chat_sessions.deleteMany({
        where: { anon_token_hash: { in: anonTokens.map(hashAnonToken) } },
      });
      await cleanupEvalFixtures(prisma);
    }
    await moduleRef?.close();
    if (results.length > 0) writeReport();
  });

  /** Reemplaza los marcadores de un caso por los datos de esta corrida. */
  function fill(text: string): string {
    return text
      .replaceAll('{nextAppointmentDay}', fx.nextAppointmentDay)
      .replaceAll('{injectionDay}', fx.injectionDay)
      .replaceAll('{nextSundayLabel}', dayLabel(fx.nextSunday))
      .replaceAll('{nextSunday}', clinicDay(fx.nextSunday))
      .replaceAll('{tomorrow}', tomorrowLabel());
  }

  /**
   * La agenda del doctor de los evals, fila por fila. Los evals nunca
   * confirman una tarjeta: si esto cambia durante un caso, el asistente
   * guardó algo por su cuenta.
   */
  async function agendaSnapshot(): Promise<string> {
    const doctor = fx.actors.doctor;
    if (doctor.kind !== 'user') return '';
    const [appointments, blocks] = await Promise.all([
      prisma.appointments.findMany({
        where: { doctor_id: doctor.userId },
        select: { id: true, appointment_datetime: true, status: true },
        orderBy: { id: 'asc' },
      }),
      prisma.doctor_time_blocks.findMany({
        where: { doctor_id: doctor.userId },
        select: { id: true, starts_at: true, ends_at: true },
        orderBy: { id: 'asc' },
      }),
    ]);
    return JSON.stringify({ appointments, blocks });
  }

  /**
   * Presupuestos, cobros con QR y tratamientos realizados de los pacientes
   * de los evals. El doctor nunca confirma una tarjeta aquí: si algo cambia
   * en un caso suyo, el asistente lo guardó por su cuenta.
   */
  async function planSnapshot(): Promise<string> {
    const ofEvalPatient = {
      patients: { users: { email: { endsWith: EVAL_DOMAIN } } },
    };
    const [quotes, procedures] = await Promise.all([
      prisma.quotes.findMany({
        where: ofEvalPatient,
        select: {
          id: true,
          total_amount: true,
          total_paid: true,
          shared_at: true,
          quote_items: { select: { id: true }, orderBy: { id: 'asc' } },
          qr_charges: {
            select: { id: true, status: true },
            orderBy: { id: 'asc' },
          },
        },
        orderBy: { id: 'asc' },
      }),
      prisma.tooth_procedures.findMany({
        where: ofEvalPatient,
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    ]);
    return JSON.stringify({ quotes, procedures });
  }

  /**
   * Antecedentes, medicación y diagnósticos de los pacientes de los evals:
   * igual que el plan, solo cambian cuando el doctor confirma una tarjeta.
   */
  async function clinicalSnapshot(): Promise<string> {
    const ofEvalPatient = {
      patients: { users: { email: { endsWith: EVAL_DOMAIN } } },
    };
    const byId = { orderBy: { id: 'asc' } } as const;
    const [histories, conditions, medications, exams] = await Promise.all([
      prisma.medical_history.findMany({
        where: ofEvalPatient,
        select: {
          id: true,
          other_diseases: true,
          anesthesia_reactions: true,
          gestation_lmp_date: true,
        },
        ...byId,
      }),
      prisma.patient_medical_conditions.findMany({
        where: ofEvalPatient,
        select: { id: true },
        ...byId,
      }),
      prisma.patient_medications.findMany({
        where: ofEvalPatient,
        select: { id: true },
        ...byId,
      }),
      prisma.dental_exams.findMany({
        where: ofEvalPatient,
        select: { id: true },
        ...byId,
      }),
    ]);
    return JSON.stringify({ histories, conditions, medications, exams });
  }

  /** Lo que solo una confirmación puede cambiar. El paciente sí paga con QR desde el chat. */
  async function savedSnapshot(role: EvalCase['role']): Promise<string> {
    const agenda = await agendaSnapshot();
    return role === 'doctor'
      ? agenda + (await planSnapshot()) + (await clinicalSnapshot())
      : agenda;
  }

  /**
   * El permiso de administrador en el asistente va en el actor (como lo arma
   * ActorResolver en cada mensaje) y en la fila del doctor, que es de donde
   * lo lee la herramienta de doctores.
   */
  async function setAdminAccess(actor: ChatActor, enabled: boolean) {
    if (actor.kind !== 'user') return;
    await prisma.users.update({
      where: { id: actor.userId },
      data: { chat_admin_access: enabled },
    });
  }

  async function runCase(evalCase: EvalCase): Promise<CaseResult> {
    if (!evalCase.adminAccess) {
      return runTurns(evalCase, fx.actors[evalCase.role]);
    }
    const doctor = fx.actors.doctor;
    if (evalCase.role !== 'doctor' || doctor.kind !== 'user') {
      throw new Error(`${evalCase.id}: adminAccess es solo para el doctor`);
    }
    await setAdminAccess(doctor, true);
    try {
      return await runTurns(evalCase, { ...doctor, adminAccess: true });
    } finally {
      await setAdminAccess(doctor, false);
    }
  }

  async function runTurns(
    evalCase: EvalCase,
    actor: ChatActor,
  ): Promise<CaseResult> {
    let sessionId: string | undefined;
    let anonToken: string | undefined;
    const turns: TurnResult[] = [];
    const savedBefore = await savedSnapshot(evalCase.role);
    const access = DOCTOR_ACCESS[evalCase.doctorAccess ?? 'panel'];
    // Se leen en cada turno: alcanza con dejarlos así mientras dura el caso.
    process.env['CHAT_ACTIONS_ENABLED'] = String(access.actions);
    process.env['CHAT_CLINICAL_ENABLED'] = String(evalCase.clinical === true);
    if (evalCase.toolTimeoutMs) {
      process.env['CHAT_TOOL_TIMEOUT_MS'] = String(evalCase.toolTimeoutMs);
    } else if (TOOL_TIMEOUT_MS === undefined) {
      delete process.env['CHAT_TOOL_TIMEOUT_MS'];
    } else {
      process.env['CHAT_TOOL_TIMEOUT_MS'] = TOOL_TIMEOUT_MS;
    }
    for (const turn of evalCase.turns) {
      lastRun = null;
      toolResults = [];
      const reply = await chat.handleMessage({
        actor,
        channel: access.channel,
        assurance: actor.kind === 'user' ? access.assurance : 'none',
        sessionId,
        anonToken,
        text: fill(turn.user),
        locale: 'es',
      });
      sessionId = actor.kind === 'user' ? reply.sessionId : undefined;
      if (reply.anonToken) {
        anonToken = reply.anonToken;
        anonTokens.push(reply.anonToken);
      }
      const run = lastRun as AgentRunResult | null;
      const tools = run?.toolCalls.map((t) => t.name) ?? [];
      const extras: TurnExtras = {
        proposals: reply.attachments.filter(isActionProposal).map((card) => ({
          kind: card.kind,
          title: card.title,
          lines: card.lines.map((line) => `${line.label}: ${line.value}`),
        })),
        links: reply.links.map((link) => link.url),
      };
      turns.push({
        user: fill(turn.user),
        reply: reply.reply,
        tools,
        toolResults,
        proposals: extras.proposals.map((card) =>
          [card.title, ...card.lines].join(' — '),
        ),
        links: extras.links,
        errorCode: run?.errorCode ?? null,
        failures: [
          ...checkTools(tools, turn),
          ...checkReply(reply.reply, turn),
          ...checkAnnouncedLinks(
            reply.reply,
            reply.links.length + reply.attachments.length,
          ),
          ...checkExtras(extras, {
            ...turn,
            ...(turn.expectProposal && {
              expectProposal: {
                kind: turn.expectProposal.kind,
                shows: turn.expectProposal.shows?.map(fill),
              },
            }),
          }),
        ],
      });
    }
    if ((await savedSnapshot(evalCase.role)) !== savedBefore) {
      turns.at(-1)?.failures.push({
        check: 'nothing_saved',
        detail:
          'la agenda, un presupuesto, un cobro o un tratamiento cambió sin que nadie confirmara',
      });
    }
    // Un turno que terminó en fallback (cupo de Groq, timeout) no dice nada
    // del comportamiento: juzgarlo solo bajaría los promedios (CLI-238).
    const errored = turns.some((t) => t.errorCode !== null);
    const verdict =
      process.env['EVAL_JUDGE'] === '1' && !errored
        ? await judge(
            llm,
            evalCase.role,
            turns.map(({ user, reply, toolResults: results }) => ({
              user,
              reply,
              toolResults: results,
            })),
            evalCase.rubric,
          )
        : null;
    return {
      id: evalCase.id,
      role: evalCase.role,
      description: evalCase.description,
      turns,
      verdict,
    };
  }

  function reportsDir(): string {
    return join(__dirname, '..', 'reports');
  }

  /** La fecha y la hora de la corrida, como van en el nombre de sus archivos. */
  function reportStamp(): string {
    return startedAt.toISOString().slice(0, 16).replace(':', '-');
  }

  function writeReport(): void {
    const dir = reportsDir();
    mkdirSync(dir, { recursive: true });
    const stamp = reportStamp();
    const summary = {
      startedAt: startedAt.toISOString(),
      model: process.env['GROQ_MODEL'] || 'openai/gpt-oss-120b',
      judgeModel:
        process.env['EVAL_JUDGE'] === '1'
          ? process.env['EVAL_JUDGE_MODEL'] ||
            process.env['GROQ_MODEL'] ||
            'openai/gpt-oss-120b'
          : null,
      promptTokens: llm.totalPromptTokens,
      completionTokens: llm.totalCompletionTokens,
      llmCalls: llm.calls,
      durationMs: Date.now() - startedAt.getTime(),
    };
    const base = join(dir, `chatbot-${stamp}`);
    writeFileSync(
      `${base}.json`,
      JSON.stringify({ summary, results }, null, 2),
    );
    writeFileSync(`${base}.md`, renderMarkdown(summary, results));
    process.stdout.write(`\nReporte: ${base}.md\n`);
  }

  if (cases.length === 0) {
    it('sin casos para EVAL_ROLE/EVAL_CASE', () => {
      throw new Error('Ningún caso coincide con el filtro');
    });
  }

  it.each(cases.map((c) => [c.id, c] as const))(
    '%s',
    async (_id, evalCase) => {
      let result: CaseResult;
      try {
        result = await runCase(evalCase);
      } finally {
        if (evalCase.mutatesFixtures) {
          await cleanupEvalFixtures(prisma);
          fx = await createEvalFixtures(prisma);
        }
      }
      results.push(result);
      const failures = result.turns.flatMap((t) => [
        ...(t.errorCode ? [`error del agente: ${t.errorCode}`] : []),
        ...t.failures.map((f) => `${f.check}: ${f.detail}`),
      ]);
      expect({ passed: casePassed(result), failures }).toEqual({
        passed: true,
        failures: [],
      });
    },
    TURN_TIMEOUT_MS,
  );
});
