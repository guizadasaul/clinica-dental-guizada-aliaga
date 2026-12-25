import { Inject, Injectable } from '@nestjs/common';
import { AppointmentsService } from '../../../appointments/application/appointments.service.js';
import type { PatientAppointment } from '../../../appointments/domain/PatientAppointment.js';
import { UserRepository } from '../../../auth/domain/UserRepository.js';
import type { UserRepository as IUserRepository } from '../../../auth/domain/UserRepository.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import type { PatientWithUser } from '../../../patients/domain/PatientWithUser.js';
import { buildWhatsappUrl, toE164 } from '../../../shared/phone.util.js';
import { longDate, shortDateTime } from '../../application/action-texts.js';
import {
  CONTACT_INTENTS,
  MESSAGE_TO_DOCTOR,
  PATIENT_CONTACT,
} from '../../application/patient-texts.js';
import type { ExistingIntent } from '../../application/patient-texts.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import { ToolOutputWithLinks } from '../../domain/ChatLink.js';
import type { ChatLink } from '../../domain/ChatLink.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { clinicDate, clinicDayStart, clinicTime } from './clinic-time.js';
import { ContactMyDoctorArgsDto } from './dto/patient-tool-args.dto.js';
import { patientIdOf } from './patient-common.js';

/**
 * El paciente no cambia, cancela ni agenda desde el asistente: eso lo hace
 * con su doctor. Esta herramienta le deja el botón para escribirle por
 * WhatsApp, con el mensaje ya escrito.
 *
 * - El doctor sale de sus citas o de su ficha, en el servidor: el modelo no
 *   elige a quién se le escribe ni ve su número.
 * - La respuesta es un texto fijo y con ella termina el turno: el modelo no
 *   llega a escribir nada, así que no puede decir que cambió la cita ni dar
 *   otro teléfono.
 * - No guarda nada.
 */
const MAX_UPCOMING = 10;
const MAX_BUTTONS = 3;

/** A quién se le escribe. `whatsapp` null: no tiene un número que sirva. */
interface DoctorTarget {
  name: string | null;
  whatsapp: string | null;
}

/** Lo que queda en el historial: la respuesta ya la dio el sistema. */
const ANSWERED = { answered: true };

const FIRST_APPOINTMENT =
  'Para una primera cita muéstrale los doctores y sus horarios libres y, cuando elija, llama a get_booking_link.';
const NO_PROFILE = {
  error: 'no_patient_profile',
  note: `Todavía no tiene ficha de paciente en la clínica. ${FIRST_APPOINTMENT}`,
};
const NO_DOCTOR = {
  noDoctor: true,
  note: `Todavía no lo atendió ningún doctor de la clínica. ${FIRST_APPOINTMENT}`,
};

function fixedReply(text: string, links: ChatLink[] = []): ToolOutputWithLinks {
  return new ToolOutputWithLinks(ANSWERED, links, [], text);
}

/** El nombre de su ficha, que es como lo conoce el doctor. */
function patientName(record: PatientWithUser): string | null {
  const fromFile = [record.patient?.firstName, record.patient?.lastNamePaternal]
    .filter(Boolean)
    .join(' ')
    .trim();
  return fromFile || record.displayName?.trim() || null;
}

function doctorOf(appointment: PatientAppointment): DoctorTarget {
  return {
    name: appointment.doctorName,
    whatsapp: appointment.doctorWhatsapp,
  };
}

function whenLabel(instant: Date, locale: ChatLocale): string {
  return PATIENT_CONTACT.when(
    longDate(instant, locale),
    clinicTime(instant),
    locale,
  );
}

/** El día pedido, en palabras; null si no viene, no existe o ya pasó. */
function requestedDay(date: string | undefined, now: Date): string | null {
  if (!date || date < clinicDate(now)) return null;
  const start = clinicDayStart(date);
  // «2026-02-31» no es un día: el motor lo corre a marzo en vez de rechazarlo.
  const exists = !Number.isNaN(start.getTime()) && clinicDate(start) === date;
  return exists ? longDate(start, 'es', now) : null;
}

