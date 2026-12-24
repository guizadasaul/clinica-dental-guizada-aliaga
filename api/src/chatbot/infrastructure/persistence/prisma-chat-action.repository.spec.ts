import { Prisma } from '@prisma/client';
import type { NewChatActionData } from '../../domain/ChatAction';
import { PrismaChatActionRepository } from './prisma-chat-action.repository';

const CREATED = new Date('2026-12-24T15:00:00Z');
const EXPIRES = new Date('2026-12-24T15:10:00Z');
const NOW = new Date('2026-12-24T15:05:00Z');

const SUMMARY = {
  title: 'Cita nueva',
  lines: [{ label: 'Paciente', value: 'Ana Rojas' }],
  note: 'Se le avisa al paciente.',
  confirmLabel: 'Agendar cita',
  doneMessage: 'Cita agendada: mar, 29 dic, 10:30 · Ana Rojas',
};
const PAYLOAD = {
  patientId: 'p-ana',
  appointmentDatetime: '2026-12-29T14:30:00.000Z',
  durationMinutes: 30,
};

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'action-1',
    user_id: 'doctor-1',
    session_id: 'session-1',
    channel: 'web',
    kind: 'appointment_create',
    patient_id: 'p-ana',
    payload: PAYLOAD,
    summary: SUMMARY,
    status: 'pending',
    locale: 'es',
    expires_at: EXPIRES,
    created_at: CREATED,
    resolved_at: null,
    result_code: null,
    result_message: null,
    result_ref: null,
    request_id: 'req-1',
    ...overrides,
  };
}

