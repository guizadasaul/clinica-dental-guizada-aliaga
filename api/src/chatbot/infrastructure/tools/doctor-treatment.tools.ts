import { Inject, Injectable } from '@nestjs/common';
import { ExchangeRateProvider } from '../../../exchange-rate/domain/ExchangeRateProvider.js';
import type { ExchangeRateProvider as IExchangeRateProvider } from '../../../exchange-rate/domain/ExchangeRateProvider.js';
import { FinancesService } from '../../../finances/application/finances.service.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import { findPlanLine } from '../../../quotes/domain/QuotePlanMatching.js';
import type { PlanLineMatch } from '../../../quotes/domain/QuotePlanMatching.js';
import type { ToothSurfaceCode } from '../../../shared/validators/tooth-surface.validator.js';
import { collapseSpaces } from '../../../shared/validators/transforms.js';
import type { PricedTreatment } from '../../../treatments/application/PricedTreatment.js';
import { TreatmentsService } from '../../../treatments/application/treatments.service.js';
import {
  bobLabel,
  FIELD,
  longDate,
  NOTE,
  PHRASE,
  tr,
} from '../../application/action-texts.js';
import { ChatActionsService } from '../../application/chat-actions.service.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ActionProposalLine } from '../../domain/ChatAttachment.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { clinicDate } from './clinic-time.js';
import { PATIENT_NAME_PARAMETER, round2 } from './doctor-common.js';
import {
  MAX_NOTES,
  MAX_QUANTITY,
  MAX_TEETH,
  ProposeTreatmentRecordArgsDto,
  SURFACE_NAMES,
} from './dto/doctor-plan-args.dto.js';
import { panelLinks, withButtons } from './panel-links.js';
import type { PatientCandidate } from './patient-lookup.js';
import { PatientProposalTool } from './patient-proposal.tool.js';
import {
  keepsPlanPrice,
  NO_RATE,
  planLinePrice,
  planLineTotal,
  priceLabel,
  priceToday,
  quantityOf,
  scopeLines,
  surfacesOf,
  surfacesText,
  teethOf,
  treatmentLabel,
} from './plan-helpers.js';
import type { ShownPrice } from './plan-helpers.js';
import {
  dictatedTeeth,
  findCatalogTreatment,
  found,
  instantOf,
  instead,
  line,
  problem,
  summaryOf,
} from './proposal-helpers.js';
import type { Resolved } from './proposal-helpers.js';

/**
 * Registrar desde el chat un tratamiento que el odontólogo ya realizó. La
 * herramienta valida lo dictado con las reglas del panel y deja la tarjeta:
 * qué se registra, a qué precio y qué le pasa al presupuesto del paciente
 * (cumple un tratamiento que ya estaba, o se suma a lo que debe). Se guarda
 * recién al confirmar, con el mismo servicio que la pantalla del panel.
 */
export const CATALOG_HINT =
  'Pregunta cuál es: list_services muestra los nombres del catálogo.';
const MIN_NOTES = 3;
const NOON = '12:00';

export const TREATMENT_PARAMETER = {
  type: 'string',
  minLength: 2,
  maxLength: 80,
  description: 'solo su nombre; las piezas van en teeth',
};
export const TEETH_PARAMETER = {
  type: 'array',
  items: { type: 'integer' },
  maxItems: MAX_TEETH,
  description: 'piezas (FDI), si va sobre piezas',
};
export const QUANTITY_PARAMETER = {
  type: 'integer',
  minimum: 1,
  maximum: MAX_QUANTITY,
  description: 'solo por unidad o caja',
};

/** Lo dictado, ya validado contra el tipo de tratamiento. */
interface RecordScope {
  teeth: number[];
  surfaces: ToothSurfaceCode[];
  /** undefined: no la dijo (si está en su presupuesto, vale la de ahí). */
  quantity: number | undefined;
  /** YYYY-MM-DD, en el calendario de la clínica. */
  date: string;
  notes: string | undefined;
}

