import { fakeReceipt } from '../testing/receipt.fixture';
import { receiptDateTime, receiptRows } from './receipt-layout';

const text = (rows: ReturnType<typeof receiptRows>) =>
  rows
    .map((r) => {
      switch (r.kind) {
        case 'rule':
          return '---';
        case 'item':
          return `${r.label} [${r.detail}] = ${r.value}`;
        case 'pair':
        case 'total':
          return `${r.label} = ${r.value}`;
        default:
          return r.text;
      }
    })
    .slice(3);

describe('receiptRows', () => {
  it('dice a quién, qué se pagó, cuánto, lo que falta y quién cobró', () => {
    expect(text(receiptRows(fakeReceipt()))).toEqual([
      '---',
      'Recibo REC-001234',
      '23/12/2026 16:40',
      'Paciente: Ana Pérez Rojas',
      'CI 1234567-LP',
      '---',
      'Resina compuesta [Piezas 14, 15] = 250,00',
      'Limpieza dental [null] = 180,00',
      'Queda debiendo = 120,00',
      '---',
      'Total pagado = Bs. 430,00',
      'Forma de pago = Efectivo',
      'Debe en total = Bs. 120,00',
      'Cobrado por = Dr. Prueba Uno',
      '---',
      'No es factura. Gracias por tu visita.',
    ]);
  });

  it('lo que no se sabe no aparece, y una sola pieza va en singular', () => {
    const rows = text(
      receiptRows(
        fakeReceipt({
          patientDocument: null,
          paymentMethod: null,
          balanceAfter: null,
          collectedByName: null,
          notes: 'Pagó su hermana',
          lines: [{ treatmentName: 'Corona', toothNumbers: [36], amount: 1430, pendingAfter: null }],
          amount: 1430,
        }),
      ),
    );

    expect(rows).toEqual([
      '---',
      'Recibo REC-001234',
      '23/12/2026 16:40',
      'Paciente: Ana Pérez Rojas',
      '---',
      'Corona [Pieza 36] = 1.430,00',
      '---',
      'Total pagado = Bs. 1.430,00',
      'Nota: Pagó su hermana',
      '---',
      'No es factura. Gracias por tu visita.',
    ]);
  });

  it('un saldo en cero sí se dice: no debe nada', () => {
    expect(text(receiptRows(fakeReceipt({ balanceAfter: 0 })))).toContain(
      'Debe en total = Bs. 0,00',
    );
  });

  it('la medianoche es 00:00, en hora de Bolivia', () => {
    expect(receiptDateTime('2026-12-24T04:00:00.000Z')).toBe('24/12/2026 00:00');
  });
});
