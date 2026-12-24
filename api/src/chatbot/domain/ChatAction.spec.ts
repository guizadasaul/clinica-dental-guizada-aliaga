import { toProposalAttachment } from './ChatAction';
import type { ChatAction } from './ChatAction';
import {
  isActionProposal,
  isQrPayment,
  mergeAttachments,
} from './ChatAttachment';
import type { ChatAttachment } from './ChatAttachment';
import { InvalidActionPayloadError } from './ChatActionHandler';
import { assuranceAtLeast, CHANNEL_ASSURANCE } from './ToolContext';

const ACTION: ChatAction = {
  id: 'action-1',
  userId: 'doctor-1',
  sessionId: 'session-1',
  channel: 'web',
  kind: 'appointment_create',
  patientId: 'p-ana',
  payload: { patientId: 'p-ana', secret: 'no va a la tarjeta' },
  summary: {
    title: 'Cita nueva',
    lines: [{ label: 'Paciente', value: 'Ana Rojas' }],
    note: 'Se le avisa al paciente.',
    confirmLabel: 'Agendar cita',
    doneMessage: 'Cita agendada: mar, 29 dic, 10:30 · Ana Rojas',
  },
  status: 'pending',
  locale: 'es',
  expiresAt: new Date('2026-12-24T15:10:00Z'),
  createdAt: new Date('2026-12-24T15:00:00Z'),
  resolvedAt: null,
  resultCode: null,
  resultMessage: null,
  resultRef: null,
};

const QR: ChatAttachment = {
  type: 'qr_payment',
  chargeId: 'charge-1',
  amountBob: 100,
  imageBase64: 'cG5n',
  lines: [],
};

describe('propuestas: piezas de dominio', () => {
  describe('toProposalAttachment', () => {
    it('la tarjeta lleva el id y el resumen guardado: ni el payload, ni el paciente, ni el dueño', () => {
      const card = toProposalAttachment(ACTION);

      expect(card).toEqual({
        type: 'action',
        actionId: 'action-1',
        kind: 'appointment_create',
        title: 'Cita nueva',
        lines: [{ label: 'Paciente', value: 'Ana Rojas' }],
        note: 'Se le avisa al paciente.',
        confirmLabel: 'Agendar cita',
        expiresAt: '2026-12-24T15:10:00.000Z',
      });
      const sent = JSON.stringify(card);
      expect(sent).not.toContain('no va a la tarjeta');
      expect(sent).not.toContain('p-ana');
      expect(sent).not.toContain('doctor-1');
      expect(sent).not.toContain('session-1');
    });
  });

  describe('adjuntos', () => {
    const card = toProposalAttachment(ACTION);

    it('distingue un QR de pago de una propuesta', () => {
      expect(isQrPayment(QR)).toBe(true);
      expect(isActionProposal(QR)).toBe(false);
      expect(isActionProposal(card)).toBe(true);
      expect(isQrPayment(card)).toBe(false);
    });

    it('mergeAttachments no repite el mismo QR ni la misma propuesta', () => {
      const target: ChatAttachment[] = [QR];

      mergeAttachments(target, [
        { ...QR, amountBob: 999 },
        card,
        { ...card, title: 'Repetida' },
        { ...card, actionId: 'action-2' },
      ]);

      expect(target).toEqual([QR, card, { ...card, actionId: 'action-2' }]);
    });

    it('un QR y una propuesta con el mismo id no se pisan', () => {
      const target: ChatAttachment[] = [{ ...QR, chargeId: 'same' }];

      mergeAttachments(target, [{ ...card, actionId: 'same' }]);

      expect(target).toHaveLength(2);
    });
  });

  it('InvalidActionPayloadError dice de qué tipo de acción era', () => {
    const error = new InvalidActionPayloadError('time_block_create');

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('InvalidActionPayloadError');
    expect(error.message).toContain('time_block_create');
  });

  describe('assuranceAtLeast', () => {
    it('el orden es none < phone < linked < session', () => {
      expect([...CHANNEL_ASSURANCE]).toEqual([
        'none',
        'phone',
        'linked',
        'session',
      ]);
    });

    it.each([
      ['session', 'session', true],
      ['session', 'linked', true],
      ['linked', 'linked', true],
      ['linked', 'session', false],
      ['phone', 'linked', false],
      ['phone', 'phone', true],
      ['none', 'phone', false],
      ['none', 'none', true],
    ] as const)('%s alcanza para %s: %s', (actual, required, expected) => {
      expect(assuranceAtLeast(actual, required)).toBe(expected);
    });
  });
});
