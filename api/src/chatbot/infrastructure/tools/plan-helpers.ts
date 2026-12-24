import { convertUsdToBob } from '../../../exchange-rate/domain/ExchangeRateProvider.js';
import type { ExchangeRateProvider } from '../../../exchange-rate/domain/ExchangeRateProvider.js';
import type { Quote } from '../../../quotes/domain/Quote.js';
import type { QuoteLine } from '../../../quotes/domain/QuoteBalance.js';
import type { PlanLineMatch } from '../../../quotes/domain/QuotePlanMatching.js';
import { allowedSurfacesForTooth } from '../../../shared/validators/tooth-surface.validator.js';
import type { ToothSurfaceCode } from '../../../shared/validators/tooth-surface.validator.js';
import { toothTypeFor } from '../../../shared/validators/tooth.validator.js';
import type { Treatment } from '../../../treatments/domain/Treatment.js';
import { typeAllowsQuantity } from '../../../treatments/domain/TreatmentApplicationType.js';
import {
  bobLabel,
  FIELD,
  PHRASE,
  shortDate,
  SURFACE,
  tr,
  usdLabel,
} from '../../application/action-texts.js';
import type { ActionProposalLine } from '../../domain/ChatAttachment.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import { round2 } from './doctor-common.js';
import type { SurfaceName } from './dto/doctor-plan-args.dto.js';
import { found, instead, line, problem } from './proposal-helpers.js';
import type { Resolved } from './proposal-helpers.js';

/**
 * Piezas comunes de las propuestas sobre cobros, tratamientos y presupuestos:
 * validan lo que el doctor dictó con las mismas reglas que el panel, antes de
 * mostrar la tarjeta, y arman sus filas.
 */
type ScopedTreatment = Pick<Treatment, 'name' | 'applicationType'>;

/** Filas de tratamientos que entran en una tarjeta antes de resumir el resto. */
const MAX_CARD_ROWS = 6;
const CURRENCY_USD = 'USD';
/** Medio centavo: por debajo, dos montos son el mismo. */
export const AMOUNT_TOLERANCE = 0.005;

const SURFACE_CODE: Record<SurfaceName, ToothSurfaceCode> = {
  vestibular: 'vestibular',
  palatina: 'palatal',
  lingual: 'lingual',
  mesial: 'mesial',
  distal: 'distal',
  oclusal: 'occlusal',
  incisal: 'incisal',
};

export function sameAmount(a: number, b: number): boolean {
  return Math.abs(a - b) < AMOUNT_TOLERANCE;
}

/** Lo que el presupuesto dice hoy de la línea que se cumpliría, en bolivianos. */
export function planLineTotal(match: PlanLineMatch): number {
  const line = match.quote.lines.find((item) => item.key === match.lineKey);
  return line?.total ?? match.items[0].subtotal;
}

/**
 * Ese total en la moneda del tratamiento: uno en dólares vuelve con el tipo
 * de cambio con que se presupuestó (la misma cuenta que el panel).
 */
export function planLinePrice(match: PlanLineMatch, currency: string): number {
  const total = planLineTotal(match);
  const rate = match.items[0].exchangeRate;
  return currency === CURRENCY_USD && rate ? round2(total / rate) : total;
}

/**
 * true si registrar a ese precio deja la línea del presupuesto como está. Un
 * precio en dólares se compara al tipo de cambio con que se presupuestó
 * (igual que TreatmentPlanService).
 */
export function keepsPlanPrice(
  match: PlanLineMatch,
  currency: string,
  charged: number,
  quantity: number,
): boolean {
  const [item] = match.items;
  const atQuotedRate =
    currency === CURRENCY_USD && item.exchangeRate
      ? convertUsdToBob(charged, item.exchangeRate)
      : charged;
  return (
    item.quantity === quantity &&
    sameAmount(round2(atQuotedRate), planLineTotal(match))
  );
}