@Injectable()
export class ContactMyDoctorTool implements ChatTool<ContactMyDoctorArgsDto> {
  readonly name = 'contact_my_doctor';
  readonly description =
    'Llámala apenas pida cambiar o cancelar una cita, o una nueva, sin preguntarle antes el día ni la hora: deja el botón para escribirle a su doctor por WhatsApp y termina el turno. Solo si ya los dijo: date, el día de esa cita o el que quiere; time, la hora que quiere (solo request).';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      intent: { type: 'string', enum: [...CONTACT_INTENTS] },
      date: { type: 'string', description: 'YYYY-MM-DD' },
      time: { type: 'string', description: 'HH:mm' },
    },
    required: ['intent'],
    additionalProperties: false,
  };
  readonly argsDto = ContactMyDoctorArgsDto;

  constructor(
    private readonly appointmentsService: AppointmentsService,
    private readonly patientsService: PatientsService,
    @Inject(UserRepository) private readonly userRepo: IUserRepository,
  ) {}

  async execute(
    actor: ChatActor,
    args: ContactMyDoctorArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const patientId = patientIdOf(actor);
    if (!patientId) return NO_PROFILE;
    const now = new Date();
    const [record, upcoming] = await Promise.all([
      this.patientsService.findOneWithUser(patientId),
      this.appointmentsService.getPatientAppointments(
        patientId,
        'upcoming',
        MAX_UPCOMING,
        now,
      ),
    ]);
    const name = patientName(record);
    const usualDoctor = () =>
      this.usualDoctor(
        patientId,
        record.patient?.assignedDoctorId ?? null,
        upcoming,
        now,
      );

    if (args.intent === 'request') {
      const day = requestedDay(args.date, now);
      return this.request(
        await usualDoctor(),
        MESSAGE_TO_DOCTOR.request(name, day, day ? (args.time ?? null) : null),
        context.locale,
      );
    }
    if (upcoming.length === 0) {
      return this.nothingToChange(await usualDoctor(), name, context.locale);
    }
    const sameDay = upcoming.filter(
      (appointment) =>
        clinicDate(appointment.appointmentDatetime) === args.date,
    );
    return this.existing(
      args.intent,
      sameDay.length > 0 ? sameDay : upcoming,
      name,
      context.locale,
    );
  }

  /** Cambiar o cancelar: un botón por cita, hasta tres. */
  private existing(
    intent: ExistingIntent,
    appointments: PatientAppointment[],
    name: string | null,
    locale: ChatLocale,
  ): ToolOutputWithLinks {
    const shown = appointments.slice(0, MAX_BUTTONS);
    const single = shown.length === 1;
    const links = shown.flatMap((appointment): ChatLink[] => {
      if (!appointment.doctorWhatsapp) return [];
      const at = appointment.appointmentDatetime;
      const doctor = PATIENT_CONTACT.doctor(appointment.doctorName, locale);
      return [
        {
          label: single
            ? PATIENT_CONTACT.writeTo(doctor, locale)
            : `${shortDateTime(at, locale)} · ${doctor}`,
          url: buildWhatsappUrl(
            appointment.doctorWhatsapp,
            MESSAGE_TO_DOCTOR.existing(
              intent,
              name,
              longDate(at, 'es'),
              clinicTime(at),
            ),
          ),
        },
      ];
    });
    const [first] = shown;
    const when = single ? whenLabel(first.appointmentDatetime, locale) : null;
    if (links.length === 0) {
      return fixedReply(
        PATIENT_CONTACT.appointmentByContacts(intent, when, locale),
      );
    }
    if (when) {
      return fixedReply(
        PATIENT_CONTACT.oneAppointment(
          intent,
          when,
          PATIENT_CONTACT.doctor(first.doctorName, locale),
          locale,
        ),
        links,
      );
    }
    const text = PATIENT_CONTACT.severalAppointments(
      intent,
      appointments.length,
      shown.length,
      locale,
    );
    return fixedReply(
      links.length < shown.length
        ? `${text} ${PATIENT_CONTACT.otherDoctor(locale)}`
        : text,
      links,
    );
  }

  /** Pidió cambiar o cancelar y no tiene citas: de paso, cómo pedir una. */
  private nothingToChange(
    doctor: DoctorTarget | null,
    name: string | null,
    locale: ChatLocale,
  ): ToolOutputWithLinks {
    const none = PATIENT_CONTACT.noAppointments(locale);
    if (!doctor?.whatsapp) return fixedReply(none);
    const label = PATIENT_CONTACT.doctor(doctor.name, locale);
    return fixedReply(`${none} ${PATIENT_CONTACT.askForOne(label, locale)}`, [
      {
        label: PATIENT_CONTACT.writeTo(label, locale),
        url: buildWhatsappUrl(
          doctor.whatsapp,
          MESSAGE_TO_DOCTOR.request(name, null, null),
        ),
      },
    ]);
  }

  private request(
    doctor: DoctorTarget | null,
    message: string,
    locale: ChatLocale,
  ): unknown {
    if (!doctor) return NO_DOCTOR;
    if (!doctor.whatsapp) {
      return fixedReply(PATIENT_CONTACT.requestByContacts(locale));
    }
    const label = PATIENT_CONTACT.doctor(doctor.name, locale);
    return fixedReply(PATIENT_CONTACT.request(label, locale), [
      {
        label: PATIENT_CONTACT.writeTo(label, locale),
        url: buildWhatsappUrl(doctor.whatsapp, message),
      },
    ]);
  }

  /**
   * Con quién se atiende: su doctor asignado; si no, el de su próxima cita o
   * el de su última visita. Primero el que tenga un número al que escribirle.
   */
  private async usualDoctor(
    patientId: string,
    assignedDoctorId: string | null,
    upcoming: PatientAppointment[],
    now: Date,
  ): Promise<DoctorTarget | null> {
    const assigned = await this.assignedDoctor(assignedDoctorId);
    if (assigned?.whatsapp) return assigned;
    const next = upcoming.length > 0 ? doctorOf(upcoming[0]) : null;
    if (next?.whatsapp) return next;
    const [visit] = await this.appointmentsService.getPatientAppointments(
      patientId,
      'past',
      1,
      now,
    );
    const last = visit ? doctorOf(visit) : null;
    return last?.whatsapp ? last : (assigned ?? next ?? last);
  }

  /** Su doctor asignado, si sigue activo en la clínica. */
  private async assignedDoctor(
    doctorId: string | null,
  ): Promise<DoctorTarget | null> {
    if (!doctorId) return null;
    const user = await this.userRepo.findById(doctorId);
    if (!user?.isActive || user.role !== UserRole.ODONTOLOGIST) return null;
    return {
      name: user.displayName,
      whatsapp: user.phone ? toE164(user.phone) : null,
    };
  }
}
