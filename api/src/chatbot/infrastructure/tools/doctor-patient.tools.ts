import { Injectable } from '@nestjs/common';
import { AppointmentsService } from '../../../appointments/application/appointments.service.js';
import type { PatientAppointment } from '../../../appointments/domain/PatientAppointment.js';
import { FinancesService } from '../../../finances/application/finances.service.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import type { Payment } from '../../../quotes/domain/Payment.js';
import type { Quote } from '../../../quotes/domain/Quote.js';
import type { QuoteLine } from '../../../quotes/domain/QuoteBalance.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import { ChatChannel } from '../../domain/ChatChannel.js';
import type { ChatLink } from '../../domain/ChatLink.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { clinicDate, clinicTime, clinicWeekday } from './clinic-time.js';
import {
  doctorIdOf,
  NOT_A_DOCTOR,
  PATIENT_PARAMETER,
  paymentMethodLabel,
  round2,
  teethLabel,
} from './doctor-common.js';
import {
  FindPatientsArgsDto,
  PatientArgsDto,
  PatientPaymentsArgsDto,
} from './dto/doctor-tool-args.dto.js';
import { panelLinks, withButtons } from './panel-links.js';
import {
  ageOf,
  ambiguousPatients,
  candidateView,
  loadPatients,
  patientNotFound,
  resolvePatient,
  scopeFor,
  searchPatients,
} from './patient-lookup.js';
import type { PatientCandidate } from './patient-lookup.js';

/**
 * Consultas del odontólogo sobre un paciente. Con sesión en el panel (o el
 * número vinculado) alcanza a cualquier paciente de la clínica, igual que en
 * el panel; con el número del perfil, solo a sus asignados. Ningún argumento
 * acepta un id: el paciente va por nombre. Sin historia clínica.
 */
const DEFAULT_PATIENTS = 15;
const MAX_SUMMARY_TREATMENTS = 10;
/** Cuántos presupuestos se numeran: las propuestas usan los mismos números. */
export const MAX_QUOTES = 5;
const MAX_LINES_PER_QUOTE = 25;
const DEFAULT_PAYMENTS = 10;

const PATIENT_ARGS: JsonSchema = {
  type: 'object',
  properties: { patient: PATIENT_PARAMETER },
  required: ['patient'],
  additionalProperties: false,
};

const QUOTE_STATUS_LABEL: Record<string, string> = {
  pending: 'pendiente',
  partially_paid: 'pago parcial',
  paid: 'pagado',
};

function visitView(appointment: PatientAppointment) {
  return {
    date: clinicDate(appointment.appointmentDatetime),
    weekday: clinicWeekday(appointment.appointmentDatetime),
    time: clinicTime(appointment.appointmentDatetime),
    ...(appointment.treatmentName && { treatment: appointment.treatmentName }),
  };
}

function lineStatus(line: QuoteLine): string {
  return line.performedAt
    ? `realizado el ${clinicDate(line.performedAt)}`
    : 'por realizar';
}

/**
 * Una línea con su número dentro del presupuesto. El número es el mismo en
 * cada herramienta que la muestra: con ese número se cobra. En los evals,
 * con una lista sin números, el modelo los inventaba y pedía cobrar otra línea.
 */
function numberedLine(line: QuoteLine, index: number) {
  return {
    line: index + 1,
    treatment: line.treatmentName,
    ...(line.toothNumbers.length > 0 && {
      teeth: teethLabel(line.toothNumbers),
    }),
  };
}

/** Lo que falta pagar de un presupuesto, línea por línea. */
export function owedLines(quote: Quote) {
  return quote.lines.flatMap((line, index) =>
    line.pending > 0
      ? [{ ...numberedLine(line, index), pendingBob: round2(line.pending) }]
      : [],
  );
}

function quoteSummary(quote: Quote, index: number) {
  return {
    quote: index + 1,
    status: QUOTE_STATUS_LABEL[quote.status] ?? quote.status,
    sharedWithPatient: quote.sharedAt !== null,
    totalBob: round2(quote.totalAmount),
    paidBob: round2(quote.totalPaid),
    balanceBob: round2(quote.balance),
    // Solo lo que falta hacer o pagar: lo realizado y pagado no aporta.
    pendingLines: quote.lines.flatMap((line, lineIndex) =>
      line.performedAt === null || line.pending > 0
        ? [
            {
              ...numberedLine(line, lineIndex),
              pendingBob: round2(line.pending),
              status: lineStatus(line),
            },
          ]
        : [],
    ),
  };
}

/** El presupuesto completo, con cada tratamiento numerado como en el panel. */
function quoteDetail(quote: Quote, number: number) {
  return {
    quote: number,
    created: clinicDate(quote.createdAt),
    status: QUOTE_STATUS_LABEL[quote.status] ?? quote.status,
    sharedWithPatient: quote.sharedAt !== null,
    totalBob: round2(quote.totalAmount),
    paidBob: round2(quote.totalPaid),
    balanceBob: round2(quote.balance),
    lines: quote.lines.slice(0, MAX_LINES_PER_QUOTE).map((line, index) => ({
      ...numberedLine(line, index),
      totalBob: round2(line.total),
      paidBob: round2(line.paid),
      pendingBob: round2(line.pending),
      status: lineStatus(line),
    })),
    ...(quote.lines.length > MAX_LINES_PER_QUOTE && {
      linesNotShown: quote.lines.length - MAX_LINES_PER_QUOTE,
    }),
  };
}

