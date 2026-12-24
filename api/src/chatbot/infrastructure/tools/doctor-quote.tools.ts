import { Inject, Injectable } from '@nestjs/common';
import { ExchangeRateProvider } from '../../../exchange-rate/domain/ExchangeRateProvider.js';
import type { ExchangeRateProvider as IExchangeRateProvider } from '../../../exchange-rate/domain/ExchangeRateProvider.js';
import { FinancesService } from '../../../finances/application/finances.service.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import type { Quote } from '../../../quotes/domain/Quote.js';
import type { QuoteLine } from '../../../quotes/domain/QuoteBalance.js';
import { findOpenQuote } from '../../../quotes/domain/QuotePlanMatching.js';
import { TreatmentsService } from '../../../treatments/application/treatments.service.js';
import {
  bobLabel,
  FIELD,
  NOTE,
  PHRASE,
  tr,
} from '../../application/action-texts.js';
import { ChatActionsService } from '../../application/chat-actions.service.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { PATIENT_NAME_PARAMETER, round2, teethLabel } from './doctor-common.js';
import {
  CATALOG_HINT,
  QUANTITY_PARAMETER,
  TEETH_PARAMETER,
  TREATMENT_PARAMETER,
} from './doctor-treatment.tools.js';
import {
  ProposeQuoteChangeArgsDto,
  QUOTE_CHANGES,
} from './dto/doctor-plan-args.dto.js';
import { panelLinks, withButtons } from './panel-links.js';
import type { PatientCandidate } from './patient-lookup.js';
import { PatientProposalTool } from './patient-proposal.tool.js';
import {
  amountRows,
  NO_RATE,
  priceLabel,
  priceToday,
  quantityOf,
  quoteLine,
  scopeLines,
  teethOf,
  treatmentLabel,
} from './plan-helpers.js';
import {
  dictatedTeeth,
  findCatalogTreatment,
  found,
  instead,
  line,
  nameMatches,
  problem,
  splitTeeth,
  summaryOf,
} from './proposal-helpers.js';
import type { Resolved } from './proposal-helpers.js';

/**
 * Cambios en el presupuesto abierto de un paciente desde el chat del
 * odontólogo: el mismo presupuesto que edita el armador del panel (el
 * pendiente o con pago parcial más reciente). Cada cambio queda en una
 * tarjeta y se guarda recién al confirmar, con QuotesService.
 */
const MAX_CANDIDATES = 8;

const TREATMENT_REQUIRED = problem(
  'treatment_required',
  'Falta decir qué tratamiento: pregúntalo.',
);

function noOpenQuote(what: string) {
  return problem(
    'no_open_quote',
    `No tiene un presupuesto abierto: no hay nada que ${what}.`,
  );
}

function lineView(item: QuoteLine) {
  return {
    treatment: item.treatmentName,
    ...(item.toothNumbers.length > 0 && {
      teeth: teethLabel(item.toothNumbers),
    }),
    totalBob: round2(item.total),
  };
}

function sameTeeth(a: readonly number[], b: readonly number[]): boolean {
  const sorted = a.toSorted((x, y) => x - y);
  return sorted.length === b.length && sorted.every((n, i) => n === b[i]);
}

/** Sin piezas y con el mismo nombre y precio: da igual cuál se quita. */
function interchangeable(lines: readonly QuoteLine[]): boolean {
  const [first] = lines;
  return lines.every(
    (item) =>
      item.toothNumbers.length === 0 &&
      item.treatmentName === first.treatmentName &&
      item.total === first.total,
  );
}

/** Las líneas del presupuesto con ese nombre y, si se dijeron, sobre esas piezas. */
function linesNamed(
  quote: Quote,
  name: string,
  teeth: readonly number[],
): QuoteLine[] {
  const wanted = [...new Set(teeth)].sort((a, b) => a - b);
  return quote.lines.filter(
    (item) =>
      nameMatches(item.treatmentName, name) &&
      (wanted.length === 0 || sameTeeth(item.toothNumbers, wanted)),
  );
}

/** Las líneas que nombró, también si la pieza vino pegada al nombre. */
function linesAsked(
  quote: Quote,
  treatment: string,
  teeth: readonly number[] | undefined,
): QuoteLine[] {
  const direct = linesNamed(quote, treatment, teeth ?? []);
  if (direct.length > 0) return direct;
  // «la endodoncia de la pieza 36»: la pieza vino pegada al nombre.
  const split = splitTeeth(treatment);
  if (!split) return direct;
  return linesNamed(quote, split.name, teeth?.length ? teeth : split.teeth);
}

/**
 * El tratamiento por realizar que el doctor quiere quitar. Lo ya realizado
 * no se quita (se debe); si varios coinciden, se pregunta cuál.
 */