/** A qué precio se registra y qué le pasa al presupuesto. */
interface RecordPrice {
  quantity: number;
  shown: ShownPrice;
  match: PlanLineMatch | null;
  /** Lo que decía el presupuesto, si este registro le cambia el precio. */
  planWas: number | null;
}

/** El día en que se hizo: hoy si no lo dijo, nunca un día futuro. */
function recordDate(date: string | undefined, now: Date): Resolved<string> {
  const today = clinicDate(now);
  if (!date) return found(today);
  if (!instantOf(date, NOON)) {
    return instead(problem('invalid_date', 'Esa fecha no existe.'));
  }
  return date <= today
    ? found(date)
    : instead(
        problem(
          'future_date',
          'Un tratamiento realizado no puede tener fecha futura. Si todavía no se hizo, lo que corresponde es agregarlo al presupuesto o agendar la cita.',
        ),
      );
}

function recordScope(
  treatment: PricedTreatment,
  args: ProposeTreatmentRecordArgsDto,
  now: Date,
): Resolved<RecordScope> {
  const teeth = teethOf(
    treatment,
    dictatedTeeth(args.teeth, args.treatment, treatment.name),
  );
  if (!teeth.ok) return teeth;
  const surfaces = surfacesOf(teeth.value, args.surfaces);
  if (!surfaces.ok) return surfaces;
  const quantity = quantityOf(treatment, args.quantity);
  if (!quantity.ok) return quantity;
  const date = recordDate(args.date, now);
  if (!date.ok) return date;
  const notes = collapseSpaces(args.notes ?? '');
  return found({
    teeth: teeth.value,
    surfaces: surfaces.value,
    quantity: args.quantity,
    date: date.value,
    notes: notes.length >= MIN_NOTES ? notes : undefined,
  });
}

function dateLabel(date: string, now: Date, locale: ChatLocale): string {
  // Un día de calendario: al mediodía UTC cae en ese mismo día en la clínica.
  const label = longDate(new Date(`${date}T${NOON}:00Z`), locale, now);
  return date === clinicDate(now)
    ? `${tr(PHRASE.today, locale)}, ${label}`
    : label;
}

