import { Injectable } from '@nestjs/common';
import { isAdminDelegate } from '../../domain/ChatActor.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import { ChatChannel } from '../../domain/ChatChannel.js';
import type { ChatLink, ToolOutputWithLinks } from '../../domain/ChatLink.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import { assuranceAtLeast } from '../../domain/ToolContext.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import { ReceiptsService } from '../../../receipts/application/receipts.service.js';
import { ReportsService } from '../../../reports/application/reports.service.js';
import { FinancesService } from '../../../finances/application/finances.service.js';
import { addDays, clinicDate, clinicTime, daysBetween } from './clinic-time.js';
import { withClinicNote } from './delegate-clinic-note.js';
import { DOCTOR_AGENDA_TOOLS } from './doctor-agenda.tools.js';
import {
  DATE_PARAMETER,
  doctorIdOf,
  NOT_A_DOCTOR,
  PATIENT_PARAMETER,
  paymentMethodLabel,
  round2,
} from './doctor-common.js';
import { DOCTOR_CLINICAL_TOOLS } from './doctor-clinical.tools.js';
import { DOCTOR_DIAGNOSIS_TOOLS } from './doctor-diagnosis.tools.js';
import { DOCTOR_MEDICAL_HISTORY_TOOLS } from './doctor-medical-history.tools.js';
import { DOCTOR_CONTACT_TOOLS } from './doctor-patient-contact.tools.js';
import { DOCTOR_PATIENT_TOOLS } from './doctor-patient.tools.js';
import { DOCTOR_PROPOSAL_TOOLS } from './doctor-proposal.tools.js';
import {
  BalanceScopeArgsDto,
  DOCTOR_SCOPES,
  MyMonthArgsDto,
  PANEL_SCREENS,
  PanelLinkArgsDto,
  PaymentsReceivedArgsDto,
} from './dto/doctor-tool-args.dto.js';
import type { PanelScreen } from './dto/doctor-tool-args.dto.js';
import { panelLinks, withButtons } from './panel-links.js';
import {
  ambiguousPatients,
  loadPatients,
  patientNotFound,
  resolvePatient,
  scopeFor,
} from './patient-lookup.js';

/**
 * Tools del odontólogo (CLI-92, ampliadas en CLI-234 y con el asistente que
 * actúa). Este archivo tiene sus números, los cobros y los botones al panel;
 * la agenda, las consultas de un paciente y las propuestas van en sus propios
 * archivos. En todas, el doctor es `actor.userId` y un paciente se busca por
 * nombre: ningún DTO acepta doctorId ni patientId.
 */
const MAX_DEBTORS = 20;
const TOP_TREATMENTS = 5;
const MAX_PAYMENTS_DAYS = 92;

function monthRange(month: string | undefined): {
  month: string;
  from: string;
  to: string;
} {
  const resolved = month ?? clinicDate(new Date()).slice(0, 7);
  const from = `${resolved}-01`;
  const to = addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1);
  return { month: resolved, from, to };
}

@Injectable()
export class GetMyPatientsWithBalanceTool implements ChatTool<BalanceScopeArgsDto> {
  readonly name = 'get_my_patients_with_balance';
  readonly description =
    'Pacientes con saldo pendiente (quién debe), de mayor a menor. Por defecto los suyos; scope "all": los de toda la clínica.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      scope: {
        type: 'string',
        enum: [...DOCTOR_SCOPES],
        description: 'por defecto mine',
      },
    },
    additionalProperties: false,
  };
  readonly argsDto = BalanceScopeArgsDto;

  constructor(
    private readonly patientsService: PatientsService,
    private readonly financesService: FinancesService,
  ) {}

  async execute(
    actor: ChatActor,
    args: BalanceScopeArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    // Las deudas de pacientes ajenos piden la misma certeza que el panel.
    const everyone =
      args.scope === 'all' && assuranceAtLeast(context.assurance, 'linked');
    const [patients, balances] = await Promise.all([
      everyone
        ? Promise.resolve([])
        : loadPatients(this.patientsService, doctorId, 'assigned'),
      this.financesService.listPatients(),
    ]);
    const mine = new Set(patients.map((p) => p.patientId));
    const debtors = balances
      .filter((b) => b.balance > 0 && (everyone || mine.has(b.patientId)))
      .toSorted((a, b) => b.balance - a.balance);
    const balancesData = {
      scope: everyone ? 'toda la clínica' : 'sus pacientes asignados',
      total: debtors.length,
      totalBalanceBob: round2(debtors.reduce((sum, b) => sum + b.balance, 0)),
      patients: debtors.slice(0, MAX_DEBTORS).map((b) => ({
        name: b.patientName,
        balanceBob: round2(b.balance),
        ...(b.lastTreatmentAt && {
          lastTreatment: clinicDate(b.lastTreatmentAt),
        }),
      })),
    };
    return withClinicNote(balancesData, actor, context);
  }
}

