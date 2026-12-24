import { formatAmount, formatBs, parseAmount } from './money.util';

describe('formatBs', () => {
  it('usa el formato boliviano con dos decimales', () => {
    expect(formatBs(1250)).toBe('Bs. 1.250,00');
    expect(formatBs(0.5)).toBe('Bs. 0,50');
  });
});

describe('parseAmount', () => {
  it.each([
    ['250', 250],
    ['250,5', 250.5],
    ['250.50', 250.5],
    ['250,', 250],
    ['0,50', 0.5],
    ['1.250', 1250],
    ['1,250', 1250],
    ['1.250,00', 1250],
    ['1,250.75', 1250.75],
    ['12.500.000', 12_500_000],
    [' Bs. 1 250 ', 1250],
    ['$700', 700],
    ['0', 0],
  ])('entiende "%s"', (text, value) => {
    expect(parseAmount(text)).toBe(value);
  });

  it.each(['', '   ', 'gratis', '-5', '12.5.0000', '1.25.000', ',50', '0.125', '1.250,500', '2x'])(
    'no adivina "%s"',
    (text) => {
      expect(parseAmount(text)).toBeNull();
    },
  );

  it('lee lo que escribe formatAmount', () => {
    for (const value of [1, 80.5, 1250, 999_999.99]) {
      expect(parseAmount(formatAmount(value))).toBe(value);
    }
  });
});