function lineToRemove(
  quote: Quote,
  treatment: string,
  teeth: readonly number[] | undefined,
): Resolved<QuoteLine> {
  const matches = linesAsked(quote, treatment, teeth);
  const removable = matches.filter((item) => item.performedAt === null);
  const last = removable.at(-1);
  if (last && (removable.length === 1 || interchangeable(removable))) {
    return found(last);
  }
  if (removable.length > 1) {
    return instead({
      ambiguousLine: true,
      candidates: removable.slice(0, MAX_CANDIDATES).map(lineView),
      note: 'Varios tratamientos de su presupuesto coinciden: pregunta cuál y llama otra vez con el nombre completo o sus piezas (teeth).',
    });
  }
  if (matches.length > 0) {
    return instead(
      problem(
        'already_performed',
        'Ese tratamiento ya se realizó: no se puede quitar del presupuesto.',
      ),
    );
  }
  return instead({
    error: 'line_not_found',
    toPerform: quote.lines
      .filter((item) => item.performedAt === null)
      .slice(0, MAX_CANDIDATES)
      .map(lineView),
    note: 'Ese tratamiento no está por realizar en su presupuesto abierto. Dile qué hay y pregunta cuál quitar.',
  });
}

/** Si el paciente ya ve el presupuesto o todavía es un borrador. */
function visibilityNote(quote: Quote, locale: ChatLocale): string {
  return tr(quote.sharedAt ? NOTE.quoteVisible : NOTE.quoteDraft, locale);
}

function totalChange(from: number, to: number, locale: ChatLocale): string {
  return tr(PHRASE.quoteTotalChanges(bobLabel(from), bobLabel(to)), locale);
}

