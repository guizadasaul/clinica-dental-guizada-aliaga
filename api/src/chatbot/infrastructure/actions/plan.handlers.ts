import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ExchangeRateProvider } from '../../../exchange-rate/domain/ExchangeRateProvider.js';
import type { ExchangeRateProvider as IExchangeRateProvider } from '../../../exchange-rate/domain/ExchangeRateProvider.js';
import { FinancesService } from '../../../finances/application/finances.service.js';
import type { PatientFinanceDetail } from '../../../finances/application/finances.service.js';
import { chargedLines } from '../../../quotes/application/charged-lines.js';
import { QuotesService } from '../../../quotes/application/quotes.service.js';
import { TreatmentPlanService } from '../../../quotes/application/treatment-plan.service.js';
import type { Quote } from '../../../quotes/domain/Quote.js';
import {
  findOpenQuote,
  findPlanLine,
} from '../../../quotes/domain/QuotePlanMatching.js';
import type { PricedTreatment } from '../../../treatments/application/PricedTreatment.js';
import { TreatmentsService } from '../../../treatments/application/treatments.service.js';
import type { ChatActionKind } from '../../domain/ChatAction.js';
import type {
  ChatActionExecution,
  ChatActionHandler,
  ChatActionResult,
} from '../../domain/ChatActionHandler.js';
import type { ChatLink } from '../../domain/ChatLink.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import { round2 } from '../tools/doctor-common.js';
import { panelLinks } from '../tools/panel-links.js';
import {
  planLineTotal,
  priceToday,
  sameAmount,
} from '../tools/plan-helpers.js';
import { qrAttachment } from '../tools/qr-attachment.js';
import { PayloadReader } from './payload-reader.js';

/**
 * Lo que se ejecuta cuando el doctor confirma una propuesta sobre cobros,
 * tratamientos o presupuestos. Cada manejador llama al mismo servicio que la
 * pantalla del panel, así que sus reglas se aplican otra vez al guardar.
 *
 * Antes compara lo que hay ahora con lo que mostró la tarjeta (el saldo, el
 * presupuesto, el tipo de cambio): si algo cambió entre la propuesta y la
 * confirmación, no se ejecuta. Lo que el doctor vio es lo que se guarda.
 */
const AGAIN = 'Pídemelo otra vez para ver los datos de ahora';
const QUOTE_CHANGED = `El presupuesto cambió mientras tanto. ${AGAIN}`;
const BALANCE_CHANGED = `El saldo cambió mientras tanto. ${AGAIN}`;
const RATE_CHANGED = `El tipo de cambio cambió mientras tanto. ${AGAIN}`;
const TREATMENT_GONE = `Ese tratamiento ya no está en el catálogo. ${AGAIN}`;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type PatientScreen = (locale: ChatLocale, patientId: string) => ChatLink;

/** El presupuesto de ESE paciente: uno de otro paciente es como si no existiera. */
function quoteOf(detail: PatientFinanceDetail, quoteId: string): Quote {
  const quote = detail.quotes.find((candidate) => candidate.id === quoteId);
  if (!quote) {
    throw new NotFoundException('Presupuesto no encontrado');
  }
  return quote;
}

async function activeTreatment(
  treatments: TreatmentsService,
  treatmentId: string,
): Promise<PricedTreatment> {
  const treatment = (await treatments.findActive()).find(
    (candidate) => candidate.id === treatmentId,
  );
  if (!treatment) {
    throw new ConflictException(TREATMENT_GONE);
  }
  return treatment;
}

/** Acciones sobre un paciente: si no se pudo guardar, el botón lleva a su pantalla. */
abstract class PatientActionHandler implements ChatActionHandler {
  abstract readonly kind: ChatActionKind;
  /** La pantalla del panel donde esto mismo se hace a mano. */
  protected abstract readonly screen: PatientScreen;

  abstract execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult>;

  manualLink(
    locale: ChatLocale,
    payload: Record<string, unknown> | null,
  ): ChatLink {
    const patientId = payload?.['patientId'];
    return typeof patientId === 'string' && UUID.test(patientId)
      ? this.screen(locale, patientId)
      : panelLinks.patients(locale);
  }
}

@Injectable()
export class QrChargeCreateHandler extends PatientActionHandler {
  readonly kind = 'qr_charge_create';
  protected readonly screen = panelLinks.patientFinances;

