import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PatientInvitesService } from '../../../patient-invites/application/patient-invites.service.js';
import { InviteChannel } from '../../../patient-invites/domain/PatientInvite.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import { toothTypeFor } from '../../../shared/validators/tooth.validator.js';
import { LINK, tr } from '../../application/action-texts.js';
import type {
  ChatActionExecution,
  ChatActionResult,
} from '../../domain/ChatActionHandler.js';
import { InvalidActionPayloadError } from '../../domain/ChatActionHandler.js';
import { medicalHistorySignature } from '../tools/clinical-views.js';
import {
  MAX_EXAM_FINDINGS,
  MODIFIER_VALUES,
} from '../tools/diagnosis-change.js';
import type { FindingInput } from '../tools/diagnosis-change.js';
import {
  CONTACT_FIELDS,
  currentContact,
} from '../tools/doctor-patient-contact.tools.js';
import type { ContactField } from '../tools/doctor-patient-contact.tools.js';
import {
  INVITE_CHANNELS,
  TRI_STATE,
} from '../tools/dto/doctor-clinical-args.dto.js';
import { DATE_REGEX } from '../tools/dto/doctor-tool-args.dto.js';
import { applyMedicalHistoryChange } from '../tools/medical-history-change.js';
import type { MedicalHistoryChange } from '../tools/medical-history-change.js';
import { panelLinks } from '../tools/panel-links.js';
import { AGAIN, PatientActionHandler } from './patient-action.handler.js';
import { PayloadReader } from './payload-reader.js';

/**
 * Lo que se ejecuta cuando el doctor confirma una propuesta sobre la historia
 * clínica o los datos de un paciente. Cada manejador llama al mismo servicio
 * que la pantalla del panel y, antes, comprueba que lo que mostró la tarjeta
 * siga siendo lo que hay: los antecedentes y el diagnóstico se guardan
 * enteros, así que confirmar sobre una ficha que cambió pisaría lo que otro
 * acaba de cargar.
 *
 * Cada uno pide, además del interruptor de las acciones, el de la historia
 * clínica: si se apaga con una tarjeta a la vista, esa tarjeta ya no se
 * ejecuta.
 */
const RECORD_CHANGED = `La ficha cambió mientras tanto. ${AGAIN}`;
const DIAGNOSIS_CHANGED = `El diagnóstico cambió mientras tanto. ${AGAIN}`;
const ALL_MODIFIERS: readonly string[] = Object.values(MODIFIER_VALUES).flat();

abstract class ClinicalActionHandler extends PatientActionHandler {
  override readonly requires = 'clinical';
}

function isContactField(name: string): name is ContactField {
  return (CONTACT_FIELDS as readonly string[]).includes(name);
}

@Injectable()
export class PatientContactUpdateHandler extends ClinicalActionHandler {
  readonly kind = 'patient_contact_update';
  protected readonly screen = panelLinks.patientFile;

  constructor(private readonly patients: PatientsService) {
    super();
  }

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    const reader = new PayloadReader(this.kind, payload);
    const patientId = reader.string('patientId');
    const changes = reader.object('changes');
    const previous = reader.object('previous');
    const fields = changes.keys();
    if (fields.length === 0 || !fields.every(isContactField)) {
      throw new InvalidActionPayloadError(this.kind);
    }
    const record = await this.patients.findOneWithUser(patientId);
    if (!record.patient) {
      throw new NotFoundException('Paciente no encontrado');
    }
    const current = currentContact(record, record.patient);
    const update: Partial<Record<ContactField, string>> = {};
    for (const field of fields) {
      // Lo que la tarjeta mostró como «antes» tiene que ser lo que hay.
      if (current[field] !== previous.nullableText(field)) {
        throw new ConflictException(RECORD_CHANGED);
      }
      update[field] = changes.string(field);
    }
    await this.patients.updatePatient(patientId, update);
    return {
      ref: patientId,
      links: [panelLinks.patientFile(execution.locale, patientId)],
    };
  }
}

@Injectable()
export class PatientInviteSendHandler extends ClinicalActionHandler {
  readonly kind = 'patient_invite_send';
  protected readonly screen = panelLinks.invite;

  constructor(
    private readonly patients: PatientsService,
    private readonly invites: PatientInvitesService,
  ) {
    super();
  }

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    const reader = new PayloadReader(this.kind, payload);
    const patientId = reader.string('patientId');
    const channel = reader.oneOf('channel', INVITE_CHANNELS);
    const record = await this.patients.findOneWithUser(patientId);
    if (record.hasAccount) {
      throw new ConflictException(
        'El paciente ya creó su cuenta: no necesita invitación',
      );
    }
    const destination =
      channel === InviteChannel.EMAIL ? record.email : record.phone;
    if (destination !== reader.string('destination')) {
      throw new ConflictException(RECORD_CHANGED);
    }
    const { whatsappUrl } = await this.invites.createInvite(patientId, channel);
    return {
      // El link de WhatsApp lleva la invitación adentro: va solo en esta
      // respuesta, al doctor que confirmó. No se guarda ni vuelve al modelo.
      ref: null,
      links: whatsappUrl
        ? [{ label: tr(LINK.openWhatsapp, execution.locale), url: whatsappUrl }]
        : [panelLinks.patientFile(execution.locale, patientId)],
    };
  }
}