/**
 * Las piezas sobre las que va el tratamiento, ordenadas y sin repetir. Mismas
 * reglas que assertTeethMatchApplicationType: una, una o varias, o ninguna.
 */
export function teethOf(
  treatment: ScopedTreatment,
  requested: readonly number[] | undefined,
): Resolved<number[]> {
  const teeth = [...new Set(requested ?? [])].sort((a, b) => a - b);
  const unknown = teeth.filter((tooth) => toothTypeFor(tooth) === null);
  if (unknown.length > 0) {
    return instead({
      error: 'invalid_tooth',
      teeth: unknown,
      note: 'Esos números de pieza no existen (11 a 48 en dientes permanentes, 51 a 85 en los de leche). Pregunta cuál es.',
    });
  }
  const name = `«${treatment.name}»`;
  if (treatment.applicationType === 'single_tooth') {
    if (teeth.length === 1) return found(teeth);
    return instead(
      teeth.length === 0
        ? problem(
            'tooth_required',
            `${name} va sobre una pieza: pregunta en cuál.`,
          )
        : problem(
            'one_tooth_each',
            `${name} va una pieza por vez: llama una vez por cada pieza (hasta 3 tarjetas a la vez).`,
          ),
    );
  }
  if (treatment.applicationType === 'multiple_teeth') {
    return teeth.length > 0
      ? found(teeth)
      : instead(
          problem(
            'tooth_required',
            `${name} va sobre una o varias piezas: pregunta en cuáles.`,
          ),
        );
  }
  return teeth.length === 0
    ? found(teeth)
    : instead(
        problem(
          'teeth_not_allowed',
          `${name} no lleva piezas: llama otra vez sin teeth.`,
        ),
      );
}

/** La cantidad: solo los tratamientos que no van sobre piezas admiten más de una. */
export function quantityOf(
  treatment: ScopedTreatment,
  requested: number | undefined,
): Resolved<number> {
  const quantity = requested ?? 1;
  return quantity === 1 || typeAllowsQuantity(treatment.applicationType)
    ? found(quantity)
    : instead(
        problem(
          'quantity_not_allowed',
          `«${treatment.name}» va sobre piezas, no lleva cantidad: llama otra vez sin quantity.`,
        ),
      );
}

function surfaceName(code: ToothSurfaceCode): string {
  return tr(SURFACE[code]);
}

/**
 * Las caras tratadas, como códigos del catálogo. Desde el chat solo con una
 * pieza: con varias, cada una lleva las suyas y eso se marca en el panel.
 */
export function surfacesOf(
  teeth: readonly number[],
  names: readonly SurfaceName[] | undefined,
): Resolved<ToothSurfaceCode[]> {
  const codes = [...new Set((names ?? []).map((name) => SURFACE_CODE[name]))];
  if (codes.length === 0) return found([]);
  if (teeth.length !== 1) {
    return instead(
      problem(
        'surfaces_need_one_tooth',
        'Las caras se registran desde aquí solo con una pieza. Llama otra vez sin surfaces y dile que las caras de cada pieza se marcan en el panel.',
      ),
    );
  }
  const allowed = allowedSurfacesForTooth(teeth[0]);
  const wrong = codes.filter((code) => !allowed.has(code));
  if (wrong.length > 0) {
    return instead({
      error: 'invalid_surface',
      surfaces: wrong.map(surfaceName),
      toothHas: [...allowed].map(surfaceName),
      note: `La pieza ${teeth[0]} no tiene esas caras. Dile cuáles tiene y pregunta.`,
    });
  }
  return found(codes);
}

/** Un precio en la moneda del tratamiento y lo que vale hoy en bolivianos. */
export interface ShownPrice {
  amount: number;
  currency: string;
  bob: number;
  /** true si los bolivianos salen del tipo de cambio de hoy (tratamiento en dólares). */
  atTodayRate: boolean;
}

export const NO_RATE = problem(
  'no_exchange_rate',
  'Ese tratamiento cotiza en dólares y ahora no se pudo obtener el tipo de cambio. Dile que lo intente en unos minutos o lo haga desde el panel.',
);