@Injectable()
export class ProposeTreatmentRecordTool
  extends PatientProposalTool<ProposeTreatmentRecordArgsDto>
  implements ChatTool<ProposeTreatmentRecordArgsDto>
{
  readonly name = 'propose_treatment_record';
  readonly description =
    'Prepara registrar un tratamiento que YA se le hizo a un paciente. NO lo guarda: muestra una tarjeta y el doctor la confirma. price: total cobrado, en la moneda del tratamiento; sin él, el de su presupuesto o el del catálogo.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      patient: PATIENT_NAME_PARAMETER,
      treatment: TREATMENT_PARAMETER,
      teeth: TEETH_PARAMETER,
      surfaces: {
        type: 'array',
        items: { type: 'string', enum: [...SURFACE_NAMES] },
        description: 'caras tratadas, solo con una pieza',
      },
      price: { type: 'number', exclusiveMinimum: 0 },
      quantity: QUANTITY_PARAMETER,
      date: { type: 'string', description: 'YYYY-MM-DD; por defecto, hoy' },
      notes: { type: 'string', maxLength: MAX_NOTES },
    },
    required: ['patient', 'treatment'],
    additionalProperties: false,
  };
  readonly argsDto = ProposeTreatmentRecordArgsDto;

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
    args: ProposeTreatmentRecordArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const treatment = await findCatalogTreatment(
      this.treatmentsService,
      args.treatment,
      CATALOG_HINT,
    );
    if (!treatment.ok) return treatment.output;
    const now = new Date();
    const scope = recordScope(treatment.value, args, now);
    if (!scope.ok) return scope.output;
    const { locale } = context;
    // Mismo requisito que el panel (CLI-189): sin diagnóstico no se registra.
    if (
      !(await this.patientsService.findCurrentDentalExam(patient.patientId))
    ) {
      return withButtons(
        problem(
          'diagnosis_required',
          'Antes de registrar un tratamiento hay que terminar el diagnóstico del paciente, y eso se hace en el panel: nombra el botón.',
        ),
        [panelLinks.diagnosis(locale, patient.patientId)],
      );
    }
    const price = await this.priceOf(
      patient,
      treatment.value,
      scope.value,
      args,
    );
    if (!price.ok) return price.output;

    const { teeth, surfaces, date, notes } = scope.value;
    const { quantity, shown, match, planWas } = price.value;
    const lines: ActionProposalLine[] = [
      line(FIELD.patient, patient.name, locale),
      line(FIELD.treatment, treatment.value.name, locale),
      ...scopeLines(teeth, quantity, locale),
      ...(surfaces.length > 0
        ? [line(FIELD.surfaces, surfacesText(surfaces, locale), locale)]
        : []),
      line(FIELD.price, priceLabel(shown), locale),
      line(FIELD.date, dateLabel(date, now, locale), locale),
      ...(notes ? [line(FIELD.notes, notes, locale)] : []),
    ];
    const cardNotes = match
      ? [
          tr(NOTE.fulfillsPlan, locale),
          ...(planWas === null
            ? []
            : [
                tr(
                  PHRASE.planPriceChanges(
                    bobLabel(planWas),
                    bobLabel(shown.bob),
                  ),
                  locale,
                ),
              ]),
        ]
      : [tr(NOTE.addsToDebt, locale)];
    return this.actions.propose(actor, context, {
      kind: 'treatment_record',
      patientId: patient.patientId,
      payload: {
        patientId: patient.patientId,
        treatmentId: treatment.value.id,
        teeth,
        ...(surfaces.length > 0 && { surfaces }),
        priceCharged: shown.amount,
        quantity,
        procedureDate: date,
        ...(notes && { notes }),
        // Lo que la tarjeta dice del presupuesto: al confirmar tiene que seguir igual.
        expectedLineKey: match?.lineKey ?? null,
        ...(match && { expectedLineTotal: planLineTotal(match) }),
        ...(shown.atTodayRate && { expectedBob: shown.bob }),
      },
      summary: summaryOf(
        'treatment_record',
        locale,
        lines,
        cardNotes,
        `${treatmentLabel(treatment.value.name, teeth, locale)} · ${patient.name}`,
      ),
    });
  }

  /**
   * El precio a registrar. Sin uno dictado, el de su presupuesto si el
   * tratamiento ya estaba ahí (como propone el panel), o el del catálogo.
   */
  private async priceOf(
    patient: PatientCandidate,
    treatment: PricedTreatment,
    scope: RecordScope,
    args: ProposeTreatmentRecordArgsDto,
  ): Promise<Resolved<RecordPrice>> {
    const { quotes } = await this.financesService.getPatientDetail(
      patient.patientId,
    );
    const match = findPlanLine(quotes, {
      treatmentId: treatment.id,
      applicationType: treatment.applicationType,
      toothNumbers: scope.teeth,
    });
    const quantity = scope.quantity ?? match?.items[0].quantity ?? 1;
    const planned =
      match?.items[0].quantity === quantity
        ? planLinePrice(match, treatment.currency)
        : round2(treatment.basePrice * quantity);
    const charged = args.price ?? planned;
    if (charged <= 0) {
      return instead(
        problem(
          'price_required',
          'Ese tratamiento no tiene precio en el catálogo: pregunta cuánto se cobró y llama otra vez con price.',
        ),
      );
    }
    if (match && keepsPlanPrice(match, treatment.currency, charged, quantity)) {
      // El presupuesto queda como está: vale lo que ya decía en bolivianos.
      return found({
        quantity,
        match,
        planWas: null,
        shown: {
          amount: charged,
          currency: treatment.currency,
          bob: planLineTotal(match),
          atTodayRate: false,
        },
      });
    }
    const shown = await priceToday(charged, treatment.currency, this.rates);
    return shown
      ? found({
          quantity,
          match,
          planWas: match ? planLineTotal(match) : null,
          shown,
        })
      : instead(NO_RATE);
  }
}

export const DOCTOR_TREATMENT_TOOLS = [ProposeTreatmentRecordTool];