function optionalDay(reader: PayloadReader, key: string): string | undefined {
  const value = reader.optionalString(key);
  if (
    value !== undefined &&
    (!DATE_REGEX.test(value) || Number.isNaN(new Date(value).getTime()))
  ) {
    throw new InvalidActionPayloadError('medical_history_update');
  }
  return value;
}

/** El cambio guardado en la propuesta, campo por campo. */
function readChange(reader: PayloadReader): MedicalHistoryChange {
  const notPregnant = reader.flag('notPregnant');
  return {
    addConditions: reader.objects('addConditions').map((item) => ({
      code: item.string('code'),
      notes: item.optionalString('notes'),
    })),
    removeConditions: reader.strings('removeConditions'),
    addMedications: reader.objects('addMedications').map((item) => ({
      drugName: item.string('drugName'),
      dose: item.optionalString('dose'),
      frequency: item.optionalString('frequency'),
    })),
    removeMedications: reader.strings('removeMedications'),
    addOtherDiseases: reader.optionalString('addOtherDiseases'),
    anesthesiaReactions: reader.optionalOneOf('anesthesiaReactions', TRI_STATE),
    lastPeriodDate: optionalDay(reader, 'lastPeriodDate'),
    ...(notPregnant && { notPregnant }),
  };
}

@Injectable()
export class MedicalHistoryUpdateHandler extends ClinicalActionHandler {
  readonly kind = 'medical_history_update';
  protected readonly screen = panelLinks.patientFile;

  constructor(private readonly patients: PatientsService) {
    super();
  }

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    const reader = new PayloadReader(this.kind, payload);
    const patientId = reader.string('patientId');
    const expected = reader.string('expected');
    const change = readChange(reader.object('change'));
    const history = await this.patients.findMedicalHistory(patientId);
    if (medicalHistorySignature(history) !== expected) {
      throw new ConflictException(RECORD_CHANGED);
    }
    await this.patients.upsertMedicalHistory(
      patientId,
      applyMedicalHistoryChange(history, change),
    );
    return {
      ref: patientId,
      links: [panelLinks.patientFile(execution.locale, patientId)],
    };
  }
}

function readFinding(kind: string, reader: PayloadReader): FindingInput {
  const toothNumbers = reader.optionalIntegers('toothNumbers');
  const modifierValue = reader.optionalOneOf('modifierValue', ALL_MODIFIERS);
  if (toothNumbers?.some((tooth) => toothTypeFor(tooth) === null)) {
    throw new InvalidActionPayloadError(kind);
  }
  return {
    diagnosisCode: reader.string('diagnosisCode'),
    toothNumbers,
    modifierValue,
    description: reader.optionalString('description'),
    xrayRequested: reader.flag('xrayRequested'),
    notes: reader.optionalString('notes'),
  };
}

@Injectable()
export class DiagnosisUpdateHandler extends ClinicalActionHandler {
  readonly kind = 'diagnosis_update';
  protected readonly screen = panelLinks.diagnosis;

  constructor(private readonly patients: PatientsService) {
    super();
  }

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    // Quién lo registró sale de la sesión que confirma, nunca de la propuesta.
    if (!execution.authUserId) {
      throw new ForbiddenException('Sesión sin identidad');
    }
    const reader = new PayloadReader(this.kind, payload);
    const patientId = reader.string('patientId');
    const expectedExamId = reader.nullableString('expectedExamId');
    const findings = reader
      .objects('findings')
      .map((item) => readFinding(this.kind, item));
    if (findings.length > MAX_EXAM_FINDINGS) {
      throw new InvalidActionPayloadError(this.kind);
    }
    const current = await this.patients.findCurrentDentalExam(patientId);
    if ((current?.id ?? null) !== expectedExamId) {
      throw new ConflictException(DIAGNOSIS_CHANGED);
    }
    // Sin `kind`: igual que el panel, la primera versión es un diagnóstico y
    // las siguientes, una corrección de la vigente.
    const exam = await this.patients.createDentalExam(
      patientId,
      execution.authUserId,
      { findings, changeReason: reader.optionalString('changeReason') },
    );
    return {
      ref: exam.id,
      links: [panelLinks.patientFile(execution.locale, patientId)],
    };
  }
}

export const CLINICAL_ACTION_HANDLERS = [
  PatientContactUpdateHandler,
  PatientInviteSendHandler,
  MedicalHistoryUpdateHandler,
  DiagnosisUpdateHandler,
];
