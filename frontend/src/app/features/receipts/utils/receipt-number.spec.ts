import { parseReceiptNumber, receiptNumberLabel } from './receipt-number';

describe('número de recibo', () => {
  it('se muestra con seis cifras', () => {
    expect(receiptNumberLabel(7)).toBe('REC-000007');
    expect(receiptNumberLabel(12501)).toBe('REC-012501');
  });

  it.each([
    ['12501', 12501],
    [' REC-012501 ', 12501],
    ['N° 12.501', 12501],
    ['', null],
    ['doce', null],
  ])('lee %j como %j', (text, value) => {
    expect(parseReceiptNumber(text)).toBe(value);
  });
});
