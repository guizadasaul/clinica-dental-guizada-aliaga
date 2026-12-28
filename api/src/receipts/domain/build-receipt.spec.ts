import type { Quote } from '../../quotes/domain/Quote';
import {
  buildReceipt,
  UNASSIGNED_LINE_NAME,
  type ReceiptPatient,
} from './build-receipt';

const PAID_AT = new Date('2026-12-23T20:40:00.000Z');

const PATIENT: ReceiptPatient = {
  firstName: 'Ana',
  lastNamePaternal: 'Pérez',
  lastNameMaternal: 'Rojas',
  documentType: 'ci',
  dni: '1234567-LP',
};

function quote(covered: { lineKey: string; amount: number }[], amount: number) {
  return {
    id: 'quote-1',
    patientId: 'patient-1',
    lines: [
      {
        key: 'group-1',
        treatmentName: 'Resina',
        toothNumbers: [14, 15],
        pending: 0,
      },
      {
        key: 'item-1',
        treatmentName: 'Limpieza',
        toothNumbers: [],
        pending: 120,
      },
    ],
    payments: [
      {
        id: 'pay-1',
        amount,
        receiptNumber: 'REC-001234',
        paymentDate: PAID_AT,
        paymentMethod: 'cash',
        notes: null,
        covered: covered.map((c) => ({
          ...c,
          treatmentName: c.lineKey === 'group-1' ? 'Resina' : 'Limpieza',
        })),
      },
    ],
  } as unknown as Quote;
}

const EXTRAS = { balanceAfter: 120, collectedByName: 'Dr. Ariel Guizada' };

describe('buildReceipt', () => {
  it('copia el pago con cada tratamiento, sus piezas y su monto', () => {
    const receipt = buildReceipt(
      quote(
        [
          { lineKey: 'group-1', amount: 250 },
          { lineKey: 'item-1', amount: 180 },
        ],
        430,
      ),
      'pay-1',
      PATIENT,
      EXTRAS,
    );

    expect(receipt).toEqual({
      paymentId: 'pay-1',
      number: 'REC-001234',
      issuedAt: PAID_AT,
      patientId: 'patient-1',
      patientName: 'Ana Pérez Rojas',
      patientDocument: 'CI 1234567-LP',
      amount: 430,
      paymentMethod: 'cash',
      notes: null,
      lines: [
        {
          treatmentName: 'Resina',
          toothNumbers: [14, 15],
          amount: 250,
          pendingAfter: 0,
        },
        {
          treatmentName: 'Limpieza',
          toothNumbers: [],
          amount: 180,
          pendingAfter: 120,
        },
      ],
      balanceAfter: 120,
      collectedByName: 'Dr. Ariel Guizada',
    });
  });

  it('lo que no se asignó a ningún tratamiento va aparte: la suma siempre cierra', () => {
    const { lines } = buildReceipt(
      quote([{ lineKey: 'item-1', amount: 180.1 }], 200.3),
      'pay-1',
      PATIENT,
      EXTRAS,
    );

    expect(lines).toEqual([
      {
        treatmentName: 'Limpieza',
        toothNumbers: [],
        amount: 180.1,
        pendingAfter: 120,
      },
      {
        treatmentName: UNASSIGNED_LINE_NAME,
        toothNumbers: [],
        amount: 20.2,
        pendingAfter: null,
      },
    ]);
  });

  it('un pago anterior a los recibos no dice qué quedaba debiendo de cada tratamiento', () => {
    const { lines } = buildReceipt(
      quote([{ lineKey: 'item-1', amount: 180 }], 180),
      'pay-1',
      PATIENT,
      { balanceAfter: null, collectedByName: null },
    );

    expect(lines[0].pendingAfter).toBeNull();
  });

  it('sin apellido materno ni documento, el recibo no los inventa', () => {
    const receipt = buildReceipt(
      quote([], 100),
      'pay-1',
      { ...PATIENT, lastNameMaternal: null, documentType: null, dni: null },
      EXTRAS,
    );

    expect(receipt.patientName).toBe('Ana Pérez');
    expect(receipt.patientDocument).toBeNull();
  });

  it('un tipo de documento desconocido deja solo el número', () => {
    const receipt = buildReceipt(
      quote([], 100),
      'pay-1',
      { ...PATIENT, documentType: 'otro' },
      EXTRAS,
    );

    expect(receipt.patientDocument).toBe('1234567-LP');
  });

  it('falla si el pago no es de ese presupuesto', () => {
    expect(() =>
      buildReceipt(quote([], 100), 'pay-9', PATIENT, EXTRAS),
    ).toThrow('pay-9');
  });
});
