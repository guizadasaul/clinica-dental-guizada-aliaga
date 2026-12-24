import { Logger } from '@nestjs/common';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import type { ChatActor } from '../domain/ChatActor';
import {
  LlmInvalidResponseError,
  LlmRateLimitedError,
  LlmUnavailableError,
} from '../domain/LlmProvider';
import type { LlmMessage, LlmToolCall } from '../domain/LlmProvider';
import type {
  ToolExecutionPort,
  ToolExecutionResult,
} from '../domain/ToolExecution';
import { AgentRunner, NO_CARD_YET } from './agent-runner';
import { fallbackReply } from './fallback-reply';
import { actionReply, noProposalReply } from './reply-links';
import {
  FakeLlmProvider,
  textResponse,
  toolCallResponse,
} from './testing/fake-llm.provider';
import { WEB_SESSION, WHATSAPP_LINKED } from './testing/tool-contexts';

const patient: ChatActor = {
  kind: 'user',
  userId: 'user-1',
  role: UserRole.PATIENT,
  patientId: 'patient-1',
};

const HISTORY: LlmMessage[] = [{ role: 'user', content: '¿cuánto debo?' }];

const TOOL_DEFINITIONS = [
  { name: 'get_my_balance', description: 'saldo', parameters: {} },
];

function toolsPort(
  execute: (call: LlmToolCall) => ToolExecutionResult = (call) => ({
    toolName: call.name,
    status: 'ok',
    content: JSON.stringify({ data: { tool: call.name } }),
    links: [],
    attachments: [],
  }),
) {
  return {
    definitionsFor: jest.fn(() => TOOL_DEFINITIONS),
    execute: jest.fn((_actor: ChatActor, call: LlmToolCall) =>
      Promise.resolve(execute(call)),
    ),
  } satisfies ToolExecutionPort;
}

function run(
  llm: FakeLlmProvider,
  tools = toolsPort(),
  input: Partial<Parameters<AgentRunner['run']>[0]> = {},
) {
  return new AgentRunner(llm, tools).run({
    actor: patient,
    context: WEB_SESSION,
    system: 'sistema',
    history: HISTORY,
    ...input,
  });
}

