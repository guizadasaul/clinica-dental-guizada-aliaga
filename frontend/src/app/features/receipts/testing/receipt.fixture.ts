import type { Receipt } from '../models/receipt.model';

/** Un recibo inventado para las pruebas. */
export function fakeReceipt(overrides: Partial<Receipt> = {}): Receipt {
  return {
    paymentId: 'pay-1',
    number: 'REC-001234',
    // 16:40 en La Paz.
    issuedAt: '2026-12-23T20:40:00.000Z',
    patientId: 'p1',
    patientName: 'Ana Pérez Rojas',
    patientDocument: 'CI 1234567-LP',
    amount: 430,
    paymentMethod: 'cash',
    notes: null,
    lines: [
      { treatmentName: 'Resina compuesta', toothNumbers: [14, 15], amount: 250, pendingAfter: 0 },
      { treatmentName: 'Limpieza dental', toothNumbers: [], amount: 180, pendingAfter: 120 },
    ],
    balanceAfter: 120,
    collectedByName: 'Dr. Prueba Uno',
    ...overrides,
  };
}