describe('PrismaChatActionRepository', () => {
  const chat_actions = {
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  };
  const repo = new PrismaChatActionRepository({ chat_actions } as never);

  beforeEach(() => jest.clearAllMocks());

  describe('create', () => {
    const data: NewChatActionData = {
      userId: 'doctor-1',
      sessionId: 'session-1',
      channel: 'web',
      kind: 'appointment_create',
      patientId: 'p-ana',
      payload: PAYLOAD,
      summary: SUMMARY,
      locale: 'es',
      expiresAt: EXPIRES,
      requestId: 'req-1',
    };

    it('guarda dueño, conversación, payload y resumen, y devuelve la propuesta pendiente', async () => {
      chat_actions.create.mockResolvedValue(row());

      const action = await repo.create(data);

      expect(chat_actions.create).toHaveBeenCalledWith({
        data: {
          user_id: 'doctor-1',
          session_id: 'session-1',
          channel: 'web',
          kind: 'appointment_create',
          patient_id: 'p-ana',
          payload: PAYLOAD,
          summary: SUMMARY,
          locale: 'es',
          expires_at: EXPIRES,
          request_id: 'req-1',
        },
      });
      expect(action).toEqual({
        id: 'action-1',
        userId: 'doctor-1',
        sessionId: 'session-1',
        channel: 'web',
        kind: 'appointment_create',
        patientId: 'p-ana',
        payload: PAYLOAD,
        summary: SUMMARY,
        status: 'pending',
        locale: 'es',
        expiresAt: EXPIRES,
        createdAt: CREATED,
        resolvedAt: null,
        resultCode: null,
        resultMessage: null,
        resultRef: null,
      });
    });

    it('del resumen guarda solo sus campos conocidos', async () => {
      chat_actions.create.mockResolvedValue(row());

      await repo.create({
        ...data,
        summary: {
          ...SUMMARY,
          lines: [
            { label: 'Paciente', value: 'Ana Rojas', extra: 'x' } as never,
          ],
          sneaky: 'x',
        } as never,
      });

      const [{ data: saved }] = chat_actions.create.mock.calls[0] as [
        { data: { summary: unknown } },
      ];
      expect(saved.summary).toEqual(SUMMARY);
    });
  });

  describe('findForUser', () => {
    it('busca por id Y dueño en la misma consulta', async () => {
      chat_actions.findFirst.mockResolvedValue(row());

      await expect(
        repo.findForUser('action-1', 'doctor-1'),
      ).resolves.toMatchObject({ id: 'action-1', userId: 'doctor-1' });
      expect(chat_actions.findFirst).toHaveBeenCalledWith({
        where: { id: 'action-1', user_id: 'doctor-1' },
      });
    });

    it('la de otro usuario no existe para quien pregunta', async () => {
      chat_actions.findFirst.mockResolvedValue(null);

      await expect(
        repo.findForUser('action-1', 'doctor-2'),
      ).resolves.toBeNull();
    });
  });

  it('findPendingForUser trae las pendientes sin vencer del usuario, la más vieja primero', async () => {
    chat_actions.findMany.mockResolvedValue([row(), row({ id: 'action-2' })]);

    const pending = await repo.findPendingForUser('doctor-1', NOW);

    expect(chat_actions.findMany).toHaveBeenCalledWith({
      where: {
        user_id: 'doctor-1',
        status: 'pending',
        expires_at: { gt: NOW },
      },
      orderBy: { created_at: 'asc' },
    });
    expect(pending.map((a) => a.id)).toEqual(['action-1', 'action-2']);
  });

  it('findForSessionSince trae las de esa conversación desde una fecha, en orden', async () => {
    chat_actions.findMany.mockResolvedValue([row()]);

    await expect(
      repo.findForSessionSince('session-1', CREATED),
    ).resolves.toHaveLength(1);
    expect(chat_actions.findMany).toHaveBeenCalledWith({
      where: { session_id: 'session-1', created_at: { gte: CREATED } },
      orderBy: { created_at: 'asc' },
    });
  });

  describe('claim', () => {
    it('reclama en un solo UPDATE con dueño, estado y vencimiento', async () => {
      chat_actions.updateMany.mockResolvedValue({ count: 1 });

      await expect(repo.claim('action-1', 'doctor-1', NOW)).resolves.toBe(true);
      expect(chat_actions.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'action-1',
          user_id: 'doctor-1',
          status: 'pending',
          expires_at: { gt: NOW },
        },
        data: { status: 'executing' },
      });
    });

    it('si ya no está pendiente (otra petición la reclamó, venció o es ajena) no la reclama', async () => {
      chat_actions.updateMany.mockResolvedValue({ count: 0 });

      await expect(repo.claim('action-1', 'doctor-1', NOW)).resolves.toBe(
        false,
      );
    });
  });

  it('resolve cierra solo una acción reclamada y borra su payload', async () => {
    chat_actions.updateMany.mockResolvedValue({ count: 1 });

    await repo.resolve('action-1', {
      status: 'done',
      resultCode: 'ok',
      resultMessage: 'Cita agendada',
      resultRef: 'appointment-1',
      resolvedAt: NOW,
    });

    expect(chat_actions.updateMany).toHaveBeenCalledWith({
      where: { id: 'action-1', status: 'executing' },
      data: {
        status: 'done',
        result_code: 'ok',
        result_message: 'Cita agendada',
        result_ref: 'appointment-1',
        resolved_at: NOW,
        payload: Prisma.DbNull,
      },
    });
  });

  describe('discard', () => {
    it('descarta solo una pendiente del dueño y borra su payload', async () => {
      chat_actions.updateMany.mockResolvedValue({ count: 1 });

      await expect(repo.discard('action-1', 'doctor-1', NOW)).resolves.toBe(
        true,
      );
      expect(chat_actions.updateMany).toHaveBeenCalledWith({
        where: { id: 'action-1', user_id: 'doctor-1', status: 'pending' },
        data: { status: 'discarded', resolved_at: NOW, payload: Prisma.DbNull },
      });
    });

    it('una que ya se está guardando no se descarta', async () => {
      chat_actions.updateMany.mockResolvedValue({ count: 0 });

      await expect(repo.discard('action-1', 'doctor-1', NOW)).resolves.toBe(
        false,
      );
    });
  });

  describe('expireStale', () => {
    it('vence las pendientes de un usuario cuyo plazo pasó', async () => {
      chat_actions.updateMany.mockResolvedValue({ count: 2 });

      await expect(repo.expireStale(NOW, 'doctor-1')).resolves.toBe(2);
      expect(chat_actions.updateMany).toHaveBeenCalledWith({
        where: {
          status: 'pending',
          expires_at: { lte: NOW },
          user_id: 'doctor-1',
        },
        data: { status: 'expired', resolved_at: NOW, payload: Prisma.DbNull },
      });
    });

    it('sin usuario, las de todos (limpieza nocturna)', async () => {
      chat_actions.updateMany.mockResolvedValue({ count: 0 });

      await repo.expireStale(NOW);

      expect(chat_actions.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { status: 'pending', expires_at: { lte: NOW } },
        }),
      );
    });
  });

  it('failInterrupted cierra como fallidas las que quedaron a medias', async () => {
    chat_actions.updateMany.mockResolvedValue({ count: 1 });

    await expect(repo.failInterrupted(CREATED, NOW)).resolves.toBe(1);
    expect(chat_actions.updateMany).toHaveBeenCalledWith({
      where: { status: 'executing', expires_at: { lt: CREATED } },
      data: {
        status: 'failed',
        result_code: 'interrupted',
        resolved_at: NOW,
        payload: Prisma.DbNull,
      },
    });
  });

  it('deleteResolvedBefore borra solo las resueltas: nunca una pendiente ni una en curso', async () => {
    chat_actions.deleteMany.mockResolvedValue({ count: 4 });

    await expect(repo.deleteResolvedBefore(CREATED)).resolves.toBe(4);
    expect(chat_actions.deleteMany).toHaveBeenCalledWith({
      where: {
        status: { in: ['done', 'failed', 'discarded', 'expired'] },
        created_at: { lt: CREATED },
      },
    });
  });

  describe('lectura de las columnas JSON', () => {
    it('una acción resuelta vuelve sin payload y con su resultado', async () => {
      chat_actions.findFirst.mockResolvedValue(
        row({
          payload: null,
          status: 'failed',
          resolved_at: NOW,
          result_code: 'rejected',
          result_message:
            'Ya tienes una cita en ese horario. No se guardó nada.',
          session_id: null,
          patient_id: null,
        }),
      );

      await expect(
        repo.findForUser('action-1', 'doctor-1'),
      ).resolves.toMatchObject({
        payload: null,
        status: 'failed',
        resolvedAt: NOW,
        resultCode: 'rejected',
        resultMessage: 'Ya tienes una cita en ese horario. No se guardó nada.',
        sessionId: null,
        patientId: null,
      });
    });

    it.each([
      ['un texto', 'no soy un objeto'],
      ['una lista', [PAYLOAD]],
    ])(
      'un payload que es %s se trata como si no hubiera',
      async (_case, payload) => {
        chat_actions.findFirst.mockResolvedValue(row({ payload }));

        const action = await repo.findForUser('action-1', 'doctor-1');

        expect(action?.payload).toBeNull();
      },
    );

    it('un resumen con una forma inesperada no rompe: quedan los campos vacíos', async () => {
      chat_actions.findFirst.mockResolvedValue(
        row({
          summary: {
            title: 7,
            lines: [
              { label: 'Paciente', value: 'Ana Rojas' },
              'suelto',
              { label: 3 },
            ],
            note: 5,
          },
        }),
      );

      const action = await repo.findForUser('action-1', 'doctor-1');

      expect(action?.summary).toEqual({
        title: '',
        lines: [
          { label: 'Paciente', value: 'Ana Rojas' },
          { label: '', value: '' },
        ],
        note: null,
        confirmLabel: '',
        doneMessage: '',
      });
    });

    it.each([[null], ['texto'], [[1, 2]]])(
      'un resumen que no es un objeto (%p) queda vacío',
      async (summary) => {
        chat_actions.findFirst.mockResolvedValue(row({ summary }));

        const action = await repo.findForUser('action-1', 'doctor-1');

        expect(action?.summary).toEqual({
          title: '',
          lines: [],
          note: null,
          confirmLabel: '',
          doneMessage: '',
        });
      },
    );
  });
});