  constructor(private readonly finances: FinancesService) {
    super();
  }

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    const reader = new PayloadReader(this.kind, payload);
    const patientId = reader.string('patientId');
    const quoteId = reader.string('quoteId');
    const lineKeys = reader.strings('lineKeys');
    const detail = await this.finances.getPatientDetail(patientId);
    const quote = quoteOf(detail, quoteId);
    // chargedLines rechaza (422) lo que ya no está en el presupuesto o ya se pagó.
    const { amount } = chargedLines(quote, lineKeys);
    if (!sameAmount(amount, reader.amount('expectedAmount'))) {
      throw new ConflictException(BALANCE_CHANGED);
    }
    const view = await this.finances.createQrCharge(quoteId, lineKeys);
    return {
      ref: view.chargeId,
      links: [panelLinks.patientFinances(execution.locale, patientId)],
      attachments: [
        {
          ...qrAttachment(view, quote),
          origin: 'doctor',
          payer: detail.patientName,
        },
      ],
    };
  }
}

@Injectable()
export class TreatmentRecordHandler extends PatientActionHandler {
  readonly kind = 'treatment_record';
  protected readonly screen = panelLinks.registerTreatment;

  constructor(
    private readonly treatmentPlan: TreatmentPlanService,
    private readonly finances: FinancesService,
    private readonly treatments: TreatmentsService,
    @Inject(ExchangeRateProvider)
    private readonly rates: IExchangeRateProvider,
  ) {
    super();
  }

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    // Quién lo realizó sale de la sesión que confirma, nunca de la propuesta.
    if (!execution.authUserId) {
      throw new ForbiddenException('Sesión sin identidad');
    }
    const reader = new PayloadReader(this.kind, payload);
    const patientId = reader.string('patientId');
    const treatmentId = reader.string('treatmentId');
    const teeth = reader.integers('teeth');
    const priceCharged = reader.amount('priceCharged');
    const treatment = await activeTreatment(this.treatments, treatmentId);
    await this.assertSamePlan(reader, patientId, treatment, teeth);
    const expectedBob = reader.optionalAmount('expectedBob');
    if (expectedBob !== undefined) {
      const today = await priceToday(
        priceCharged,
        treatment.currency,
        this.rates,
      );
      if (!today || !sameAmount(today.bob, expectedBob)) {
        throw new ConflictException(RATE_CHANGED);
      }
    }

    const surfaces = reader.optionalStrings('surfaces');
    const created = await this.treatmentPlan.registerProcedure(
      patientId,
      execution.authUserId,
      {
        teeth: teeth.map((number) => ({ number, surfaces })),
        treatmentId,
        priceCharged,
        quantity: reader.integer('quantity'),
        // Un día de calendario, como lo manda el panel.
        procedureDate: new Date(reader.instant('procedureDate')),
        notes: reader.optionalString('notes'),
      },
    );
    return {
      ref: created[0]?.id ?? null,
      links: [panelLinks.patientFile(execution.locale, patientId)],
    };
  }

  /**
   * La tarjeta dijo si cumple un tratamiento del presupuesto (y cuál era su
   * precio) o si se suma a lo que debe. Eso tiene que seguir siendo cierto.
   */
  private async assertSamePlan(
    reader: PayloadReader,
    patientId: string,
    treatment: PricedTreatment,
    teeth: number[],
  ): Promise<void> {
    const { quotes } = await this.finances.getPatientDetail(patientId);
    const match = findPlanLine(quotes, {
      treatmentId: treatment.id,
      applicationType: treatment.applicationType,
      toothNumbers: teeth,
    });
    if ((match?.lineKey ?? null) !== reader.nullableString('expectedLineKey')) {
      throw new ConflictException(QUOTE_CHANGED);
    }
    if (
      match &&
      !sameAmount(planLineTotal(match), reader.nonNegative('expectedLineTotal'))
    ) {
      throw new ConflictException(QUOTE_CHANGED);
    }
  }
}

/** Base de los cambios al presupuesto: el botón lleva al armador del panel. */
abstract class QuoteActionHandler extends PatientActionHandler {
  protected readonly screen = panelLinks.patientQuote;

  protected constructor(
    protected readonly finances: FinancesService,
    protected readonly quotes: QuotesService,
  ) {
    super();
  }

  protected done(
    execution: ChatActionExecution,
    patientId: string,
    quoteId: string,
  ): ChatActionResult {
    return {
      ref: quoteId,
      links: [panelLinks.patientQuote(execution.locale, patientId)],
    };
  }