@Injectable()
export class GetPaymentsReceivedTool implements ChatTool<PaymentsReceivedArgsDto> {
  readonly name = 'get_payments_received';
  readonly description =
    'Cobros registrados en la clínica entre dos días (sin fechas, los de hoy): total, y cada pago con paciente, monto, efectivo o QR y número de recibo.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      from: DATE_PARAMETER,
      to: { type: 'string', description: 'YYYY-MM-DD inclusive' },
    },
    additionalProperties: false,
  };
  readonly argsDto = PaymentsReceivedArgsDto;

  constructor(private readonly receiptsService: ReceiptsService) {}

  async execute(
    actor: ChatActor,
    args: PaymentsReceivedArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    if (!doctorIdOf(actor)) return NOT_A_DOCTOR;
    const today = clinicDate(new Date());
    const from = args.from ?? args.to ?? today;
    const to = args.to ?? args.from ?? today;
    const days = daysBetween(from, to);
    if (days < 0 || days >= MAX_PAYMENTS_DAYS) {
      return {
        error: 'invalid_range',
        note: 'Rango de 1 a 92 días, con from <= to.',
      };
    }
    const receipts = await this.receiptsService.list({ from, to });
    const data = {
      from,
      to,
      totalPayments: receipts.total,
      totalBob: round2(receipts.totalAmount),
      // Los más recientes; si hay más, el resto se ve en la pantalla de recibos.
      payments: receipts.items.map((receipt) => ({
        date: clinicDate(receipt.issuedAt),
        time: clinicTime(receipt.issuedAt),
        patient: receipt.patientName,
        amountBob: round2(receipt.amount),
        method: paymentMethodLabel(receipt.paymentMethod),
        receipt: receipt.number,
      })),
      ...(receipts.total > receipts.items.length && {
        notShown: receipts.total - receipts.items.length,
      }),
    };
    return context.channel === ChatChannel.WEB
      ? withButtons(data, [panelLinks.receipts(context.locale, from, to)])
      : data;
  }
}

const OWN_MONTH_SCOPE =
  'Solo este doctor (sus citas y sus pacientes asignados). NO son números de toda la clínica';

/**
 * De quién son los números del mes. Un doctor con permiso de administrador
 * también ve los de la clínica, con otras herramientas: decirle que «solo los
 * ve el administrador» sería falso.
 */
function ownMonthScope(actor: ChatActor): string {
  return isAdminDelegate(actor)
    ? `${OWN_MONTH_SCOPE}: esos salen de las herramientas de la clínica.`
    : `${OWN_MONTH_SCOPE}: esos solo los ve el administrador.`;
}

@Injectable()
export class GetMyMonthlyStatsTool implements ChatTool<MyMonthArgsDto> {
  readonly name = 'get_my_monthly_stats';
  readonly description =
    'Números del mes SOLO de este odontólogo, no de la clínica: citas por estado, pacientes nuevos, ocupación, cobrado y pendiente (Bs.). Por defecto, el mes actual.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      month: { type: 'string', description: 'YYYY-MM' },
    },
    additionalProperties: false,
  };
  readonly argsDto = MyMonthArgsDto;

  constructor(private readonly reportsService: ReportsService) {}

  async execute(
    actor: ChatActor,
    args: MyMonthArgsDto,
    context?: ToolContext,
  ): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    const { month, from, to } = monthRange(args.month);
    const query = { from, to, doctorId };
    const [operational, financial] = await Promise.all([
      this.reportsService.getOperationalReport(query),
      this.reportsService.getFinancialReport(query),
    ]);
    const ops = operational.doctors[0];
    const money = financial.doctors.find((d) => d.doctorId === doctorId);
    const byStatus = ops?.appointmentsByStatus ?? {};
    const stats = {
      scope: ownMonthScope(actor),
      month,
      appointments: {
        upcomingConfirmed: byStatus['confirmed'] ?? 0,
        attended: byStatus['attended'] ?? 0,
        cancelled: byStatus['cancelled'] ?? 0,
        noShow: byStatus['no_show'] ?? 0,
      },
      newPatients: ops?.newPatients ?? 0,
      occupancyPercent: Math.round((ops?.occupancyRate ?? 0) * 100),
      collectedBob: money?.collected ?? 0,
      pendingBob: money?.pending ?? 0,
      notes: [
        'Cada cita cuenta en un solo estado: upcomingConfirmed son las que todavía no llegaron; attended, las confirmadas cuya hora ya pasó; noShow, las que el doctor marcó como "no asistió" (dilo así, no "no-show"). Para saber quiénes faltaron: get_my_agenda con status no_show.',
        '"Cobrado" es del mes; "pendiente" es el saldo actual de sus pacientes asignados, no solo del mes.',
      ],
    };
    return withClinicNote(stats, actor, context);
  }
}

