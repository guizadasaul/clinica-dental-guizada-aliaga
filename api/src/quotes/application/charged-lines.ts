import { UnprocessableEntityException } from '@nestjs/common';
import type { Quote } from '../domain/Quote';
import type { QuoteLine } from '../domain/QuoteBalance';
import type { NewQrChargeLineData } from '../domain/QuoteRepository';
import { round2 } from './quote-pricing';

/**
 * Un tratamiento que se cobra. La clave sola (de la línea del presupuesto) es
 * por su saldo completo; con monto, el doctor cobra solo una parte.
 */
export type LineToCharge = string | { key: string; amount: number };

export interface ChargedLines {
  lines: NewQrChargeLineData[];
  /** Suma de lo que se cobra de cada tratamiento elegido. */
  amount: number;
}

const toCents = (bs: number) => Math.round(bs * 100);

/** Lo que se cobra de una línea: el monto que se eligió, o el saldo completo. */
function amountToCharge(line: QuoteLine, chosen: number | undefined): number {
  if (line.pending <= 0) {
    throw new UnprocessableEntityException(
      'Alguno de los tratamientos elegidos ya está pagado',
    );
  }
  if (chosen === undefined) {
    return line.pending;
  }
  if (toCents(chosen) <= 0) {
    throw new UnprocessableEntityException(
      `El monto de ${line.treatmentName} tiene que ser mayor a 0`,
    );
  }
  if (toCents(chosen) > toCents(line.pending)) {
    throw new UnprocessableEntityException(
      `De ${line.treatmentName} debe Bs ${line.pending.toFixed(2)}: el monto no puede ser mayor`,
    );
  }
  return round2(chosen);
}

/**
 * Los tratamientos que se cobran y cuánto de cada uno: lo usan el QR del
 * paciente (CLI-218, siempre por el saldo completo) y el efectivo y el QR del
 * doctor (CLI-261), que puede cobrar una parte. 422 si alguno no es de este
 * presupuesto, ya está pagado o el monto pasa de lo que debe.
 */
export function chargedLines(
  quote: Quote,
  toCharge: LineToCharge[],
): ChargedLines {
  const chosen = new Map(
    toCharge.map((l) =>
      typeof l === 'string' ? [l, undefined] : [l.key, l.amount],
    ),
  );
  const groupIds = new Set(
    quote.items.map((i) => i.applicationGroupId).filter(Boolean),
  );

  const lines = [...chosen].map(([key, wanted]) => {
    const line = quote.lines.find((l) => l.key === key);
    if (!line) {
      throw new UnprocessableEntityException(
        'Alguno de los tratamientos elegidos no está en este presupuesto',
      );
    }
    const amount = amountToCharge(line, wanted);
    return groupIds.has(key)
      ? { applicationGroupId: key, amount }
      : { quoteItemId: key, amount };
  });
  return {
    lines,
    amount: round2(lines.reduce((sum, l) => sum + l.amount, 0)),
  };
}