  /** El presupuesto que mostró la tarjeta, si su total sigue siendo el mismo. */
  protected async unchangedQuote(
    reader: PayloadReader,
    patientId: string,
  ): Promise<Quote> {
    const quote = quoteOf(
      await this.finances.getPatientDetail(patientId),
      reader.string('quoteId'),
    );
    if (
      !sameAmount(quote.totalAmount, reader.nonNegative('expectedQuoteTotal'))
    ) {
      throw new ConflictException(QUOTE_CHANGED);
    }
    return quote;
  }
}

@Injectable()
export class QuoteItemAddHandler extends QuoteActionHandler {
  readonly kind = 'quote_item_add';

  constructor(
    finances: FinancesService,
    quotes: QuotesService,
    private readonly treatments: TreatmentsService,
    @Inject(ExchangeRateProvider)
    private readonly rates: IExchangeRateProvider,
  ) {
    super(finances, quotes);
  }

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    const reader = new PayloadReader(this.kind, payload);
    const patientId = reader.string('patientId');
    const treatmentId = reader.string('treatmentId');
    const unitPrice = reader.nonNegative('unitPrice');
    const quantity = reader.integer('quantity');
    const treatment = await activeTreatment(this.treatments, treatmentId);
    const { quotes } = await this.finances.getPatientDetail(patientId);
    // El abierto de ahora tiene que ser el que mostró la tarjeta (o ninguno).
    const open = findOpenQuote(quotes);
    if (
      (open?.id ?? null) !== reader.nullableString('quoteId') ||
      !sameAmount(
        open?.totalAmount ?? 0,
        reader.nonNegative('expectedQuoteTotal'),
      )
    ) {
      throw new ConflictException(QUOTE_CHANGED);
    }
    const unit = await priceToday(unitPrice, treatment.currency, this.rates);
    if (
      !unit ||
      !sameAmount(
        round2(unit.bob * quantity),
        reader.nonNegative('expectedSubtotal'),
      )
    ) {
      throw new ConflictException(RATE_CHANGED);
    }

    const quoteId =
      open?.id ?? (await this.quotes.createForPatient(patientId)).id;
    // El precio va explícito: se guarda el que mostró la tarjeta aunque el
    // catálogo haya cambiado entre medio.
    await this.quotes.addItem(quoteId, {
      treatmentId,
      toothNumbers: reader.integers('teeth'),
      customPrice: unitPrice,
      quantity,
    });
    return this.done(execution, patientId, quoteId);
  }
}

@Injectable()
export class QuoteItemRemoveHandler extends QuoteActionHandler {
  readonly kind = 'quote_item_remove';

  constructor(finances: FinancesService, quotes: QuotesService) {
    super(finances, quotes);
  }

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    const reader = new PayloadReader(this.kind, payload);
    const patientId = reader.string('patientId');
    const lineKey = reader.string('lineKey');
    const quote = await this.unchangedQuote(reader, patientId);
    const target = quote.lines.find((item) => item.key === lineKey);
    const row = quote.items.find(
      (item) => (item.applicationGroupId ?? item.id) === lineKey,
    );
    if (
      !target ||
      !row ||
      target.paid > 0 ||
      !sameAmount(target.total, reader.nonNegative('expectedTotal'))
    ) {
      throw new ConflictException(QUOTE_CHANGED);
    }
    // Si se realizó entre medio, removeItem lo rechaza con su propio mensaje.
    await this.quotes.removeItem(quote.id, row.id);
    return this.done(execution, patientId, quote.id);
  }
}

@Injectable()
export class QuoteShareHandler extends QuoteActionHandler {
  readonly kind = 'quote_share';

  constructor(finances: FinancesService, quotes: QuotesService) {
    super(finances, quotes);
  }

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    const reader = new PayloadReader(this.kind, payload);
    const patientId = reader.string('patientId');
    const quote = await this.unchangedQuote(reader, patientId);
    if (quote.lines.length !== reader.integer('expectedLines')) {
      throw new ConflictException(QUOTE_CHANGED);
    }
    await this.quotes.share(quote.id);
    return this.done(execution, patientId, quote.id);
  }
}

export const PLAN_ACTION_HANDLERS = [
  QrChargeCreateHandler,
  TreatmentRecordHandler,
  QuoteItemAddHandler,
  QuoteItemRemoveHandler,
  QuoteShareHandler,
];