@Injectable()
export class ProposeQuoteChangeTool
  extends PatientProposalTool<ProposeQuoteChangeArgsDto>
  implements ChatTool<ProposeQuoteChangeArgsDto>
{
  readonly name = 'propose_quote_change';
  readonly description =
    'Prepara un cambio en el presupuesto abierto de un paciente: add (agregar un tratamiento por realizar), remove (quitar uno sin realizar) o share (compartirlo con él). NO lo guarda: muestra una tarjeta y el doctor la confirma. add y remove piden treatment. price: por unidad, en la moneda del tratamiento, si no es el del catálogo.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...QUOTE_CHANGES] },
      patient: PATIENT_NAME_PARAMETER,
      treatment: TREATMENT_PARAMETER,
      teeth: TEETH_PARAMETER,
      price: { type: 'number', exclusiveMinimum: 0 },
      quantity: QUANTITY_PARAMETER,
    },
    required: ['action', 'patient'],
    additionalProperties: false,
  };
  readonly argsDto = ProposeQuoteChangeArgsDto;

  constructor(
    patientsService: PatientsService,
    private readonly treatmentsService: TreatmentsService,
    private readonly financesService: FinancesService,
    @Inject(ExchangeRateProvider)
    private readonly rates: IExchangeRateProvider,
    private readonly actions: ChatActionsService,
  ) {
    super(patientsService);
  }

  protected async proposeFor(
    actor: ChatActor,
    patient: PatientCandidate,
    args: ProposeQuoteChangeArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const { quotes } = await this.financesService.getPatientDetail(
      patient.patientId,
    );
    // El mismo que abre el armador del panel.
    const open = findOpenQuote(quotes);
    if (args.action === 'add') {
      return this.proposeAdd(actor, patient, args, context, open);
    }
    if (!open) {
      return noOpenQuote(args.action === 'remove' ? 'quitar' : 'compartir');
    }
    return args.action === 'remove'
      ? this.proposeRemove(actor, patient, args, context, open)
      : this.proposeShare(actor, patient, context, open, quotes);
  }

  private async proposeAdd(
    actor: ChatActor,
    patient: PatientCandidate,
    args: ProposeQuoteChangeArgsDto,
    context: ToolContext,
    open: Quote | null,
  ): Promise<unknown> {
    if (!args.treatment) return TREATMENT_REQUIRED;
    const treatment = await findCatalogTreatment(
      this.treatmentsService,
      args.treatment,
      CATALOG_HINT,
    );
    if (!treatment.ok) return treatment.output;
    const teeth = teethOf(
      treatment.value,
      dictatedTeeth(args.teeth, args.treatment, treatment.value.name),
    );
    if (!teeth.ok) return teeth.output;
    const quantity = quantityOf(treatment.value, args.quantity);
    if (!quantity.ok) return quantity.output;
    const { locale } = context;
    // Un presupuesto nuevo pide el diagnóstico terminado (CLI-189), como en el panel.
    if (
      !open &&
      !(await this.patientsService.findCurrentDentalExam(patient.patientId))
    ) {
      return withButtons(
        problem(
          'diagnosis_required',
          'Antes de armar su presupuesto hay que terminar el diagnóstico del paciente, y eso se hace en el panel: nombra el botón.',
        ),
        [panelLinks.diagnosis(locale, patient.patientId)],
      );
    }
    const unit = await priceToday(
      args.price ?? treatment.value.basePrice,
      treatment.value.currency,
      this.rates,
    );
    if (!unit) return NO_RATE;

    const subtotal = round2(unit.bob * quantity.value);
    const cardNotes = open
      ? [
          visibilityNote(open, locale),
          totalChange(
            open.totalAmount,
            round2(open.totalAmount + subtotal),
            locale,
          ),
        ]
      : [tr(NOTE.newQuote, locale), tr(NOTE.quoteDraft, locale)];
    return this.actions.propose(actor, context, {
      kind: 'quote_item_add',
      patientId: patient.patientId,
      payload: {
        patientId: patient.patientId,
        // null: hoy no tiene uno abierto y se crea al confirmar.
        quoteId: open?.id ?? null,
        expectedQuoteTotal: open?.totalAmount ?? 0,
        treatmentId: treatment.value.id,
        teeth: teeth.value,
        unitPrice: unit.amount,
        quantity: quantity.value,
        expectedSubtotal: subtotal,
      },
      summary: summaryOf(
        'quote_item_add',
        locale,
        [
          line(FIELD.patient, patient.name, locale),
          line(FIELD.treatment, treatment.value.name, locale),
          ...scopeLines(teeth.value, quantity.value, locale),
          line(FIELD.price, priceLabel(unit), locale),
          ...(quantity.value > 1
            ? [line(FIELD.total, bobLabel(subtotal), locale)]
            : []),
        ],
        cardNotes,
        `${treatmentLabel(treatment.value.name, teeth.value, locale)} · ${patient.name}`,
      ),
    });
  }

  private async proposeRemove(
    actor: ChatActor,
    patient: PatientCandidate,
    args: ProposeQuoteChangeArgsDto,
    context: ToolContext,
    open: Quote,
  ): Promise<unknown> {
    if (!args.treatment) return TREATMENT_REQUIRED;
    const target = lineToRemove(open, args.treatment, args.teeth);
    if (!target.ok) return target.output;
    const { locale } = context;
    const item = target.value;
    // Con pagos encima, quitarlo mueve ese dinero a otros tratamientos: eso
    // se decide mirando el presupuesto entero, en el panel.
    if (item.paid > 0) {
      return withButtons(
        problem(
          'line_has_payments',
          'Ese tratamiento ya tiene pagos: se quita desde su presupuesto en el panel, donde se ve qué pasa con lo pagado. Nombra el botón.',
        ),
        [panelLinks.patientQuote(locale, patient.patientId)],
      );
    }
    return this.actions.propose(actor, context, {
      kind: 'quote_item_remove',
      patientId: patient.patientId,
      payload: {
        patientId: patient.patientId,
        quoteId: open.id,
        expectedQuoteTotal: open.totalAmount,
        lineKey: item.key,
        expectedTotal: item.total,
      },
      summary: summaryOf(
        'quote_item_remove',
        locale,
        [
          line(FIELD.patient, patient.name, locale),
          line(FIELD.treatment, item.treatmentName, locale),
          ...scopeLines(item.toothNumbers, 1, locale),
          line(FIELD.price, bobLabel(item.total), locale),
        ],
        [
          ...(open.sharedAt ? [tr(NOTE.quoteVisible, locale)] : []),
          totalChange(
            open.totalAmount,
            round2(open.totalAmount - item.total),
            locale,
          ),
        ],
        `${treatmentLabel(item.treatmentName, item.toothNumbers, locale)} · ${patient.name}`,
      ),
    });
  }

  private async proposeShare(
    actor: ChatActor,
    patient: PatientCandidate,
    context: ToolContext,
    open: Quote,
    quotes: readonly Quote[],
  ): Promise<unknown> {
    if (open.sharedAt) {
      return problem(
        'already_shared',
        'Su presupuesto abierto ya está compartido: el paciente lo ve en su cuenta, con cada cambio.',
      );
    }
    if (open.lines.length === 0) {
      return problem(
        'empty_quote',
        'Su presupuesto no tiene tratamientos: no hay nada que compartir.',
      );
    }
    const { locale } = context;
    const total = bobLabel(open.totalAmount);
    return this.actions.propose(actor, context, {
      kind: 'quote_share',
      patientId: patient.patientId,
      payload: {
        patientId: patient.patientId,
        quoteId: open.id,
        expectedQuoteTotal: open.totalAmount,
        expectedLines: open.lines.length,
      },
      summary: summaryOf(
        'quote_share',
        locale,
        [
          line(FIELD.patient, patient.name, locale),
          ...quoteLine(open, quotes, locale),
          ...amountRows(
            open.lines.map((item) => ({ line: item, amount: item.total })),
            locale,
          ),
          line(FIELD.total, total, locale),
        ],
        [tr(NOTE.shareQuote, locale)],
        `${total} · ${patient.name}`,
      ),
    });
  }
}

export const DOCTOR_QUOTE_TOOLS = [ProposeQuoteChangeTool];
