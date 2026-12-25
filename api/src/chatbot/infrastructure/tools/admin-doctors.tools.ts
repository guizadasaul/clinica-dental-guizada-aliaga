import { Injectable, NotFoundException } from '@nestjs/common';
import { AdminDoctorsService } from '../../../admin/application/admin-doctors.service.js';
import type {
  AdminDoctorSummary,
  DoctorScheduleBlock,
} from '../../../admin/domain/AdminDoctor.js';
import type { WhatsappAssistantStatus } from '../../application/channel-linking.service.js';
import { AssistantAdminAccessService } from '../../application/assistant-admin-access.service.js';
import { WhatsappAccessService } from '../../application/whatsapp-access.service.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import {
  NOT_ADMIN,
  OPTIONAL_DOCTOR_ID,
  seesClinic,
  withPanelButtons,
} from './admin-common.js';
import { ClinicDoctorsArgsDto } from './dto/admin-tool-args.dto.js';
import { adminPanelLinks } from './panel-links.js';

/**
 * Los doctores de la clínica como los ve el administrador en «Doctores»:
 * también los dados de baja y los que todavía no aceptaron su invitación,
 * que list_doctors (la lista pública de reserva) no trae. Sin el correo, que
 * es con lo que cada uno entra a su cuenta.
 */
const WEEKDAYS = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];

const DOCTOR_NOT_FOUND = {
  error: 'doctor_not_found',
  note: 'No hay un doctor con ese doctorId: pide la lista sin doctorId.',
};

const NOTE =
  'doctorId es interno: úsalo para pedir su horario o un reporte, nunca lo muestres. bookableOnWeb: si los pacientes pueden reservar con él en la web. patients: pacientes asignados. whatsappAssistant: su acceso a este asistente por WhatsApp. adminPermission: si el administrador le dio permiso para preguntarle a este asistente por la clínica entera.';

function nameOf(doctor: AdminDoctorSummary): string {
  const real = [doctor.firstName, doctor.lastNamePaternal]
    .filter(Boolean)
    .join(' ');
  return doctor.displayName ?? (real || 'Doctor sin nombre');
}

function statusOf(doctor: AdminDoctorSummary): string {
  if (!doctor.isActive) return 'dado de baja';
  return doctor.registrationStatus === 'pending'
    ? 'invitación sin aceptar: todavía no creó su cuenta'
    : 'activo';
}

function whatsappOf(status: WhatsappAssistantStatus): string {
  if (!status.enabled) return 'desactivado por el administrador';
  return status.link ? 'vinculado' : 'sin vincular';
}

function scheduleOf(blocks: DoctorScheduleBlock[]) {
  return blocks.map((block) => ({
    day: WEEKDAYS[block.weekday] ?? String(block.weekday),
    from: block.start,
    to: block.end,
  }));
}

@Injectable()
export class GetClinicDoctorsTool implements ChatTool<ClinicDoctorsArgsDto> {
  readonly name = 'get_clinic_doctors';
  readonly description =
    'Doctores de la clínica: estado (activo, de baja, invitación sin aceptar), si se reserva con él en la web, especialidad, pacientes, teléfono y su WhatsApp del asistente. Con doctorId, su horario.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: { doctorId: OPTIONAL_DOCTOR_ID },
    additionalProperties: false,
  };
  readonly argsDto = ClinicDoctorsArgsDto;

  constructor(
    private readonly doctorsService: AdminDoctorsService,
    private readonly whatsappAccess: WhatsappAccessService,
    private readonly adminAccess: AssistantAdminAccessService,
  ) {}

  async execute(
    actor: ChatActor,
    args: ClinicDoctorsArgsDto,
    context?: ToolContext,
  ): Promise<unknown> {
    if (!seesClinic(actor)) return NOT_ADMIN;
    return args.doctorId
      ? this.one(actor, args.doctorId, context)
      : this.all(actor, context);
  }

  private async all(
    actor: ChatActor,
    context: ToolContext | undefined,
  ): Promise<unknown> {
    const [doctors, patients] = await Promise.all([
      this.doctorsService.findAll(),
      this.doctorsService.countAssignedPatients(),
    ]);
    const rows = await Promise.all(
      doctors.map((doctor) => this.row(doctor, patients)),
    );
    return withPanelButtons(
      { total: rows.length, doctors: rows, note: NOTE },
      actor,
      context,
      (locale) => [adminPanelLinks.doctors(locale)],
    );
  }

  private async one(
    actor: ChatActor,
    doctorId: string,
    context: ToolContext | undefined,
  ): Promise<unknown> {
    try {
      const [doctor, patients] = await Promise.all([
        this.doctorsService.findById(doctorId),
        this.doctorsService.countAssignedPatients(),
      ]);
      return withPanelButtons(
        {
          doctor: {
            ...(await this.row(doctor, patients)),
            schedule: scheduleOf(doctor.scheduleBlocks),
          },
          note: NOTE,
        },
        actor,
        context,
        (locale) => [adminPanelLinks.doctorFile(locale, doctorId)],
      );
    } catch (error) {
      if (error instanceof NotFoundException) return DOCTOR_NOT_FOUND;
      throw error;
    }
  }

  private async row(
    doctor: AdminDoctorSummary,
    patients: Record<string, number>,
  ) {
    return {
      doctorId: doctor.id,
      name: nameOf(doctor),
      specialty: doctor.specialty,
      status: statusOf(doctor),
      bookableOnWeb: doctor.isBookable,
      patients: patients[doctor.id] ?? 0,
      phone: doctor.phone,
      whatsappAssistant: await this.whatsapp(doctor),
      adminPermission: await this.adminPermission(doctor),
    };
  }

  private async adminPermission(doctor: AdminDoctorSummary): Promise<boolean> {
    // Al darlo de baja lo pierde.
    if (!doctor.isActive) return false;
    try {
      return (await this.adminAccess.statusOfDoctor(doctor.id)).enabled;
    } catch (error) {
      if (error instanceof NotFoundException) return false;
      throw error;
    }
  }

  private async whatsapp(doctor: AdminDoctorSummary): Promise<string> {
    // Al darlo de baja se le quitan sus números: el asistente ya no lo atiende.
    if (!doctor.isActive) return 'sin acceso: está dado de baja';
    try {
      return whatsappOf(await this.whatsappAccess.statusOfDoctor(doctor.id));
    } catch (error) {
      if (error instanceof NotFoundException) return 'sin vincular';
      throw error;
    }
  }
}

export const ADMIN_DOCTOR_TOOLS = [GetClinicDoctorsTool];