/** null si el tratamiento cotiza en dólares y no hay tipo de cambio. */
export async function priceToday(
  amount: number,
  currency: string,
  rates: ExchangeRateProvider,
): Promise<ShownPrice | null> {
  if (currency !== CURRENCY_USD) {
    return { amount, currency, bob: round2(amount), atTodayRate: false };
  }
  const rate = await rates.getUsdToBob();
  return rate
    ? {
        amount,
        currency,
        bob: convertUsdToBob(amount, rate.rate),
        atTodayRate: true,
      }
    : null;
}

/** «Bs. 250,00», o «USD 50,00 (Bs. 348,00)» si cotiza en dólares. */
export function priceLabel(
  price: Pick<ShownPrice, 'amount' | 'currency' | 'bob'>,
): string {
  return price.currency === CURRENCY_USD
    ? `${usdLabel(price.amount)} (${bobLabel(price.bob)})`
    : bobLabel(price.bob);
}

/** «pieza 16» o «piezas 16, 26», en el idioma del doctor. */
export function teethText(
  teeth: readonly number[],
  locale: ChatLocale,
): string {
  const word = tr(teeth.length === 1 ? FIELD.tooth : FIELD.teeth, locale);
  return `${word.toLowerCase()} ${teeth.join(', ')}`;
}

/** «Resina · pieza 16»: el tratamiento y dónde, para la línea de «hecho». */
export function treatmentLabel(
  name: string,
  teeth: readonly number[],
  locale: ChatLocale,
): string {
  return teeth.length > 0 ? `${name} · ${teethText(teeth, locale)}` : name;
}

/** Las filas «Pieza(s)» y «Cantidad» de una tarjeta, solo si aplican. */
export function scopeLines(
  teeth: readonly number[],
  quantity: number,
  locale: ChatLocale,
): ActionProposalLine[] {
  return [
    ...(teeth.length > 0
      ? [
          line(
            teeth.length === 1 ? FIELD.tooth : FIELD.teeth,
            teeth.join(', '),
            locale,
          ),
        ]
      : []),
    ...(quantity > 1 ? [line(FIELD.quantity, String(quantity), locale)] : []),
  ];
}

export function surfacesText(
  codes: readonly ToothSurfaceCode[],
  locale: ChatLocale,
): string {
  return codes.map((code) => tr(SURFACE[code], locale)).join(', ');
}

/**
 * Una fila por tratamiento con su monto. Si son muchos, los últimos se
 * juntan en una sola fila con su suma: el total de la tarjeta sigue cerrando.
 */
export function amountRows(
  rows: readonly { line: QuoteLine; amount: number }[],
  locale: ChatLocale,
): ActionProposalLine[] {
  const shown =
    rows.length > MAX_CARD_ROWS ? rows.slice(0, MAX_CARD_ROWS - 1) : rows;
  const rest = rows.slice(shown.length);
  return [
    ...shown.map((row) => ({
      label:
        row.line.toothNumbers.length > 0
          ? `${row.line.treatmentName} (${teethText(row.line.toothNumbers, locale)})`
          : row.line.treatmentName,
      value: bobLabel(row.amount),
    })),
    ...(rest.length > 0
      ? [
          {
            label: `${tr(FIELD.more, locale)} (${rest.length})`,
            value: bobLabel(round2(rest.reduce((sum, r) => sum + r.amount, 0))),
          },
        ]
      : []),
  ];
}

/**
 * La fila que dice de cuál presupuesto se habla, solo si el paciente tiene
 * más de uno: con uno solo no hay nada que distinguir.
 */
export function quoteLine(
  quote: Quote,
  quotes: readonly Quote[],
  locale: ChatLocale,
): ActionProposalLine[] {
  return quotes.length > 1
    ? [
        line(
          FIELD.quote,
          tr(PHRASE.quoteOf(shortDate(quote.createdAt, locale)), locale),
          locale,
        ),
      ]
    : [];
}
