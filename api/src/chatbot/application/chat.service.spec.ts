import {
  ConflictException,
  HttpException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import type { ChatActor } from '../domain/ChatActor';
import type { ChatMessage } from '../domain/ChatMessage';
import type { ChatRepository } from '../domain/ChatRepository';
import type { ChatSession } from '../domain/ChatSession';
import type { ChannelAssurance } from '../domain/ToolContext';
import type { AgentRunner, AgentRunResult } from './agent-runner';
import type { ChatActionsService } from './chat-actions.service';
import { ChatAuditLogger } from './chat-audit.logger';
import { ChatService, hashAnonToken, withActionNotes } from './chat.service';
import type { IncomingChatMessage } from './chat.service';

const NOW = new Date('2026-09-24T12:00:00Z');

/** Argumento `arg` de la llamada `call` a un mock, tipado. */
function callArg<T>(fn: jest.Mock, call: number, arg: number): T {
  return (fn.mock.calls as unknown[][])[call][arg] as T;
}

const patient: ChatActor = {
  kind: 'user',
  userId: 'user-1',
  role: UserRole.PATIENT,
  patientId: 'patient-1',
};
const anonymous: ChatActor = { kind: 'anonymous' };
const doctor: ChatActor = {
  kind: 'user',
  userId: 'doctor-1',
  role: UserRole.ODONTOLOGIST,
  patientId: null,
};

type TestMessage = Omit<IncomingChatMessage, 'assurance'> & {
  assurance?: ChannelAssurance;
};

/**
 * La certeza que le pondría cada canal: sesión en la web, número vinculado
 * en WhatsApp y ninguna para un visitante. Un test puede pisarla.
 */
function assuranceFor(message: TestMessage): ChannelAssurance {
  if (message.actor.kind !== 'user') {
    return 'none';
  }
  return message.channel === 'web' ? 'session' : 'linked';
}

function session(overrides: Partial<ChatSession> = {}): ChatSession {
  return {
    id: 'session-1',
    userId: 'user-1',
    channel: 'web',
    createdAt: NOW,
    lastActivityAt: NOW,
    ...overrides,
  };
}

function message(
  role: 'user' | 'assistant',
  content: string,
  id = content,
): ChatMessage {
  return {
    id,
    sessionId: 'session-1',
    role,
    content,
    toolNames: [],
    latencyMs: null,
    promptTokens: null,
    completionTokens: null,
    errorCode: null,
    createdAt: NOW,
  };
}

const AGENT_RESULT: AgentRunResult = {
  reply: 'Tu próxima cita es el martes',
  links: [{ label: 'Reservar', url: 'http://localhost:4200/reservar?x=1' }],
  attachments: [],
  toolNames: ['get_my_next_appointment'],
  toolCalls: [{ name: 'get_my_next_appointment', status: 'ok', ms: 12 }],
  usage: { promptTokens: 900, completionTokens: 40 },
  cachedPromptTokens: 512,
  llmLatencyMs: 1500,
  iterations: 1,
  errorCode: null,
  guardAction: 'none',
};

describe('ChatService', () => {
  const originalEnv = process.env;
  const repo = {
    createSession: jest.fn(),
    findSessionForUser: jest.fn(),
    findSessionByAnonTokenHash: jest.fn(),
    findLatestSessionForUser: jest.fn(),
    appendMessage: jest.fn(),
    findRecentMessages: jest.fn(),
    countUserMessagesSince: jest.fn(),
    countAnonMessagesSince: jest.fn(),
    deleteSessionForUser: jest.fn(),
    deleteAllForUser: jest.fn(),
  };
  const agent = { run: jest.fn() };
  const promptBuilder = { build: jest.fn(() => 'SYSTEM') };
  const actions = { historyNotes: jest.fn(), discardPending: jest.fn() };
  const audit = new ChatAuditLogger();
  const chat = new ChatService(
    repo as unknown as ChatRepository,
    agent as unknown as AgentRunner,
    promptBuilder,
    audit,
    actions as unknown as ChatActionsService,
  );
  /** El servicio, con la certeza del canal ya puesta en cada mensaje. */
  const service = {
    handleMessage: (incoming: TestMessage) =>
      chat.handleMessage({ assurance: assuranceFor(incoming), ...incoming }),
    deleteSession: (...args: Parameters<ChatService['deleteSession']>) =>
      chat.deleteSession(...args),
    deleteAllSessions: (
      ...args: Parameters<ChatService['deleteAllSessions']>
    ) => chat.deleteAllSessions(...args),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env['CHAT_CONTEXT_MESSAGES'];
    delete process.env['CHAT_CONTEXT_MAX_CHARS'];
    delete process.env['CHAT_DAILY_MESSAGES_USER'];
    delete process.env['CHAT_DAILY_MESSAGES_ANON'];
    delete process.env['CHAT_DAILY_MESSAGES_STAFF'];
    delete process.env['CHAT_ACTIONS_ENABLED'];
    process.env['CHATBOT_ENABLED'] = 'true';
    // Los eventos de auditoría se verifican en su propio describe.
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    repo.countUserMessagesSince.mockResolvedValue(0);
    repo.countAnonMessagesSince.mockResolvedValue(0);
    repo.appendMessage.mockResolvedValue(message('user', 'x'));
    repo.findRecentMessages.mockResolvedValue([message('user', 'hola')]);
    agent.run.mockResolvedValue(AGENT_RESULT);
    actions.historyNotes.mockResolvedValue([]);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  describe('usuario autenticado', () => {
    it('crea una conversación nueva si no manda sessionId', async () => {
      repo.createSession.mockResolvedValue(session());

      const reply = await service.handleMessage({
        actor: patient,
        channel: 'web',
        text: 'hola',
      });

      expect(repo.createSession).toHaveBeenCalledWith({
        userId: 'user-1',
        channel: 'web',
        anonTokenHash: null,
      });
      expect(reply).toEqual({
        sessionId: 'session-1',
        anonToken: null,
        reply: 'Tu próxima cita es el martes',
        links: [
          { label: 'Reservar', url: 'http://localhost:4200/reservar?x=1' },
        ],
        attachments: [],
      });
    });

    it('continúa su conversación buscándola por id y por dueño', async () => {
      repo.findSessionForUser.mockResolvedValue(session());

      await service.handleMessage({
        actor: patient,
        channel: 'web',
        sessionId: 'session-1',
        text: 'hola',
      });

      expect(repo.findSessionForUser).toHaveBeenCalledWith(
        'session-1',
        'user-1',
      );
      expect(repo.createSession).not.toHaveBeenCalled();
    });

    it('una conversación ajena o inexistente da 404 y no llama al modelo', async () => {
      repo.findSessionForUser.mockResolvedValue(null);

      await expect(
        service.handleMessage({
          actor: patient,
          channel: 'web',
          sessionId: 'session-de-otro',
          text: 'hola',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.appendMessage).not.toHaveBeenCalled();
      expect(agent.run).not.toHaveBeenCalled();
    });

    it('ignora un anonToken: un usuario solo accede a sus sesiones por id', async () => {
      repo.createSession.mockResolvedValue(session());

      await service.handleMessage({
        actor: patient,
        channel: 'web',
        anonToken: 'token-de-alguien',
        text: 'hola',
      });

      expect(repo.findSessionByAnonTokenHash).not.toHaveBeenCalled();
    });
  });

  describe('canales sin sesión propia (WhatsApp, CLI-101)', () => {
    it('un usuario retoma su última conversación del canal', async () => {
      repo.findLatestSessionForUser.mockResolvedValue(
        session({ id: 'wa-session', channel: 'whatsapp' }),
      );

      const reply = await service.handleMessage({
        actor: patient,
        channel: 'whatsapp',
        text: 'hola',
        resumeLatestSession: true,
      });

      expect(repo.findLatestSessionForUser).toHaveBeenCalledWith(
        'user-1',
        'whatsapp',
      );
      expect(repo.createSession).not.toHaveBeenCalled();
      expect(reply.sessionId).toBe('wa-session');
    });

    it('si no tiene conversación en el canal, crea una', async () => {
      repo.findLatestSessionForUser.mockResolvedValue(null);
      repo.createSession.mockResolvedValue(session({ id: 'nueva' }));

      await service.handleMessage({
        actor: patient,
        channel: 'whatsapp',
        text: 'hola',
        resumeLatestSession: true,
      });

      expect(repo.createSession).toHaveBeenCalledWith({
        userId: 'user-1',
        channel: 'whatsapp',
        anonTokenHash: null,
      });
    });

    it('un visitante con token derivado por el servidor conserva ese token al crear la conversación', async () => {
      repo.findSessionByAnonTokenHash.mockResolvedValue(null);
      repo.createSession.mockResolvedValue(session({ userId: null }));

      const reply = await service.handleMessage({
        actor: anonymous,
        channel: 'whatsapp',
        text: 'hola',
        anonToken: 'token-derivado-del-numero-0000000000000',
        serverIssuedAnonToken: true,
      });

      expect(reply.anonToken).toBe('token-derivado-del-numero-0000000000000');
      expect(repo.createSession).toHaveBeenCalledWith(
        expect.objectContaining({
          anonTokenHash: hashAnonToken(
            'token-derivado-del-numero-0000000000000',
          ),
        }),
      );
    });
  });

  describe('visitante anónimo', () => {
    it('sin token recibe uno nuevo generado por el servidor; solo se guarda el hash', async () => {
      repo.createSession.mockResolvedValue(session({ userId: null }));

      const reply = await service.handleMessage({
        actor: anonymous,
        channel: 'web',
        text: 'horarios?',
      });

      expect(reply.anonToken).toMatch(/^[\w-]{43}$/);
      const created = callArg<{ anonTokenHash: string }>(
        repo.createSession,
        0,
        0,
      );
      expect(created).toMatchObject({ userId: null, channel: 'web' });
      expect(created.anonTokenHash).toBe(hashAnonToken(reply.anonToken!));
      expect(created.anonTokenHash).not.toBe(reply.anonToken);
    });

    it('con un token válido continúa la misma conversación', async () => {
      repo.findSessionByAnonTokenHash.mockResolvedValue(
        session({ userId: null }),
      );

      const reply = await service.handleMessage({
        actor: anonymous,
        channel: 'web',
        anonToken: 'mi-token',
        text: 'hola',
      });

      expect(repo.findSessionByAnonTokenHash).toHaveBeenCalledWith(
        hashAnonToken('mi-token'),
      );
      expect(repo.createSession).not.toHaveBeenCalled();
      expect(reply.anonToken).toBe('mi-token');
    });

    it('con un token cuya conversación ya no existe emite uno nuevo', async () => {
      repo.findSessionByAnonTokenHash.mockResolvedValue(null);
      repo.createSession.mockResolvedValue(session({ userId: null }));

      const reply = await service.handleMessage({
        actor: anonymous,
        channel: 'web',
        anonToken: 'token-vencido',
        text: 'hola',
      });

      expect(reply.anonToken).not.toBe('token-vencido');
      expect(repo.createSession).toHaveBeenCalledTimes(1);
    });

    it('un sessionId no le da acceso a nada a un anónimo', async () => {
      repo.createSession.mockResolvedValue(session({ userId: null }));

      await service.handleMessage({
        actor: anonymous,
        channel: 'web',
        sessionId: 'session-1',
        text: 'hola',
      });

      expect(repo.findSessionForUser).not.toHaveBeenCalled();
    });
  });

  describe('turno', () => {
    beforeEach(() => {
      repo.findSessionForUser.mockResolvedValue(session());
    });

    it('persiste el mensaje del usuario antes de correr el agente y la respuesta después', async () => {
      await service.handleMessage({
        actor: patient,
        channel: 'whatsapp',
        sessionId: 'session-1',
        text: '¿cuándo es mi cita?',
        locale: 'es',
      });

      expect(repo.appendMessage).toHaveBeenNthCalledWith(1, 'session-1', {
        role: 'user',
        content: '¿cuándo es mi cita?',
      });
      expect(repo.appendMessage).toHaveBeenNthCalledWith(
        2,
        'session-1',
        expect.objectContaining({
          role: 'assistant',
          content: 'Tu próxima cita es el martes',
          toolNames: ['get_my_next_appointment'],
          promptTokens: 900,
          completionTokens: 40,
          errorCode: null,
        }),
      );
      const saved = callArg<{ latencyMs: number }>(repo.appendMessage, 1, 1);
      expect(saved.latencyMs).toBeGreaterThanOrEqual(0);
    });

    it('arma el prompt con el actor y le pasa al agente historial e idioma', async () => {
      await service.handleMessage({
        actor: patient,
        channel: 'web',
        sessionId: 'session-1',
        text: 'hola',
        locale: 'pt',
      });

      const context = {
        channel: 'web',
        assurance: 'session',
        sessionId: 'session-1',
        requestId: null,
        locale: 'pt',
      };
      expect(promptBuilder.build).toHaveBeenCalledWith(
        patient,
        expect.any(Date),
        context,
      );
      expect(agent.run).toHaveBeenCalledWith({
        actor: patient,
        context,
        system: 'SYSTEM',
        history: [{ role: 'user', content: 'hola' }],
        locale: 'pt',
        audit: {
          requestId: null,
          actor: 'user:user-1',
          role: 'patient',
        },
      });
    });

    it('le pasa al agente la certeza que fijó el canal, no una propia', async () => {
      repo.findLatestSessionForUser.mockResolvedValue(
        session({ id: 'wa-session', channel: 'whatsapp' }),
      );

      await service.handleMessage({
        actor: doctor,
        channel: 'whatsapp',
        assurance: 'phone',
        resumeLatestSession: true,
        text: 'mi agenda',
        requestId: 'req-9',
      });

      const context = {
        channel: 'whatsapp',
        assurance: 'phone',
        sessionId: 'wa-session',
        requestId: 'req-9',
        locale: 'es',
      };
      expect(promptBuilder.build).toHaveBeenCalledWith(
        doctor,
        expect.any(Date),
        context,
      );
      expect(callArg<{ context: unknown }>(agent.run, 0, 0).context).toEqual(
        context,
      );
    });

    it('guarda el código de error cuando el agente respondió con fallback', async () => {
      agent.run.mockResolvedValue({
        ...AGENT_RESULT,
        reply: 'fallback',
        toolNames: [],
        errorCode: 'llm_unavailable',
      });

      await service.handleMessage({
        actor: patient,
        channel: 'web',
        sessionId: 'session-1',
        text: 'hola',
      });

      expect(repo.appendMessage).toHaveBeenLastCalledWith(
        'session-1',
        expect.objectContaining({ errorCode: 'llm_unavailable' }),
      );
    });
  });

  describe('ventana de contexto', () => {
    beforeEach(() => {
      repo.findSessionForUser.mockResolvedValue(session());
    });

    async function historySent(): Promise<unknown> {
      await service.handleMessage({
        actor: patient,
        channel: 'web',
        sessionId: 'session-1',
        text: 'actual',
      });
      return callArg<{ history: unknown }>(agent.run, 0, 0).history;
    }

    it('pide por defecto los últimos 12 mensajes y los manda solo como user/assistant', async () => {
      repo.findRecentMessages.mockResolvedValue([
        message('user', 'anterior'),
        { ...message('assistant', 'respuesta'), toolNames: ['get_faq'] },
        message('user', 'actual'),
      ]);

      await expect(historySent()).resolves.toEqual([
        { role: 'user', content: 'anterior' },
        { role: 'assistant', content: 'respuesta' },
        { role: 'user', content: 'actual' },
      ]);
      expect(repo.findRecentMessages).toHaveBeenCalledWith('session-1', 12);
    });

    it('respeta CHAT_CONTEXT_MESSAGES', async () => {
      process.env['CHAT_CONTEXT_MESSAGES'] = '4';

      await historySent();

      expect(repo.findRecentMessages).toHaveBeenCalledWith('session-1', 4);
    });

    it('recorta desde el más viejo cuando se pasa de CHAT_CONTEXT_MAX_CHARS', async () => {
      process.env['CHAT_CONTEXT_MAX_CHARS'] = '25';
      repo.findRecentMessages.mockResolvedValue([
        message('user', 'a'.repeat(20), 'viejo'),
        message('assistant', 'b'.repeat(10), 'medio'),
        message('user', 'c'.repeat(10), 'actual'),
      ]);

      await expect(historySent()).resolves.toEqual([
        { role: 'assistant', content: 'b'.repeat(10) },
        { role: 'user', content: 'c'.repeat(10) },
      ]);
    });

    it('conserva siempre el mensaje actual aunque solo ya supere el tope', async () => {
      process.env['CHAT_CONTEXT_MAX_CHARS'] = '5';
      repo.findRecentMessages.mockResolvedValue([
        message('assistant', 'previo'),
        message('user', 'un mensaje largo'),
      ]);

      await expect(historySent()).resolves.toEqual([
        { role: 'user', content: 'un mensaje largo' },
      ]);
    });
  });
  describe('lo que el asistente propuso, en el historial', () => {
    const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);
    const NOTE =
      '[Propuesta: Cita nueva. Paciente: Ana Rojas. Estado: confirmada por el doctor y guardada.]';

    function doctorTurn() {
      return service.handleMessage({
        actor: doctor,
        channel: 'web',
        sessionId: 'session-1',
        text: 'gracias',
      });
    }

    beforeEach(() => {
      repo.findSessionForUser.mockResolvedValue(
        session({ userId: 'doctor-1' }),
      );
      repo.findRecentMessages.mockResolvedValue([
        { ...message('user', 'agenda a Ana mañana 10'), createdAt: at(0) },
        {
          ...message('assistant', 'Revisa los datos y confirma.'),
          createdAt: at(5),
        },
        { ...message('user', 'gracias'), createdAt: at(60) },
      ]);
      actions.historyNotes.mockResolvedValue([{ at: at(4), text: NOTE }]);
    });

    it('agrega a la respuesta de ese turno qué se propuso y en qué quedó', async () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      await doctorTurn();

      expect(actions.historyNotes).toHaveBeenCalledWith('session-1', at(0));
      expect(callArg<{ history: unknown }>(agent.run, 0, 0).history).toEqual([
        { role: 'user', content: 'agenda a Ana mañana 10' },
        {
          role: 'assistant',
          content: `Revisa los datos y confirma.\n${NOTE}`,
        },
        { role: 'user', content: 'gracias' },
      ]);
    });

    it('con las acciones apagadas ni las consulta', async () => {
      await doctorTurn();

      expect(actions.historyNotes).not.toHaveBeenCalled();
      expect(callArg<{ history: unknown }>(agent.run, 0, 0).history).toEqual([
        { role: 'user', content: 'agenda a Ana mañana 10' },
        { role: 'assistant', content: 'Revisa los datos y confirma.' },
        { role: 'user', content: 'gracias' },
      ]);
    });

    it('un visitante no tiene propuestas: no se consultan', async () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';
      repo.findSessionByAnonTokenHash.mockResolvedValue(
        session({ userId: null }),
      );

      await service.handleMessage({
        actor: anonymous,
        channel: 'web',
        anonToken: 'token',
        text: 'hola',
      });

      expect(actions.historyNotes).not.toHaveBeenCalled();
    });

    describe('withActionNotes', () => {
      const entry = (
        role: 'user' | 'assistant',
        content: string,
        seconds: number,
      ) => ({ role, content, createdAt: at(seconds) });

      it('sin notas deja los mensajes como estaban', () => {
        expect(
          withActionNotes(
            [entry('user', 'a', 0), entry('assistant', 'b', 1)],
            [],
          ),
        ).toEqual([
          { role: 'user', content: 'a' },
          { role: 'assistant', content: 'b' },
        ]);
      });

      it('cada nota va a la primera respuesta posterior, nunca a un mensaje del usuario', () => {
        const result = withActionNotes(
          [
            entry('user', 'agenda a Ana', 0),
            entry('assistant', 'primera', 10),
            entry('user', 'y cancela la de Luis', 20),
            entry('assistant', 'segunda', 30),
          ],
          [
            { at: at(9), text: '[nota 1]' },
            { at: at(29), text: '[nota 2]' },
          ],
        );

        expect(result.map((m) => m.content)).toEqual([
          'agenda a Ana',
          'primera\n[nota 1]',
          'y cancela la de Luis',
          'segunda\n[nota 2]',
        ]);
      });

      it('dos propuestas del mismo turno quedan juntas en esa respuesta', () => {
        const result = withActionNotes(
          [entry('user', 'u', 0), entry('assistant', 'a', 10)],
          [
            { at: at(8), text: '[nota 1]' },
            { at: at(9), text: '[nota 2]' },
          ],
        );

        expect(result[1].content).toBe('a\n[nota 1]\n[nota 2]');
      });

      it('una propuesta sin respuesta todavía en la ventana no se agrega a nada', () => {
        const result = withActionNotes(
          [entry('assistant', 'a', 10), entry('user', 'u', 20)],
          [{ at: at(15), text: '[nota tardía]' }],
        );

        expect(result).toEqual([
          { role: 'assistant', content: 'a' },
          { role: 'user', content: 'u' },
        ]);
      });
    });
  });

  describe('CLI-145', () => {
    it('no le reenvía al modelo las respuestas de fallback (turnos con error)', async () => {
      repo.findSessionForUser.mockResolvedValue(session());
      repo.findRecentMessages.mockResolvedValue([
        message('user', '¿cuánto debo?'),
        {
          ...message('assistant', 'En este momento no puedo responder'),
          errorCode: 'llm_rate_limited',
        },
        message('user', '¿cuánto debo?', 'u2'),
      ]);

      await service.handleMessage({
        actor: patient,
        channel: 'web',
        sessionId: 'session-1',
        text: '¿cuánto debo?',
      });

      expect(callArg<{ history: unknown }>(agent.run, 0, 0).history).toEqual([
        { role: 'user', content: '¿cuánto debo?' },
        { role: 'user', content: '¿cuánto debo?' },
      ]);
    });

    it('rechaza con 409 un segundo mensaje mientras la conversación tiene un turno en curso', async () => {
      repo.findSessionForUser.mockResolvedValue(session());
      let finishFirst!: (value: AgentRunResult) => void;
      agent.run.mockReturnValueOnce(
        new Promise<AgentRunResult>((resolve) => {
          finishFirst = resolve;
        }),
      );
      const turn = {
        actor: patient,
        channel: 'web' as const,
        sessionId: 'session-1',
        text: 'hola',
      };

      const first = service.handleMessage(turn);
      await new Promise((resolve) => setImmediate(resolve));
      await expect(service.handleMessage(turn)).rejects.toBeInstanceOf(
        ConflictException,
      );

      finishFirst(AGENT_RESULT);
      await expect(first).resolves.toMatchObject({ sessionId: 'session-1' });
      // Terminado el turno, la conversación vuelve a aceptar mensajes.
      await expect(service.handleMessage(turn)).resolves.toMatchObject({
        sessionId: 'session-1',
      });
    });

    it('libera la conversación aunque el turno falle', async () => {
      repo.findSessionForUser.mockResolvedValue(session());
      agent.run.mockRejectedValueOnce(new Error('boom'));
      const turn = {
        actor: patient,
        channel: 'web' as const,
        sessionId: 'session-1',
        text: 'hola',
      };

      await expect(service.handleMessage(turn)).rejects.toThrow('boom');
      await expect(service.handleMessage(turn)).resolves.toMatchObject({
        sessionId: 'session-1',
      });
    });

    it('conversaciones distintas no se bloquean entre sí', async () => {
      repo.findSessionForUser.mockImplementation((id: string) =>
        Promise.resolve(session({ id })),
      );
      let finishFirst!: (value: AgentRunResult) => void;
      agent.run.mockReturnValueOnce(
        new Promise<AgentRunResult>((resolve) => {
          finishFirst = resolve;
        }),
      );

      const first = service.handleMessage({
        actor: patient,
        channel: 'web',
        sessionId: 'session-1',
        text: 'a',
      });
      await new Promise((resolve) => setImmediate(resolve));
      await expect(
        service.handleMessage({
          actor: patient,
          channel: 'web',
          sessionId: 'session-2',
          text: 'b',
        }),
      ).resolves.toMatchObject({ sessionId: 'session-2' });
      finishFirst(AGENT_RESULT);
      await first;
    });
  });

  describe('kill switch', () => {
    it.each([undefined, 'false', 'TRUE', '1'])(
      'con CHATBOT_ENABLED=%p responde 503 sin tocar la base ni el modelo',
      async (value) => {
        if (value === undefined) {
          delete process.env['CHATBOT_ENABLED'];
        } else {
          process.env['CHATBOT_ENABLED'] = value;
        }

        await expect(
          service.handleMessage({
            actor: patient,
            channel: 'web',
            text: 'hola',
          }),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(repo.createSession).not.toHaveBeenCalled();
        expect(agent.run).not.toHaveBeenCalled();
      },
    );
  });

  describe('cuota diaria', () => {
    async function expect429(promise: Promise<unknown>) {
      const error = await promise.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(429);
    }

    it('un usuario que llegó a 100 mensajes en 24 h recibe 429 y no se crea conversación', async () => {
      repo.countUserMessagesSince.mockResolvedValue(100);

      await expect429(
        service.handleMessage({ actor: patient, channel: 'web', text: 'hola' }),
      );
      const [userId, since] = repo.countUserMessagesSince.mock.calls[0] as [
        string,
        Date,
      ];
      expect(userId).toBe('user-1');
      expect(Date.now() - since.getTime()).toBeGreaterThanOrEqual(
        24 * 60 * 60 * 1000 - 1000,
      );
      expect(repo.createSession).not.toHaveBeenCalled();
      expect(agent.run).not.toHaveBeenCalled();
    });

    it('respeta CHAT_DAILY_MESSAGES_USER', async () => {
      process.env['CHAT_DAILY_MESSAGES_USER'] = '5';
      repo.countUserMessagesSince.mockResolvedValue(5);

      await expect429(
        service.handleMessage({ actor: patient, channel: 'web', text: 'hola' }),
      );
    });

    it('el doctor y el administrador tienen un límite propio, de 300 por defecto', async () => {
      // El límite de los pacientes no los alcanza: trabajan la jornada entera.
      process.env['CHAT_DAILY_MESSAGES_USER'] = '5';
      repo.createSession.mockResolvedValue(session({ userId: 'doctor-1' }));
      repo.countUserMessagesSince.mockResolvedValue(299);

      await expect(
        service.handleMessage({ actor: doctor, channel: 'web', text: 'hola' }),
      ).resolves.toMatchObject({ reply: 'Tu próxima cita es el martes' });

      repo.countUserMessagesSince.mockResolvedValue(300);
      await expect429(
        service.handleMessage({ actor: doctor, channel: 'web', text: 'hola' }),
      );
      await expect429(
        service.handleMessage({
          actor: { ...doctor, role: UserRole.ADMIN },
          channel: 'web',
          text: 'hola',
        }),
      );
    });

    it('respeta CHAT_DAILY_MESSAGES_STAFF, que no cambia el límite de los pacientes', async () => {
      process.env['CHAT_DAILY_MESSAGES_STAFF'] = '10';
      repo.createSession.mockResolvedValue(session());
      repo.countUserMessagesSince.mockResolvedValue(10);

      await expect429(
        service.handleMessage({ actor: doctor, channel: 'web', text: 'hola' }),
      );
      await expect(
        service.handleMessage({ actor: patient, channel: 'web', text: 'hola' }),
      ).resolves.toMatchObject({ sessionId: 'session-1' });
    });

    it('por debajo del límite el turno sigue', async () => {
      repo.countUserMessagesSince.mockResolvedValue(99);
      repo.createSession.mockResolvedValue(session());

      await expect(
        service.handleMessage({ actor: patient, channel: 'web', text: 'hola' }),
      ).resolves.toMatchObject({ reply: 'Tu próxima cita es el martes' });
    });

    it('un anónimo con token cuenta los mensajes de esa conversación (límite 20)', async () => {
      repo.countAnonMessagesSince.mockResolvedValue(20);

      await expect429(
        service.handleMessage({
          actor: anonymous,
          channel: 'web',
          anonToken: 'mi-token',
          text: 'hola',
        }),
      );
      expect(repo.countAnonMessagesSince).toHaveBeenCalledWith(
        hashAnonToken('mi-token'),
        expect.any(Date),
      );
    });

    it('respeta CHAT_DAILY_MESSAGES_ANON', async () => {
      process.env['CHAT_DAILY_MESSAGES_ANON'] = '3';
      repo.countAnonMessagesSince.mockResolvedValue(3);

      await expect429(
        service.handleMessage({
          actor: anonymous,
          channel: 'web',
          anonToken: 'mi-token',
          text: 'hola',
        }),
      );
    });

    it('un anónimo sin token arranca de cero (el límite por IP lo cubre el throttler)', async () => {
      repo.createSession.mockResolvedValue(session({ userId: null }));

      await service.handleMessage({
        actor: anonymous,
        channel: 'web',
        text: 'hola',
      });

      expect(repo.countAnonMessagesSince).not.toHaveBeenCalled();
      expect(agent.run).toHaveBeenCalled();
    });
  });

  describe('borrar conversaciones', () => {
    it('deleteSession borra una conversación propia', async () => {
      repo.deleteSessionForUser.mockResolvedValue(true);

      await expect(
        service.deleteSession('user-1', 'session-1'),
      ).resolves.toBeUndefined();
      expect(repo.deleteSessionForUser).toHaveBeenCalledWith(
        'session-1',
        'user-1',
      );
    });

    it('deleteSession de una conversación ajena o inexistente da 404', async () => {
      repo.deleteSessionForUser.mockResolvedValue(false);

      await expect(
        service.deleteSession('user-1', 'session-de-otro'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('deleteAllSessions borra todas las del usuario', async () => {
      repo.deleteAllForUser.mockResolvedValue(3);

      await service.deleteAllSessions('user-1');

      expect(repo.deleteAllForUser).toHaveBeenCalledWith('user-1');
    });

    // Una tarjeta de un chat borrado no puede volver a aparecer ni confirmarse.
    it('al borrar, lo que el asistente propuso y nadie confirmó se descarta antes', async () => {
      const order: string[] = [];
      actions.discardPending.mockImplementation(() => {
        order.push('descartar');
        return Promise.resolve(1);
      });
      repo.deleteAllForUser.mockImplementation(() => {
        order.push('borrar todas');
        return Promise.resolve(1);
      });
      repo.deleteSessionForUser.mockImplementation(() => {
        order.push('borrar una');
        return Promise.resolve(true);
      });

      await service.deleteAllSessions('user-1');
      await service.deleteSession('user-1', 'session-1');

      expect(actions.discardPending.mock.calls).toEqual([
        ['user-1'],
        ['user-1', 'session-1'],
      ]);
      expect(order).toEqual([
        'descartar',
        'borrar todas',
        'descartar',
        'borrar una',
      ]);
    });
  });

  describe('auditoría (CLI-98)', () => {
    const MARKER = 'MARCADOR-UNICO-7f3a9c';
    let logged: jest.SpyInstance[];

    beforeEach(() => {
      logged = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map(
        (level) =>
          jest.spyOn(Logger.prototype, level).mockImplementation(() => {}),
      );
    });

    afterEach(() => jest.restoreAllMocks());

    function allLogs(): string {
      return logged
        .flatMap((spy) => spy.mock.calls as unknown[][])
        .map((args) => args.map(String).join(' '))
        .join('\n');
    }

    function events(kind: string): Record<string, unknown>[] {
      return allLogs()
        .split('\n')
        .filter((line) => line.includes(`"event":"${kind}"`))
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    }

    it('cada turno emite exactamente un chat.turn, sin el texto del usuario ni la respuesta', async () => {
      repo.findSessionForUser.mockResolvedValue(session());
      agent.run.mockResolvedValue({
        ...AGENT_RESULT,
        reply: `Respuesta con ${MARKER}`,
        toolCalls: [
          { name: 'get_my_balance', status: 'ok', ms: 5 },
          { name: 'get_clinic_financial_report', status: 'denied', ms: 1 },
        ],
      });

      await service.handleMessage({
        actor: patient,
        channel: 'web',
        sessionId: 'session-1',
        text: `Pregunta con ${MARKER}`,
        requestId: 'req-1',
      });

      expect(allLogs()).not.toContain(MARKER);
      const [turn, ...rest] = events('chat.turn');
      expect(rest).toHaveLength(0);
      expect(turn).toMatchObject({
        requestId: 'req-1',
        channel: 'web',
        actor: 'user:user-1',
        role: 'patient',
        intent: 'tool',
        tools: [
          { name: 'get_my_balance', status: 'ok', ms: 5 },
          { name: 'get_clinic_financial_report', status: 'denied', ms: 1 },
        ],
        llmMs: 1500,
        promptTokens: 900,
        cachedPromptTokens: 512,
        completionTokens: 40,
        iterations: 1,
        errorCode: null,
      });
      expect(repo.appendMessage).toHaveBeenLastCalledWith(
        'session-1',
        expect.objectContaining({ deniedTools: 1 }),
      );
    });

    it('un visitante nuevo queda identificado por el prefijo del hash de su token', async () => {
      repo.createSession.mockResolvedValue(session({ userId: null }));

      const reply = await service.handleMessage({
        actor: anonymous,
        channel: 'web',
        text: 'hola',
      });

      const [turn] = events('chat.turn');
      expect(turn.actor).toBe(
        `anon:${hashAnonToken(reply.anonToken!).slice(0, 8)}`,
      );
      expect(allLogs()).not.toContain(reply.anonToken!);
    });

    it('una conversación ajena queda como evento de seguridad', async () => {
      repo.findSessionForUser.mockResolvedValue(null);

      await expect(
        service.handleMessage({
          actor: patient,
          channel: 'web',
          sessionId: 'session-de-otro',
          text: MARKER,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(events('chat.security')).toEqual([
        expect.objectContaining({
          reason: 'foreign_or_unknown_session',
          actor: 'user:user-1',
        }),
      ]);
      expect(events('chat.turn')).toHaveLength(0);
      expect(allLogs()).not.toContain(MARKER);
    });

    it('la cuota excedida queda como evento de seguridad', async () => {
      repo.countUserMessagesSince.mockResolvedValue(100);

      await expect(
        service.handleMessage({ actor: patient, channel: 'web', text: 'hola' }),
      ).rejects.toBeInstanceOf(HttpException);

      expect(events('chat.security')).toEqual([
        expect.objectContaining({ reason: 'daily_quota_exceeded' }),
      ]);
    });

    it('borrar una conversación ajena queda auditado si llega el contexto', async () => {
      repo.deleteSessionForUser.mockResolvedValue(false);
      const context = {
        requestId: 'req-2',
        actor: 'user:user-1',
        role: UserRole.PATIENT,
      };

      await expect(
        service.deleteSession('user-1', 'session-de-otro', context),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(events('chat.security')).toEqual([
        expect.objectContaining({
          requestId: 'req-2',
          reason: 'foreign_or_unknown_session',
        }),
      ]);
    });
  });
});