function paymentView(payment: Payment, quoteNumber: number) {
  return {
    date: clinicDate(payment.paymentDate),
    amountBob: round2(payment.amount),
    method: paymentMethodLabel(payment.paymentMethod),
    receipt: payment.receiptNumber,
    quote: quoteNumber,
    covered: payment.covered.map((c) => ({
      treatment: c.treatmentName,
      amountBob: round2(c.amount),
    })),
  };
}

/** Los botones a sus pantallas solo en la web: por WhatsApp alargan el mensaje. */
export function withLinks(
  data: object,
  context: ToolContext,
  links: ChatLink[],
): unknown {
  return context.channel === ChatChannel.WEB ? withButtons(data, links) : data;
}

const NOT_AMONG_MINE =
  'Ninguno entre sus pacientes asignados. Puede ser de otro doctor o no tener ninguno: él trabaja con cualquier paciente de la clínica, así que busca otra vez sin onlyMine.';

/** Base de las consultas sobre UN paciente: resuelve el nombre y delega. */
export abstract class PatientQueryTool<TArgs extends PatientArgsDto> {
  protected constructor(protected readonly patientsService: PatientsService) {}

  async execute(
    actor: ChatActor,
    args: TArgs,
    context: ToolContext,
  ): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    const scope = scopeFor(context);
    const resolution = resolvePatient(
      await loadPatients(this.patientsService, doctorId, scope),
      args.patient,
    );
    if (resolution.kind === 'none') return patientNotFound(scope);
    if (resolution.kind === 'many') {
      return ambiguousPatients(resolution.candidates, new Date());
    }
    return this.answer(resolution.patient, args, context);
  }

  protected abstract answer(
    patient: PatientCandidate,
    args: TArgs,
    context: ToolContext,
  ): Promise<unknown>;
}

@Injectable()
export class FindPatientsTool implements ChatTool<FindPatientsArgsDto> {
  readonly name = 'find_patients';
  readonly description =
    'Busca pacientes por nombre o apellido (y, si hace falta, los últimos dígitos del documento): nombre, teléfono, edad y si son suyos. Sin query: sus pacientes asignados y cuántos son.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      query: { type: 'string', maxLength: 80 },
      onlyMine: {
        type: 'boolean',
        description: 'solo sus pacientes asignados',
      },
      limit: { type: 'integer', minimum: 1, maximum: 30 },
    },
    additionalProperties: false,
  };
  readonly argsDto = FindPatientsArgsDto;

  constructor(private readonly patientsService: PatientsService) {}

  async execute(
    actor: ChatActor,
    args: FindPatientsArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    const query = args.query?.trim();
    // Sin búsqueda se listan los suyos: la clínica entera no entra en una respuesta.
    const scope = query && !args.onlyMine ? scopeFor(context) : 'assigned';
    const patients = await loadPatients(this.patientsService, doctorId, scope);
    const shown = query ? searchPatients(patients, query) : patients;
    const now = new Date();
    return {
      scope: scope === 'clinic' ? 'toda la clínica' : 'sus pacientes asignados',
      ...(query ? { matching: shown.length } : { total: patients.length }),
      // Lo buscó solo entre los suyos y no está. En los evals el asistente
      // se quedaba ahí y contestaba que no podía, con el paciente en la clínica.
      ...(query &&
        shown.length === 0 &&
        scope !== scopeFor(context) && { note: NOT_AMONG_MINE }),
      patients: shown.slice(0, args.limit ?? DEFAULT_PATIENTS).map((p) => ({
        ...candidateView(p, now),
        phone: p.phone,
      })),
    };
  }
}

