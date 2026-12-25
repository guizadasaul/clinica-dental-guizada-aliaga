import { Injectable } from '@nestjs/common';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { AppointmentsService } from '../../../appointments/application/appointments.service.js';
import type { AppointmentWithPatient } from '../../../appointments/domain/AppointmentWithPatient.js';
import { ReportsService } from '../../../reports/application/reports.service.js';
import { ADMIN_COLLECTION_TOOLS } from './admin-collections.tools.js';
import {
  INVALID_RANGE,
  isAdmin,
  seesClinic,
  NOT_ADMIN,
  OPTIONAL_DOCTOR_ID,
  REPORT_PARAMETERS,
  round2,
  validRange,
  withPanelButtons,
} from './admin-common.js';
import { ADMIN_DOCTOR_TOOLS } from './admin-doctors.tools.js';
import { ADMIN_INSIGHT_TOOLS } from './admin-insights.tools.js';
import { ADMIN_PANEL_TOOLS } from './admin-panel.tools.js';
import {
  addDays,
  clinicDate,
  clinicDayStart,
  clinicTime,
  weekdayOf,
} from './clinic-time.js';
import {
  ClinicAgendaArgsDto,
  ClinicReportArgsDto,
  TopTreatmentsArgsDto,
} from './dto/admin-tool-args.dto.js';
import { adminPanelLinks } from './panel-links.js';

/**
 * Tools del administrador (CLI-93): información de toda la clínica. Reutilizan
 * los reportes de CLI-65 y la agenda común (CLI-110). El admin puede filtrar
 * por cualquier doctor (mismo criterio que la UI, CLI-64/65). Además de la
 * matriz de permisos, cada tool verifica el rol (defensa en profundidad). Las
 * de doctores, cobros, comentarios y uso del asistente están en sus archivos.
 */

const MAX_AGENDA_ITEMS = 60;
const DEFAULT_TOP_TREATMENTS = 5;

/** En la web, los reportes llevan el botón a la pantalla con sus gráficos. */
const reportsButton = (
  locale: Parameters<typeof adminPanelLinks.reports>[0],
) => [adminPanelLinks.reports(locale)];

// Etiquetas en castellano: con las claves crudas el modelo confundía los
// estados (CLI-145). Son los 4 estados de Reportes (CLI-224).
const STATUS_LABEL: Record<string, string> = {
  confirmed: 'confirmadas (todavía no llegó la hora)',
  attended: 'atendidas (confirmadas cuya hora ya pasó)',
  cancelled: 'canceladas por el doctor (no suman al total)',
  no_show: 'no asistió (el paciente no vino)',
};

function labelStatuses(byStatus: Record<string, number>) {
  return Object.fromEntries(
    Object.entries(byStatus).map(([status, count]) => [
      STATUS_LABEL[status] ?? status,
      count,
    ]),
  );
}

function patientName(appointment: AppointmentWithPatient): string {
  const first = appointment.patientFirstName ?? appointment.guestFirstName;
  const last =
    appointment.patientLastNamePaternal ?? appointment.guestLastNamePaternal;
  return [first, last].filter(Boolean).join(' ') || 'Paciente sin nombre';
}

@Injectable()
export class GetClinicOperationalReportTool implements ChatTool<ClinicReportArgsDto> {
  readonly name = 'get_clinic_operational_report';
  readonly description =
    'Reporte operativo de la clínica (o de un doctor) entre from y to: citas por estado, pacientes nuevos y ocupación por doctor, con totales.';
  readonly parameters = REPORT_PARAMETERS;
  readonly argsDto = ClinicReportArgsDto;

  constructor(private readonly reportsService: ReportsService) {}

  async execute(
    actor: ChatActor,
    args: ClinicReportArgsDto,
    context?: ToolContext,
  ): Promise<unknown> {
    if (!seesClinic(actor)) return NOT_ADMIN;
    if (!validRange(args.from, args.to)) return INVALID_RANGE;
    const report = await this.reportsService.getOperationalReport(args);
    const doctors = report.doctors.map((d) => ({
      doctor: d.doctorName,
      appointmentsByStatus: labelStatuses(d.appointmentsByStatus),
      totalAppointments: d.totalAppointments,
      confirmedAppointments: d.confirmedAppointments,
      newPatients: d.newPatients,
      occupancyPercent: Math.round(d.occupancyRate * 100),
    }));
    return withPanelButtons(
      {
        from: report.from,
        to: report.to,
        totals: {
          totalAppointments: doctors.reduce(
            (s, d) => s + d.totalAppointments,
            0,
          ),
          confirmedAppointments: doctors.reduce(
            (s, d) => s + d.confirmedAppointments,
            0,
          ),
          newPatients: doctors.reduce((s, d) => s + d.newPatients, 0),
        },
        doctors,
        notes: [
          'Las vencidas son reservas que no se pagaron a tiempo, no cancelaciones.',
          // CLI-149/154: las cancelaciones las registra el doctor desde su agenda.
          'Las canceladas por el doctor se informan aparte y no suman al total de citas. El sistema no registra asistencia.',
        ],
      },
      actor,
      context,
      reportsButton,
    );
  }
}

