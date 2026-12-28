import { fakeReceipt } from '../testing/receipt.fixture';
import { receiptDateTime, receiptRows } from './receipt-layout';

const text = (rows: ReturnType<typeof receiptRows>) =>
  rows
    .map((r) => {
      switch (r.kind) {
        case 'rule':
          return '---';
        case 'gap':
          return '';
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
      '',
      'Limpieza dental [null] = null',
      'A cuenta = 180,00',
      'Saldo pendiente = 120,00',
      '---',
      'Total pagado = Bs. 430,00',
      'Forma de pago = Efectivo',
      'Saldo pendiente total = Bs. 120,00',
      'Cobrado por = Dr. Prueba Uno',
      '---',
      '¡Gracias por confiar en nosotros!',
      'Este recibo no es factura.',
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
      '¡Gracias por confiar en nosotros!',
      'Este recibo no es factura.',
    ]);
  });

  it('un saldo en cero sí se dice: ya pagó completo', () => {
    expect(text(receiptRows(fakeReceipt({ balanceAfter: 0 })))).toContain(
      'Saldo pendiente total = Bs. 0,00',
    );
  });

  it('un pago parcial va separado de los otros tratamientos, sin espacios de sobra', () => {
    const line = (treatmentName: string, pendingAfter: number) => ({ treatmentName, toothNumbers: [], amount: 10, pendingAfter });
    const lines = [line('A', 5), line('B', 5), line('C', 0), line('D', 0), line('E', 5)];
    const rows = receiptRows(fakeReceipt({ lines }));
    const from = rows.findIndex((r) => r.kind === 'item');
    const kinds = rows.slice(from - 1, rows.findIndex((r) => r.kind === 'total')).map((r) => r.kind);

    expect(kinds).toEqual([
      'rule', 'item', 'pair', 'pair',
      'gap', 'item', 'pair', 'pair',
      'gap', 'item', 'item',
      'gap', 'item', 'pair', 'pair', 'rule',
    ]);
  });

  it('es para el paciente: no le dice que debe', () => {
    const said = text(receiptRows(fakeReceipt())).join(' ');

    expect(said).not.toMatch(/\bdeb(e|es|iendo)\b|deuda/i);
  });

  it('la medianoche es 00:00, en hora de Bolivia', () => {
    expect(receiptDateTime('2026-12-24T04:00:00.000Z')).toBe('24/12/2026 00:00');
  });
});