describe('AgentRunner', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env['CHAT_MAX_TOOL_ITERATIONS'];
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it('devuelve la respuesta directa del modelo cuando no pide tools', async () => {
    const llm = new FakeLlmProvider([
      textResponse('  Hola, ¿en qué te ayudo?  '),
    ]);

    const result = await run(llm);

    expect(result).toMatchObject({
      reply: 'Hola, ¿en qué te ayudo?',
      toolNames: [],
      iterations: 0,
      errorCode: null,
      usage: { promptTokens: 100, completionTokens: 10 },
    });
    expect(llm.requests[0]).toMatchObject({
      system: 'sistema',
      messages: HISTORY,
      tools: TOOL_DEFINITIONS,
    });
  });

  it('le ofrece al modelo solo las tools que el puerto permite para el actor', async () => {
    const tools = toolsPort();
    await run(new FakeLlmProvider([textResponse('ok')]), tools);

    expect(tools.definitionsFor).toHaveBeenCalledWith(patient, WEB_SESSION);
  });

  it('pide las tools y las ejecuta con el canal del turno, no con uno fijo', async () => {
    const tools = toolsPort();
    const llm = new FakeLlmProvider([
      toolCallResponse({ id: 'c1', name: 'get_my_balance' }),
      textResponse('ok'),
    ]);

    await run(llm, tools, { context: WHATSAPP_LINKED });

    expect(tools.definitionsFor).toHaveBeenCalledWith(patient, WHATSAPP_LINKED);
    expect(tools.execute).toHaveBeenCalledWith(
      patient,
      expect.objectContaining({ name: 'get_my_balance' }),
      WHATSAPP_LINKED,
      undefined,
    );
  });

  it('le pasa a cada tool la identidad de auditoría y registra su resultado', async () => {
    const audit = {
      requestId: 'req-1',
      actor: 'user:user-1',
      role: UserRole.PATIENT,
    };
    const llm = new FakeLlmProvider([
      toolCallResponse({ id: 'c1', name: 'get_clinic_financial_report' }),
      textResponse('No puedo ver eso'),
    ]);
    const tools = toolsPort((call) => ({
      toolName: call.name,
      status: 'denied',
      content: '{"error":"not_allowed"}',
      links: [],
      attachments: [],
    }));

    const result = await run(llm, tools, { audit });

    expect(tools.execute).toHaveBeenCalledWith(
      patient,
      expect.objectContaining({ name: 'get_clinic_financial_report' }),
      WEB_SESSION,
      audit,
    );
    expect(result.toolCalls).toEqual([
      {
        name: 'get_clinic_financial_report',
        status: 'denied',
        ms: expect.any(Number) as unknown,
      },
    ]);
  });

  it('suma los tokens de entrada que el proveedor sirvió desde su caché', async () => {
    const withCache = <T extends { usage: unknown }>(
      response: T,
      cached: number,
    ) => ({
      ...response,
      usage: {
        promptTokens: 100,
        completionTokens: 10,
        cachedPromptTokens: cached,
      },
    });
    const llm = new FakeLlmProvider([
      withCache(toolCallResponse({ id: 'c1', name: 'get_my_balance' }), 64),
      withCache(textResponse('Listo'), 96),
    ]);

    const result = await run(llm);

    expect(result.cachedPromptTokens).toBe(160);
  });

  it('sin datos de caché, cachedPromptTokens queda en 0', async () => {
    const result = await run(new FakeLlmProvider([textResponse('ok')]));

    expect(result.cachedPromptTokens).toBe(0);
  });

  it('saca del texto una URL inventada por el modelo (CLI-145)', async () => {
    const result = await run(
      new FakeLlmProvider([
        textResponse(
          'Reservá acá: https://clinicadentalguizadaaliaga.com/booking?token=generated_link_12345 y listo.',
        ),
      ]),
    );

    expect(result.reply).toBe('Reservá acá: y listo.');
    expect(result.links).toEqual([]);
  });

  it('ejecuta una tool, le devuelve el resultado al modelo y responde', async () => {
    const llm = new FakeLlmProvider([
      toolCallResponse({ id: 'c1', name: 'get_my_balance' }),
      textResponse('Debés Bs. 150'),
    ]);
    const tools = toolsPort();

    const result = await run(llm, tools);

    expect(result.reply).toBe('Debés Bs. 150');
    expect(result.toolNames).toEqual(['get_my_balance']);
    expect(result.iterations).toBe(1);
    expect(result.usage).toEqual({ promptTokens: 200, completionTokens: 20 });
    expect(tools.execute).toHaveBeenCalledWith(
      patient,
      { id: 'c1', name: 'get_my_balance', argumentsJson: '{}' },
      WEB_SESSION,
      undefined,
    );
    expect(result.toolCalls).toEqual([
      {
        name: 'get_my_balance',
        status: 'ok',
        ms: expect.any(Number) as unknown,
      },
    ]);
    expect(llm.requests[1].messages).toEqual([
      ...HISTORY,
      {
        role: 'assistant',
        content: null,
        toolCalls: [{ id: 'c1', name: 'get_my_balance', argumentsJson: '{}' }],
      },
      {
        role: 'tool',
        toolCallId: 'c1',
        content: JSON.stringify({ data: { tool: 'get_my_balance' } }),
      },
    ]);
  });

  it('soporta varias iteraciones de tools', async () => {
    const llm = new FakeLlmProvider([
      toolCallResponse({ name: 'list_doctors' }),
      toolCallResponse({ name: 'get_available_slots' }),
      textResponse('Hay horarios el martes'),
    ]);

    const result = await run(llm);

    expect(result.toolNames).toEqual(['list_doctors', 'get_available_slots']);
    expect(result.iterations).toBe(2);
    expect(result.reply).toBe('Hay horarios el martes');
  });

  it('corta un modelo que nunca deja de pedir tools y fuerza la respuesta sin tools', async () => {
    const llm = new FakeLlmProvider([
      toolCallResponse({ name: 'get_faq' }),
      toolCallResponse({ name: 'get_faq' }),
      toolCallResponse({ name: 'get_faq' }),
      toolCallResponse({ name: 'get_faq' }),
      textResponse('Respuesta final'),
    ]);

    const result = await run(llm);

    expect(result.iterations).toBe(4);
    expect(result.reply).toBe('Respuesta final');
    expect(llm.requests).toHaveLength(5);
    expect(llm.requests[4].tools).toEqual([]);
  });

  it('respeta CHAT_MAX_TOOL_ITERATIONS', async () => {
    process.env['CHAT_MAX_TOOL_ITERATIONS'] = '1';
    const llm = new FakeLlmProvider([
      toolCallResponse({ name: 'get_faq' }),
      textResponse('fin'),
    ]);

    const result = await run(llm);

    expect(result.iterations).toBe(1);
    expect(llm.requests[1].tools).toEqual([]);
  });

  it('ejecuta como máximo 3 tool calls por iteración y responde error al resto', async () => {
    const llm = new FakeLlmProvider([
      toolCallResponse(
        { id: 'a', name: 'get_faq' },
        { id: 'b', name: 'list_doctors' },
        { id: 'c', name: 'list_services' },
        { id: 'd', name: 'get_clinic_info' },
      ),
      textResponse('listo'),
    ]);
    const tools = toolsPort();

    const result = await run(llm, tools);

    expect(tools.execute).toHaveBeenCalledTimes(3);
    expect(result.toolNames).toEqual([
      'get_faq',
      'list_doctors',
      'list_services',
    ]);
    const toolMessages = llm.requests[1].messages.filter(
      (m) => m.role === 'tool',
    );
    expect(toolMessages).toHaveLength(4);
    expect(toolMessages[3]).toEqual({
      role: 'tool',
      toolCallId: 'd',
      content: JSON.stringify({ error: 'too_many_tool_calls' }),
    });
  });

  it('le pasa al modelo el resultado de una tool denegada sin cortar el turno', async () => {
    const llm = new FakeLlmProvider([
      toolCallResponse({ name: 'get_clinic_financial_report' }),
      textResponse('No puedo consultar eso'),
    ]);
    const tools = toolsPort((call) => ({
      toolName: call.name,
      status: 'denied',
      content: JSON.stringify({ error: 'not_allowed' }),
      links: [],
      attachments: [],
    }));

    const result = await run(llm, tools);

    expect(result.reply).toBe('No puedo consultar eso');
    expect(result.errorCode).toBeNull();
  });

  it.each([
    [new LlmUnavailableError(), 'llm_unavailable'],
    [new LlmRateLimitedError(), 'llm_rate_limited'],
    [new LlmInvalidResponseError(), 'llm_invalid_response'],
  ])('ante %p responde el fallback con el código %s', async (error, code) => {
    const result = await run(new FakeLlmProvider([error]));

    expect(result.reply).toBe(fallbackReply('es'));
    expect(result.errorCode).toBe(code);
  });

  it('usa el fallback en el idioma pedido', async () => {
    const result = await run(
      new FakeLlmProvider([new LlmUnavailableError()]),
      toolsPort(),
      {
        locale: 'en',
      },
    );

    expect(result.reply).toBe(fallbackReply('en'));
  });

  it('un error inesperado también termina en el fallback, sin exponer el detalle', async () => {
    const errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    const result = await run(
      new FakeLlmProvider([new Error('boom: stack interno')]),
    );

    expect(result.reply).toBe(fallbackReply('es'));
    expect(result.reply).not.toContain('boom');
    expect(result.errorCode).toBe('internal_error');
    expect(errorSpy).toHaveBeenCalled();
  });

  it('conserva las tools ya usadas cuando el modelo falla a mitad de camino', async () => {
    const llm = new FakeLlmProvider([
      toolCallResponse({ name: 'get_my_balance' }),
      new LlmUnavailableError(),
    ]);

    const result = await run(llm);

    expect(result.toolNames).toEqual(['get_my_balance']);
    expect(result.errorCode).toBe('llm_unavailable');
  });

  it.each([null, '', '   '])(
    'una respuesta vacía (%p) termina en el fallback',
    async (content) => {
      const result = await run(new FakeLlmProvider([textResponse(content)]));

      expect(result.reply).toBe(fallbackReply('es'));
      expect(result.errorCode).toBe('empty_response');
    },
  );

  it('no suma tokens cuando el proveedor no informa usage', async () => {
    const llm = new FakeLlmProvider([{ ...textResponse('hola'), usage: null }]);

    const result = await run(llm);

    expect(result.usage).toEqual({ promptTokens: 0, completionTokens: 0 });
    expect(result.llmLatencyMs).toBeGreaterThanOrEqual(0);
  });

  describe('adjuntos: el QR de pago (CLI-236)', () => {
    const QR = {
      type: 'qr_payment' as const,
      chargeId: 'charge-1',
      amountBob: 1050,
      imageBase64: 'iVBORw0KGgoQR',
      lines: [{ treatment: 'Endodoncia', amountBob: 1050 }],
    };

    function qrPort() {
      return toolsPort((call) => ({
        toolName: call.name,
        status: 'ok',
        content: JSON.stringify({ data: { amountBob: 1050 } }),
        links: [],
        attachments: call.name === 'create_my_qr_payment' ? [QR] : [],
      }));
    }

    it('devuelve el QR aparte del texto; el modelo nunca recibe la imagen', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'create_my_qr_payment' }),
        textResponse('Listo, aquí tienes tu QR por Bs. 1050.'),
      ]);

      const result = await run(llm, qrPort());

      expect(result.attachments).toEqual([QR]);
      expect(result.reply).toBe('Listo, aquí tienes tu QR por Bs. 1050.');
      expect(JSON.stringify(llm.requests)).not.toContain('iVBORw0KGgoQR');
      expect(JSON.stringify(llm.requests)).not.toContain('charge-1');
    });

    it('si el modelo pide el mismo QR dos veces va una sola tarjeta', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse(
          { name: 'create_my_qr_payment' },
          { name: 'create_my_qr_payment' },
        ),
        textResponse('Aquí está.'),
      ]);

      const result = await run(llm, qrPort());

      expect(result.attachments).toHaveLength(1);
    });

    it('si el modelo no escribe nada, contesta una frase corta y conserva el QR', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'create_my_qr_payment' }),
        textResponse(''),
      ]);

      const result = await run(llm, qrPort());

      expect(result.reply).toContain('Ya pagué');
      expect(result.attachments).toEqual([QR]);
      expect(result.errorCode).toBeNull();
    });

    it('con fallback no devuelve el QR (queda pendiente y se vuelve a mostrar)', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'create_my_qr_payment' }),
        new LlmUnavailableError(),
      ]);

      const result = await run(llm, qrPort());

      expect(result.errorCode).toBe('llm_unavailable');
      expect(result.attachments).toEqual([]);
    });
  });

  describe('propuestas: la tarjeta que el doctor confirma', () => {
    const doctor: ChatActor = {
      kind: 'user',
      userId: 'doctor-1',
      role: UserRole.ODONTOLOGIST,
      patientId: null,
    };
    const PROPOSAL = {
      type: 'action' as const,
      actionId: 'action-1',
      kind: 'appointment_create',
      title: 'Cita nueva',
      lines: [{ label: 'Paciente', value: 'Ana Rojas' }],
      note: 'Se avisa al paciente.',
      confirmLabel: 'Agendar cita',
      expiresAt: '2026-12-24T15:10:00.000Z',
    };
    const DOCTOR_DEFINITIONS = [
      { name: 'get_my_agenda', description: 'agenda', parameters: {} },
      { name: 'propose_appointment', description: 'agendar', parameters: {} },
    ];

    function proposalPort(ids: Record<string, string> = {}) {
      const port = toolsPort((call) => ({
        toolName: call.name,
        status: 'ok',
        content: JSON.stringify({
          data: { status: 'awaiting_confirmation', saved: false },
        }),
        links: [],
        attachments: call.name.startsWith('propose_')
          ? [{ ...PROPOSAL, actionId: ids[call.id] ?? 'action-1' }]
          : [],
      }));
      port.definitionsFor.mockReturnValue(DOCTOR_DEFINITIONS);
      return port;
    }

    it('termina el turno con un texto fijo, sin volver a llamar al modelo', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'propose_appointment' }),
        textResponse('Listo, la cita quedó agendada.'),
      ]);

      const result = await run(llm, proposalPort(), { actor: doctor });

      expect(llm.requests).toHaveLength(1);
      expect(result.reply).toBe(actionReply('es', 1));
      expect(result.reply).not.toContain('agendada');
      expect(result.attachments).toEqual([PROPOSAL]);
      expect(result.errorCode).toBeNull();
      expect(result.guardAction).toBe('none');
      expect(result.toolNames).toEqual(['propose_appointment']);
    });

    it('el texto fijo va en el idioma del doctor', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'propose_appointment' }),
      ]);

      const result = await run(llm, proposalPort(), {
        actor: doctor,
        locale: 'en',
      });

      expect(result.reply).toBe(actionReply('en', 1));
    });

    it('con dos propuestas en el mismo turno lo dice en plural y van las dos tarjetas', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse(
          { id: 'a', name: 'propose_appointment' },
          { id: 'b', name: 'propose_appointment' },
        ),
      ]);

      const result = await run(
        llm,
        proposalPort({ a: 'action-1', b: 'action-2' }),
        { actor: doctor },
      );

      expect(result.reply).toBe(actionReply('es', 2));
      expect(result.attachments.map((a) => a.type)).toEqual([
        'action',
        'action',
      ]);
    });

    it('una consulta previa no corta el turno: recién la propuesta lo cierra', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'get_my_agenda' }),
        toolCallResponse({ name: 'propose_appointment' }),
        textResponse('no debería pedirse'),
      ]);

      const result = await run(llm, proposalPort(), { actor: doctor });

      expect(llm.requests).toHaveLength(2);
      expect(result.toolNames).toEqual([
        'get_my_agenda',
        'propose_appointment',
      ]);
      expect(result.reply).toBe(actionReply('es', 1));
    });

    it.each([
      '[Propuesta: Cita nueva. Paciente: Ana Rojas. Estado: esperando que el doctor confirme en la tarjeta, todavía no se guardó.]',
      'Revisa los datos y confirma.',
      'Listo. Revisa los datos de cada tarjeta y confirma.',
    ])(
      'si el modelo anuncia una tarjeta que no existe (%p) y, avisado, insiste, responde que no la preparó',
      async (invented) => {
        const llm = new FakeLlmProvider([textResponse(invented)]);

        const result = await run(llm, proposalPort(), { actor: doctor });

        expect(result.reply).toBe(noProposalReply('es'));
        expect(result.attachments).toEqual([]);
        expect(result.errorCode).toBeNull();
        // Una sola oportunidad más: no se queda pidiéndosela.
        expect(llm.requests).toHaveLength(2);
      },
    );

    describe('cuando anuncia una tarjeta sin haber llamado a la herramienta', () => {
      const INVENTED =
        '[Propuesta: Cobro con QR. Paciente: Ana Rojas. Total: Bs. 450,00.]';

      it('se le avisa y, si entonces la llama, queda la tarjeta', async () => {
        const llm = new FakeLlmProvider([
          toolCallResponse({ name: 'get_my_agenda' }),
          textResponse(INVENTED),
          toolCallResponse({ name: 'propose_appointment' }),
        ]);

        const result = await run(llm, proposalPort(), { actor: doctor });

        expect(result.reply).toBe(actionReply('es', 1));
        expect(result.attachments.map((a) => a.type)).toEqual(['action']);
        expect(result.toolNames).toEqual([
          'get_my_agenda',
          'propose_appointment',
        ]);
        // El aviso va al final, después de lo que el modelo había escrito, y
        // con las herramientas todavía disponibles.
        expect(llm.requests[2].messages.slice(-2)).toEqual([
          { role: 'assistant', content: INVENTED },
          { role: 'user', content: NO_CARD_YET },
        ]);
        expect(llm.requests[2].tools).not.toEqual([]);
        // El aviso no cuenta como una vuelta de herramientas.
        expect(result.iterations).toBe(2);
      });

      it('si, avisado, contesta con una pregunta, esa es la respuesta', async () => {
        const llm = new FakeLlmProvider([
          textResponse(INVENTED),
          textResponse('¿Qué tratamiento quieres cobrarle?'),
        ]);

        const result = await run(llm, proposalPort(), { actor: doctor });

        expect(result.reply).toBe('¿Qué tratamiento quieres cobrarle?');
        expect(result.attachments).toEqual([]);
      });

      it('con el límite de vueltas alcanzado no hay segunda oportunidad', async () => {
        process.env['CHAT_MAX_TOOL_ITERATIONS'] = '1';
        const llm = new FakeLlmProvider([
          toolCallResponse({ name: 'get_my_agenda' }),
          textResponse(INVENTED),
        ]);

        const result = await run(llm, proposalPort(), { actor: doctor });

        expect(result.reply).toBe(noProposalReply('es'));
        expect(llm.requests).toHaveLength(2);
        expect(llm.requests[1].tools).toEqual([]);
      });
    });

    it('a quien no puede proponer no se le cambia una frase parecida', async () => {
      const llm = new FakeLlmProvider([
        textResponse('Revisa los datos y confirma.'),
      ]);

      const result = await run(llm);

      expect(result.reply).toBe('Revisa los datos y confirma.');
    });

    it('si el modelo falla antes de proponer, va el fallback sin tarjeta', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'get_my_agenda' }),
        new LlmUnavailableError(),
      ]);

      const result = await run(llm, proposalPort(), { actor: doctor });

      expect(result.errorCode).toBe('llm_unavailable');
      expect(result.attachments).toEqual([]);
    });
  });

  describe('una herramienta que ya trae la respuesta del turno', () => {
    const doctor: ChatActor = {
      kind: 'user',
      userId: 'doctor-1',
      role: UserRole.ODONTOLOGIST,
      patientId: null,
    };
    const AGENDA_LINK = {
      label: 'Abrir la agenda',
      url: 'http://localhost:4200/dashboard/agenda?dia=2026-12-25',
    };
    const FIXED = 'Eso se hace en tu agenda del panel.';
    const READ_ONLY_DEFINITIONS = [
      { name: 'get_my_free_slots', description: 'libres', parameters: {} },
      { name: 'agenda_change_link', description: 'cambios', parameters: {} },
    ];

    function readOnlyPort() {
      const port = toolsPort((call) =>
        call.name === 'agenda_change_link'
          ? {
              toolName: call.name,
              status: 'ok',
              content: JSON.stringify({ data: { answered: true } }),
              links: [AGENDA_LINK],
              attachments: [],
              finalReply: FIXED,
            }
          : {
              toolName: call.name,
              status: 'ok',
              content: JSON.stringify({ data: { days: [] } }),
              links: [],
              attachments: [],
            },
      );
      port.definitionsFor.mockReturnValue(READ_ONLY_DEFINITIONS);
      return port;
    }

    it('termina el turno con ese texto y su link, sin volver a llamar al modelo', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'agenda_change_link' }),
        textResponse('Listo, agendé a Ana mañana a las 10.'),
      ]);

      const result = await run(llm, readOnlyPort(), { actor: doctor });

      expect(llm.requests).toHaveLength(1);
      expect(result.reply).toBe(FIXED);
      expect(result.links).toEqual([AGENDA_LINK]);
      expect(result.attachments).toEqual([]);
      expect(result.errorCode).toBeNull();
      expect(result.guardAction).toBe('none');
      expect(result.toolNames).toEqual(['agenda_change_link']);
    });

    it('lo que el modelo escribió junto con la llamada no llega al doctor', async () => {
      const llm = new FakeLlmProvider([
        {
          ...toolCallResponse({ name: 'agenda_change_link' }),
          content: 'Ya la agendé para mañana.',
        },
      ]);

      const result = await run(llm, readOnlyPort(), { actor: doctor });

      expect(result.reply).toBe(FIXED);
    });

    it('aunque en el mismo paso haya pedido otra consulta, responde el texto fijo', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse(
          { id: 'a', name: 'get_my_free_slots' },
          { id: 'b', name: 'agenda_change_link' },
        ),
        textResponse('no debería pedirse'),
      ]);

      const result = await run(llm, readOnlyPort(), { actor: doctor });

      expect(llm.requests).toHaveLength(1);
      expect(result.reply).toBe(FIXED);
      expect(result.toolNames).toEqual([
        'get_my_free_slots',
        'agenda_change_link',
      ]);
    });

    it('una consulta previa no corta el turno: lo cierra recién esa herramienta', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'get_my_free_slots' }),
        toolCallResponse({ name: 'agenda_change_link' }),
        textResponse('no debería pedirse'),
      ]);

      const result = await run(llm, readOnlyPort(), { actor: doctor });

      expect(llm.requests).toHaveLength(2);
      expect(result.reply).toBe(FIXED);
      expect(result.links).toEqual([AGENDA_LINK]);
    });

    it('sin esa herramienta, el turno sigue como siempre y escribe el modelo', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'get_my_free_slots' }),
        textResponse('Mañana tienes libre a las 10:00.'),
      ]);

      const result = await run(llm, readOnlyPort(), { actor: doctor });

      expect(llm.requests).toHaveLength(2);
      expect(result.reply).toBe('Mañana tienes libre a las 10:00.');
    });

    it('una tarjeta para confirmar manda sobre el texto de otra herramienta', async () => {
      const proposal = {
        type: 'action' as const,
        actionId: 'action-1',
        kind: 'appointment_create',
        title: 'Cita nueva',
        lines: [],
        note: '',
        confirmLabel: 'Agendar cita',
        expiresAt: '2026-12-24T15:10:00.000Z',
      };
      const port = toolsPort((call) => ({
        toolName: call.name,
        status: 'ok',
        content: '{}',
        links: [],
        attachments: call.name === 'propose_appointment' ? [proposal] : [],
        ...(call.name === 'agenda_change_link' && { finalReply: FIXED }),
      }));
      const llm = new FakeLlmProvider([
        toolCallResponse(
          { id: 'a', name: 'agenda_change_link' },
          { id: 'b', name: 'propose_appointment' },
        ),
      ]);

      const result = await run(llm, port, { actor: doctor });

      expect(result.reply).toBe(actionReply('es', 1));
    });
  });

  describe('links', () => {
    const BOOKING_URL =
      'http://localhost:4200/reservar?slot=2026-09-26T14%3A00%3A00.000Z&doctorId=ac984e91-3391-4729-93e8-a89a495b7053';

    function bookingPort() {
      return toolsPort((call) => ({
        toolName: call.name,
        status: 'ok',
        content: JSON.stringify({ date: '2026-09-26', time: '10:00' }),
        links:
          call.name === 'get_booking_link'
            ? [
                {
                  label: 'Reservar el 2026-09-26 a las 10:00',
                  url: BOOKING_URL,
                },
              ]
            : [],
        attachments: [],
      }));
    }

    it('devuelve los links de las tools aparte del texto, sin repetir', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'get_booking_link' }),
        toolCallResponse({ name: 'get_booking_link' }),
        textResponse('Listo, te dejo el link para reservar.'),
      ]);

      const result = await run(llm, bookingPort());

      expect(result.reply).toBe('Listo, te dejo el link para reservar.');
      expect(result.links).toEqual([
        { label: 'Reservar el 2026-09-26 a las 10:00', url: BOOKING_URL },
      ]);
    });

    it('saca del texto un link de reserva recortado por el modelo (lo que pasó en vivo)', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'get_booking_link' }),
        textResponse(
          'Puedes reservar a las 10:00 en el siguiente enlace: http://localhost:4200/reservar?slot=2026-09-26T14:00:00.000Z&doctorId=ac984e1...\nCualquier duda, avísame.',
        ),
      ]);

      const result = await run(llm, bookingPort());

      expect(result.reply).toBe(
        'Puedes reservar a las 10:00 en el siguiente enlace:\nCualquier duda, avísame.',
      );
      expect(result.reply).not.toContain('/reservar');
      expect(result.links).toHaveLength(1);
    });

    it('si la respuesta era solo el link, contesta una frase corta y conserva el link', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'get_booking_link' }),
        textResponse(BOOKING_URL),
      ]);

      const result = await run(llm, bookingPort(), { locale: 'en' });

      expect(result.reply).toBe('Here is the link below.');
      expect(result.errorCode).toBeNull();
      expect(result.links).toHaveLength(1);
    });

    it('con fallback no devuelve links', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'get_booking_link' }),
        new LlmUnavailableError(),
      ]);

      const result = await run(llm, bookingPort());

      expect(result.errorCode).toBe('llm_unavailable');
      expect(result.links).toEqual([]);
    });
  });

  describe('un link anunciado sin que haya ninguno', () => {
    // Lo que contestó en staging a «¿qué citas tengo mañana?».
    const PHANTOM =
      'Mañana no tienes citas programadas. Si deseas agendar alguna, puedes hacerlo desde tu panel; el enlace está a continuación.';

    it('saca la frase: el turno no dejó botón ni tarjeta', async () => {
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'get_my_agenda' }),
        textResponse(PHANTOM),
      ]);

      const result = await run(llm);

      expect(result.reply).toBe(
        'Mañana no tienes citas programadas. Si deseas agendar alguna, puedes hacerlo desde tu panel.',
      );
      expect(result.links).toEqual([]);
      expect(result.errorCode).toBeNull();
    });

    it('si el turno sí dejó un link, la frase queda como la escribió', async () => {
      const link = {
        label: 'Abrir la agenda',
        url: 'http://x/dashboard/agenda',
      };
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'get_panel_link' }),
        textResponse(PHANTOM),
      ]);
      const tools = toolsPort((call) => ({
        toolName: call.name,
        status: 'ok',
        content: '{}',
        links: [link],
        attachments: [],
      }));

      const result = await run(llm, tools);

      expect(result.reply).toBe(PHANTOM);
      expect(result.links).toEqual([link]);
    });

    it('si el turno dejó una tarjeta (el QR), tampoco se toca', async () => {
      const qr = {
        type: 'qr_payment' as const,
        chargeId: 'charge-1',
        amountBob: 450,
        imageBase64: 'AAAA',
        lines: [],
      };
      const text = 'Aquí tienes tu QR. Cuando pagues, toca el botón de abajo.';
      const llm = new FakeLlmProvider([
        toolCallResponse({ name: 'create_my_qr_payment' }),
        textResponse(text),
      ]);
      const tools = toolsPort((call) => ({
        toolName: call.name,
        status: 'ok',
        content: '{}',
        links: [],
        attachments: [qr],
      }));

      const result = await run(llm, tools);

      expect(result.reply).toBe(text);
    });

    it('si la respuesta era solo el anuncio, va el fallback y no un mensaje vacío', async () => {
      const llm = new FakeLlmProvider([textResponse('Te dejo el link abajo.')]);

      const result = await run(llm);

      expect(result.reply).toBe(fallbackReply('es'));
      expect(result.errorCode).toBe('empty_response');
    });
  });
});