@Injectable()
export class GetClinicFinancialReportTool implements ChatTool<ClinicReportArgsDto> {
  readonly name = 'get_clinic_financial_report';
  readonly description =
    'Finanzas de la clínica (o de un doctor) en Bs., por doctor y total: cobrado entre from y to, y saldo pendiente actual. Para "cuánto nos deben" manda igual from y to (el mes en curso): el pendiente no cambia con el rango.';
  readonly parameters = REPORT_PARAMETERS;
  readonly argsDto = ClinicReportArgsDto;

  constructor(private readonly reportsService: ReportsService) {}

  async execute(
    actor: ChatActor,
    args: ClinicReportArgsDto,
    context?: ToolContext,
  ): Promise<unknown> {
    if (!seesClinic(actor)) return NOT_ADMIN;
    if (!validRange(args.from, args.to)) return INVALID_RANGE;
    const report = await this.reportsService.getFinancialReport(args);
    const doctors = report.doctors.map((d) => ({
      doctor: d.doctorName ?? 'Sin doctor asignado',
      collectedBob: round2(d.collected),
      pendingBob: round2(d.pending),
    }));
    return withPanelButtons(
      {
        from: report.from,
        to: report.to,
        totals: {
          collectedBob: round2(doctors.reduce((s, d) => s + d.collectedBob, 0)),
          pendingBob: round2(doctors.reduce((s, d) => s + d.pendingBob, 0)),
        },
        doctors,
        notes: [
          'Cobrado = pagos registrados en el rango. Pendiente = saldo actual de presupuestos sin pagar (no depende del rango).',
          'Cada monto se atribuye al doctor asignado al paciente, no a quien hizo el tratamiento.',
        ],
      },
      actor,
      context,
      reportsButton,
    );
  }
}

@Injectable()
export class GetClinicAgendaTool implements ChatTool<ClinicAgendaArgsDto> {
  readonly name = 'get_clinic_agenda';
  readonly description =
    'Citas confirmadas de un día (por defecto hoy) de la clínica o de un doctor, con hora, doctor y paciente: para "¿qué citas hay el jueves?" o "¿con quién?". Un día por llamada.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      date: {
        type: 'string',
        description: 'YYYY-MM-DD, por defecto hoy',
      },
      doctorId: OPTIONAL_DOCTOR_ID,
    },
    additionalProperties: false,
  };
  readonly argsDto = ClinicAgendaArgsDto;

  constructor(private readonly appointmentsService: AppointmentsService) {}

  async execute(
    actor: ChatActor,
    args: ClinicAgendaArgsDto,
    context?: ToolContext,
  ): Promise<unknown> {
    if (!isAdmin(actor)) return NOT_ADMIN;
    const date = args.date ?? clinicDate(new Date());
    // Sin doctorId = agenda común de todos los doctores (CLI-110).
    const appointments = await this.appointmentsService.getAgenda({
      ...(args.doctorId && { doctorId: args.doctorId }),
      status: 'confirmed',
      from: clinicDayStart(date),
      to: clinicDayStart(addDays(date, 1)),
    });
    return withPanelButtons(
      {
        date,
        weekday: weekdayOf(date),
        total: appointments.length,
        appointments: appointments.slice(0, MAX_AGENDA_ITEMS).map((a) => ({
          time: clinicTime(a.appointmentDatetime),
          doctor: a.doctorName,
          patient: patientName(a),
        })),
      },
      actor,
      context,
      (locale) => [adminPanelLinks.agenda(locale, date, args.doctorId)],
    );
  }
}

@Injectable()
export class GetTopTreatmentsTool implements ChatTool<TopTreatmentsArgsDto> {
  readonly name = 'get_top_treatments';
  readonly description =
    'Tratamientos más realizados (en la clínica o por un doctor) entre from y to, con las piezas tratadas.';
  readonly parameters: JsonSchema = {
    ...REPORT_PARAMETERS,
    properties: {
      ...(REPORT_PARAMETERS['properties'] as object),
      limit: { type: 'integer', minimum: 1, maximum: 10 },
    },
  };
  readonly argsDto = TopTreatmentsArgsDto;

  constructor(private readonly reportsService: ReportsService) {}

  async execute(
    actor: ChatActor,
    args: TopTreatmentsArgsDto,
    context?: ToolContext,
  ): Promise<unknown> {
    if (!seesClinic(actor)) return NOT_ADMIN;
    if (!validRange(args.from, args.to)) return INVALID_RANGE;
    const report = await this.reportsService.getTopTreatments({
      from: args.from,
      to: args.to,
      limit: args.limit ?? DEFAULT_TOP_TREATMENTS,
      ...(args.doctorId && { doctorId: args.doctorId }),
    });
    return withPanelButtons(
      {
        from: report.from,
        to: report.to,
        treatments: report.treatments.map((t) => ({
          treatment: t.name,
          count: t.count,
        })),
        note: 'count = piezas tratadas: una aplicación en varias piezas cuenta una vez por pieza.',
      },
      actor,
      context,
      reportsButton,
    );
  }
}

export const ADMIN_TOOLS = [
  GetClinicOperationalReportTool,
  GetClinicFinancialReportTool,
  GetClinicAgendaTool,
  GetTopTreatmentsTool,
  ...ADMIN_DOCTOR_TOOLS,
  ...ADMIN_COLLECTION_TOOLS,
  ...ADMIN_INSIGHT_TOOLS,
  ...ADMIN_PANEL_TOOLS,
];