@Injectable()
export class GetPatientSummaryTool
  extends PatientQueryTool<PatientArgsDto>
  implements ChatTool<PatientArgsDto>
{
  readonly name = 'get_patient_summary';
  readonly description =
    'Resumen de UN paciente por nombre: teléfono, edad, próxima cita, última visita, faltas, tratamientos hechos, presupuestos y saldo. Si varios coinciden, devuelve candidatos. Sin historia clínica.';
  readonly parameters = PATIENT_ARGS;
  readonly argsDto = PatientArgsDto;

  constructor(
    patientsService: PatientsService,
    private readonly appointmentsService: AppointmentsService,
    private readonly financesService: FinancesService,
  ) {
    super(patientsService);
  }

  protected async answer(
    patient: PatientCandidate,
    _args: PatientArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const [upcoming, visits, procedures, finance] = await Promise.all([
      this.appointmentsService.getPatientAppointments(
        patient.patientId,
        'upcoming',
        1,
      ),
      this.appointmentsService.getPatientVisits(patient.patientId),
      this.patientsService.findToothProcedures(patient.patientId),
      this.financesService.getPatientDetail(patient.patientId),
    ]);
    const attended = visits.filter((v) => v.status !== 'no_show');
    const noShows = visits.filter((v) => v.status === 'no_show');
    const treatments = procedures.toSorted(
      (a, b) => b.procedureDate.getTime() - a.procedureDate.getTime(),
    );
    const age = ageOf(patient.birthDate, new Date());
    const data = {
      name: patient.name,
      phone: patient.phone,
      ...(age !== null && { age }),
      assignedToThisDoctor: patient.mine,
      nextAppointment: upcoming[0] ? visitView(upcoming[0]) : null,
      lastVisit: attended[0] ? visitView(attended[0]) : null,
      visits: attended.length,
      missedAppointments: noShows.length,
      ...(noShows[0] && { lastMissed: visitView(noShows[0]) }),
      treatmentsDone: {
        total: treatments.length,
        latest: treatments.slice(0, MAX_SUMMARY_TREATMENTS).map((t) => ({
          date: clinicDate(t.procedureDate),
          treatment: t.treatmentName,
          ...(t.toothNumber !== null && { tooth: t.toothNumber }),
        })),
      },
      // CLI-265: pagado uno, lo siguiente va a otro presupuesto: van todos.
      quotes: finance.quotes.map((quote, index) => quoteSummary(quote, index)),
      note: 'missedAppointments = citas a las que "no asistió" (dilo así, no "no-show").',
    };
    return withLinks(data, context, [
      panelLinks.patientFile(context.locale, patient.patientId),
      panelLinks.patientFinances(context.locale, patient.patientId),
    ]);
  }
}

@Injectable()
export class GetPatientTreatmentsTool
  extends PatientQueryTool<PatientArgsDto>
  implements ChatTool<PatientArgsDto>
{
  readonly name = 'get_patient_treatments';
  readonly description =
    'Tratamientos y presupuestos de UN paciente: cada presupuesto con sus tratamientos numerados, piezas, total, pagado, pendiente y si ya se realizó.';
  readonly parameters = PATIENT_ARGS;
  readonly argsDto = PatientArgsDto;

  constructor(
    patientsService: PatientsService,
    private readonly financesService: FinancesService,
  ) {
    super(patientsService);
  }

  protected async answer(
    patient: PatientCandidate,
    _args: PatientArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const { quotes } = await this.financesService.getPatientDetail(
      patient.patientId,
    );
    const data = {
      name: patient.name,
      totalQuotes: quotes.length,
      balanceBob: round2(quotes.reduce((sum, q) => sum + q.balance, 0)),
      // Los más recientes primero, numerados en ese orden.
      quotes: quotes
        .slice(0, MAX_QUOTES)
        .map((quote, index) => quoteDetail(quote, index + 1)),
      ...(quotes.length === 0 && {
        note: 'Todavía no tiene presupuestos ni tratamientos registrados.',
      }),
    };
    return withLinks(data, context, [
      panelLinks.patientQuote(context.locale, patient.patientId),
      panelLinks.registerTreatment(context.locale, patient.patientId),
    ]);
  }
}

@Injectable()
export class GetPatientPaymentsTool
  extends PatientQueryTool<PatientPaymentsArgsDto>
  implements ChatTool<PatientPaymentsArgsDto>
{
  readonly name = 'get_patient_payments';
  readonly description =
    'Historial de pagos de UN paciente, del más reciente al más antiguo: fecha, monto, efectivo o QR, número de recibo y qué tratamientos cubrió.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      patient: PATIENT_PARAMETER,
      limit: { type: 'integer', minimum: 1, maximum: 30 },
    },
    required: ['patient'],
    additionalProperties: false,
  };
  readonly argsDto = PatientPaymentsArgsDto;

  constructor(
    patientsService: PatientsService,
    private readonly financesService: FinancesService,
  ) {
    super(patientsService);
  }

  protected async answer(
    patient: PatientCandidate,
    args: PatientPaymentsArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const { quotes } = await this.financesService.getPatientDetail(
      patient.patientId,
    );
    const payments = quotes
      .flatMap((quote, index) =>
        quote.payments.map((payment) => ({ payment, quote: index + 1 })),
      )
      .toSorted(
        (a, b) =>
          b.payment.paymentDate.getTime() - a.payment.paymentDate.getTime(),
      );
    const data = {
      name: patient.name,
      totalPayments: payments.length,
      totalPaidBob: round2(payments.reduce((s, p) => s + p.payment.amount, 0)),
      balanceBob: round2(quotes.reduce((sum, q) => sum + q.balance, 0)),
      payments: payments
        .slice(0, args.limit ?? DEFAULT_PAYMENTS)
        .map(({ payment, quote }) => paymentView(payment, quote)),
    };
    return withLinks(data, context, [
      panelLinks.patientFinances(context.locale, patient.patientId),
    ]);
  }
}

export const DOCTOR_PATIENT_TOOLS = [
  FindPatientsTool,
  GetPatientSummaryTool,
  GetPatientTreatmentsTool,
  GetPatientPaymentsTool,
];
