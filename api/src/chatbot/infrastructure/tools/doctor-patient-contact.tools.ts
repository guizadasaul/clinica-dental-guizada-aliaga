import { Injectable } from '@nestjs/common';
import { InviteChannel } from '../../../patient-invites/domain/PatientInvite.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import type { Patient } from '../../../patients/domain/Patient.js';
import type { PatientWithUser } from '../../../patients/domain/PatientWithUser.js';
import { toE164 } from '../../../shared/phone.util.js';
import {
  CHANNEL_LABEL,
  FIELD,
  NOTE,
  PHRASE,
  tr,
} from '../../application/action-texts.js';
import { ChatActionsService } from '../../application/chat-actions.service.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ActionProposalLine } from '../../domain/ChatAttachment.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { normalizeText } from './clinic-time.js';
import { PATIENT_NAME_PARAMETER } from './doctor-common.js';
import {
  INVITE_CHANNELS,
  ProposePatientInviteArgsDto,
  ProposePatientUpdateArgsDto,
} from './dto/doctor-clinical-args.dto.js';
import { panelLinks, withButtons } from './panel-links.js';
import type { PatientCandidate } from './patient-lookup.js';
import { PatientProposalTool } from './patient-proposal.tool.js';
import { line, problem, summaryOf } from './proposal-helpers.js';

/**
 * Datos de contacto de un paciente y la invitación para que cree su cuenta.
 * Ninguna guarda ni envía nada: dejan la tarjeta, y al confirmarla se llama
 * al mismo servicio que usa el panel.
 */

/** Los datos que se cambian desde el chat. Nombre, documento y nacimiento, solo en el panel. */
export const CONTACT_FIELDS = [
  'phone',
  'email',
  'address',
  'zona',
  'ciudad',
  'emergencyContactFirstName',
  'emergencyContactLastName',
  'emergencyContactPhone',
  'emergencyContactRelationship',
] as const;
export type ContactField = (typeof CONTACT_FIELDS)[number];

type ContactArg = Exclude<keyof ProposePatientUpdateArgsDto, 'patient'>;

const FIELD_OF_ARG: Record<ContactArg, ContactField> = {
  phone: 'phone',
  email: 'email',
  address: 'address',
  zona: 'zona',
  ciudad: 'ciudad',
  emergencyFirstName: 'emergencyContactFirstName',
  emergencyLastName: 'emergencyContactLastName',
  emergencyPhone: 'emergencyContactPhone',
  emergencyRelationship: 'emergencyContactRelationship',
};

const LABEL: Record<ContactField, (typeof FIELD)[keyof typeof FIELD]> = {
  phone: FIELD.phone,
  email: FIELD.email,
  address: FIELD.address,
  zona: FIELD.zona,
  ciudad: FIELD.ciudad,
  emergencyContactFirstName: FIELD.emergencyName,
  emergencyContactLastName: FIELD.emergencyName,
  emergencyContactPhone: FIELD.emergencyPhone,
  emergencyContactRelationship: FIELD.emergencyRelationship,
};

const PHONE_FIELDS: ReadonlySet<ContactField> = new Set([
  'phone',
  'emergencyContactPhone',
]);

/** Lo que la ficha tiene hoy en cada dato de contacto. El teléfono y el correo viven en su cuenta. */
export function currentContact(
  record: PatientWithUser,
  patient: Patient,
): Record<ContactField, string | null> {
  return {
    phone: record.phone,
    email: record.email,
    address: patient.address,
    zona: patient.zona,
    ciudad: patient.ciudad,
    emergencyContactFirstName: patient.emergencyContactFirstName,
    emergencyContactLastName: patient.emergencyContactLastName,
    emergencyContactPhone: patient.emergencyContactPhone,
    emergencyContactRelationship: patient.emergencyContactRelationship,
  };
}

/** Dos valores del mismo dato son el mismo aunque cambien las mayúsculas, las tildes o el formato del teléfono. */
function sameValue(
  field: ContactField,
  current: string | null,
  next: string,
): boolean {
  if (current === null) return false;
  return PHONE_FIELDS.has(field)
    ? (toE164(current) ?? current) === next
    : normalizeText(current) === normalizeText(next);
}

function changeText(current: string | null, next: string): string {
  return current ? `${current} → ${next}` : next;
}

/** El nombre y el apellido del contacto de emergencia van en una sola fila. */
function emergencyNameLine(
  current: Record<ContactField, string | null>,
  changes: Partial<Record<ContactField, string>>,
  context: ToolContext,
): ActionProposalLine[] {
  const first = changes.emergencyContactFirstName;
  const last = changes.emergencyContactLastName;
  if (first === undefined && last === undefined) return [];
  const before = [
    current.emergencyContactFirstName,
    current.emergencyContactLastName,
  ]
    .filter(Boolean)
    .join(' ');
  const after = [
    first ?? current.emergencyContactFirstName,
    last ?? current.emergencyContactLastName,
  ]
    .filter(Boolean)
    .join(' ');
  return [
    line(
      FIELD.emergencyName,
      changeText(before || null, after),
      context.locale,
    ),
  ];
}

const NAME_FIELDS: ReadonlySet<ContactField> = new Set([
  'emergencyContactFirstName',
  'emergencyContactLastName',
]);

const CONTACT_PROPERTIES = {
  phone: {
    type: 'string',
    description: 'con código de país si no es boliviano',
  },
  email: { type: 'string' },
  address: { type: 'string', description: 'calle y número' },
  zona: { type: 'string' },
  ciudad: { type: 'string' },
  emergencyFirstName: { type: 'string' },
  emergencyLastName: { type: 'string' },
  emergencyPhone: { type: 'string' },
  emergencyRelationship: { type: 'string', description: 'parentesco' },
};