@Injectable()
export class GetMyTopTreatmentsTool implements ChatTool<MyMonthArgsDto> {
  readonly name = 'get_my_top_treatments';
  readonly description =
    'Tratamientos que más realizó en un mes (por defecto el actual).';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      month: { type: 'string', description: 'YYYY-MM' },
    },
    additionalProperties: false,
  };
  readonly argsDto = MyMonthArgsDto;

  constructor(private readonly reportsService: ReportsService) {}

  async execute(
    actor: ChatActor,
    args: MyMonthArgsDto,
    context?: ToolContext,
  ): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    const { month, from, to } = monthRange(args.month);
    // doctorId filtra por tooth_procedures.performed_by.
    const report = await this.reportsService.getTopTreatments({
      from,
      to,
      doctorId,
      limit: TOP_TREATMENTS,
    });
    const top = {
      month,
      treatments: report.treatments.map((t) => ({
        treatment: t.name,
        count: t.count,
      })),
    };
    return withClinicNote(top, actor, context);
  }
}

/** Pantallas que necesitan saber de qué paciente se habla. */
const PATIENT_SCREENS: Partial<
  Record<PanelScreen, (locale: ToolContext['locale'], id: string) => ChatLink>
> = {
  patient_file: panelLinks.patientFile,
  patient_treatment: panelLinks.registerTreatment,
  patient_quote: panelLinks.patientQuote,
  patient_diagnosis: panelLinks.diagnosis,
  patient_invite: panelLinks.invite,
  patient_payments: panelLinks.patientFinances,
};

function generalLink(
  screen: PanelScreen,
  context: ToolContext,
  date: string | undefined,
): ChatLink {
  switch (screen) {
    case 'agenda':
      return panelLinks.agenda(context.locale, date);
    case 'new_patient':
      return panelLinks.newPatient(context.locale);
    case 'finances':
      return panelLinks.finances(context.locale);
    case 'receipts':
      return panelLinks.receipts(context.locale, date, date);
    case 'profile':
      return panelLinks.profile(context.locale);
    default:
      return panelLinks.patients(context.locale);
  }
}

@Injectable()
export class GetPanelLinkTool implements ChatTool<PanelLinkArgsDto> {
  readonly name = 'get_panel_link';
  readonly description =
    'Botón a una pantalla del panel: los pagos de un paciente, donde se cobra en efectivo (patient_payments), registrar un tratamiento (patient_treatment), su presupuesto (patient_quote), diagnóstico y odontograma (patient_diagnosis), ficha e historia clínica (patient_file), enviar su registro (patient_invite), paciente nuevo (new_patient), agenda, finanzas, recibos y perfil. Las pantallas patient_* piden el nombre del paciente.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      screen: { type: 'string', enum: [...PANEL_SCREENS] },
      patient: PATIENT_PARAMETER,
      date: {
        type: 'string',
        description: 'YYYY-MM-DD, para agenda y recibos',
      },
    },
    required: ['screen'],
    additionalProperties: false,
  };
  readonly argsDto = PanelLinkArgsDto;

  constructor(private readonly patientsService: PatientsService) {}

  async execute(
    actor: ChatActor,
    args: PanelLinkArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    const forPatient = PATIENT_SCREENS[args.screen];
    if (!forPatient) {
      return this.output(generalLink(args.screen, context, args.date));
    }
    if (!args.patient) {
      return {
        error: 'patient_required',
        note: 'Esa pantalla es de un paciente: pregunta de cuál y llama otra vez con su nombre.',
      };
    }
    const scope = scopeFor(context);
    const resolution = resolvePatient(
      await loadPatients(this.patientsService, doctorId, scope),
      args.patient,
    );
    if (resolution.kind === 'none') return patientNotFound(scope);
    if (resolution.kind === 'many') {
      return ambiguousPatients(resolution.candidates, new Date());
    }
    return this.output(
      forPatient(context.locale, resolution.patient.patientId),
      resolution.patient.name,
    );
  }

  /** El botón va debajo de la respuesta: el modelo solo sabe cómo se llama. */
  private output(link: ChatLink, patient?: string): ToolOutputWithLinks {
    return withButtons({ ...(patient && { patient }) }, [link]);
  }
}

export const DOCTOR_TOOLS = [
  ...DOCTOR_AGENDA_TOOLS,
  ...DOCTOR_PATIENT_TOOLS,
  GetMyPatientsWithBalanceTool,
  GetPaymentsReceivedTool,
  GetMyMonthlyStatsTool,
  GetMyTopTreatmentsTool,
  GetPanelLinkTool,
  ...DOCTOR_PROPOSAL_TOOLS,
  // Con CHAT_CLINICAL_ENABLED: la historia clínica y los datos del paciente.
  ...DOCTOR_CLINICAL_TOOLS,
  ...DOCTOR_CONTACT_TOOLS,
  ...DOCTOR_MEDICAL_HISTORY_TOOLS,
  ...DOCTOR_DIAGNOSIS_TOOLS,
];