@Injectable()
export class ProposePatientUpdateTool
  extends PatientProposalTool<ProposePatientUpdateArgsDto>
  implements ChatTool<ProposePatientUpdateArgsDto>
{
  readonly name = 'propose_patient_update';
  readonly description =
    'Prepara cambiar datos de contacto de un paciente (los de los parámetros). NO guarda: muestra una tarjeta y el doctor la confirma. Nombre, documento y fecha de nacimiento se cambian en el panel.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: { patient: PATIENT_NAME_PARAMETER, ...CONTACT_PROPERTIES },
    required: ['patient'],
    additionalProperties: false,
  };
  readonly argsDto = ProposePatientUpdateArgsDto;

  constructor(
    patientsService: PatientsService,
    private readonly actions: ChatActionsService,
  ) {
    super(patientsService);
  }

  protected async proposeFor(
    actor: ChatActor,
    candidate: PatientCandidate,
    args: ProposePatientUpdateArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const record = await this.patientsService.findOneWithUser(
      candidate.patientId,
    );
    if (!record.patient) return problem('patient_not_found', 'Sin ficha.');
    const current = currentContact(record, record.patient);
    const changes: Partial<Record<ContactField, string>> = {};
    for (const [arg, field] of Object.entries(FIELD_OF_ARG) as [
      ContactArg,
      ContactField,
    ][]) {
      const next = args[arg];
      if (next !== undefined && !sameValue(field, current[field], next)) {
        changes[field] = next;
      }
    }
    const changed = Object.keys(changes) as ContactField[];
    if (changed.length === 0) {
      return problem(
        'nothing_to_change',
        'La ficha ya tiene esos datos (o no dijiste cuál cambiar): no hay nada que guardar. Díselo.',
      );
    }

    const { locale } = context;
    const previous = Object.fromEntries(
      changed.map((field) => [field, current[field]]),
    );
    return this.actions.propose(actor, context, {
      kind: 'patient_contact_update',
      patientId: candidate.patientId,
      payload: { patientId: candidate.patientId, changes, previous },
      summary: summaryOf(
        'patient_contact_update',
        locale,
        [
          line(FIELD.patient, candidate.name, locale),
          ...changed
            .filter((field) => !NAME_FIELDS.has(field))
            .map((field) =>
              line(
                LABEL[field],
                changeText(current[field], changes[field] ?? ''),
                locale,
              ),
            ),
          ...emergencyNameLine(current, changes, context),
        ],
        [
          ...(changes.phone && record.hasAccount
            ? [tr(NOTE.phoneLogin, locale)]
            : []),
          tr(NOTE.restUnchanged, locale),
        ],
        candidate.name,
      ),
    });
  }
}

const HAS_ACCOUNT = problem(
  'already_registered',
  'Ya tiene su cuenta creada: no necesita invitación. Díselo.',
);

@Injectable()
export class ProposePatientInviteTool
  extends PatientProposalTool<ProposePatientInviteArgsDto>
  implements ChatTool<ProposePatientInviteArgsDto>
{
  readonly name = 'propose_patient_invite';
  readonly description =
    'Prepara la invitación para que un paciente cree su cuenta, por correo o por WhatsApp. NO la envía: muestra una tarjeta y el doctor la confirma. Si no dijo por dónde, pregúntalo.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      patient: PATIENT_NAME_PARAMETER,
      channel: { type: 'string', enum: [...INVITE_CHANNELS] },
    },
    required: ['patient', 'channel'],
    additionalProperties: false,
  };
  readonly argsDto = ProposePatientInviteArgsDto;

  constructor(
    patientsService: PatientsService,
    private readonly actions: ChatActionsService,
  ) {
    super(patientsService);
  }

  protected async proposeFor(
    actor: ChatActor,
    candidate: PatientCandidate,
    args: ProposePatientInviteArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const record = await this.patientsService.findOneWithUser(
      candidate.patientId,
    );
    if (record.hasAccount) return HAS_ACCOUNT;
    const byEmail = args.channel === InviteChannel.EMAIL;
    const destination = byEmail ? record.email : record.phone;
    if (!destination) {
      const other = byEmail ? record.phone : record.email;
      return withButtons(
        {
          error: byEmail ? 'no_email' : 'no_phone',
          otherChannelAvailable: other !== null,
          note: byEmail
            ? 'No tiene un correo cargado. Si tiene teléfono, ofrécele enviarla por WhatsApp; si no, primero hay que cargarle el correo (propose_patient_update).'
            : 'No tiene un teléfono cargado. Si tiene correo, ofrécele enviarla por correo; si no, primero hay que cargarle el teléfono (propose_patient_update).',
        },
        [panelLinks.invite(context.locale, candidate.patientId)],
      );
    }

    const { locale } = context;
    return this.actions.propose(actor, context, {
      kind: 'patient_invite_send',
      patientId: candidate.patientId,
      payload: {
        patientId: candidate.patientId,
        channel: args.channel,
        destination,
      },
      summary: summaryOf(
        'patient_invite_send',
        locale,
        [
          line(FIELD.patient, candidate.name, locale),
          line(FIELD.sendBy, tr(CHANNEL_LABEL[args.channel], locale), locale),
          line(FIELD.sendTo, destination, locale),
        ],
        [
          tr(NOTE.inviteExpires, locale),
          ...(byEmail ? [] : [tr(NOTE.inviteByWhatsapp, locale)]),
        ],
        byEmail
          ? tr(PHRASE.inviteSentTo(destination), locale)
          : tr(PHRASE.inviteViaWhatsapp(candidate.name), locale),
      ),
    });
  }
}

export const DOCTOR_CONTACT_TOOLS = [
  ProposePatientUpdateTool,
  ProposePatientInviteTool,
];
