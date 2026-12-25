import { Injectable } from '@nestjs/common';
import { PatientsService } from '../../../patients/application/patients.service.js';
import type { ClinicalExam } from '../../../patients/domain/ClinicalExam.js';
import type { DentalExam } from '../../../patients/domain/DentalExam.js';
import type { HygieneHabits } from '../../../patients/domain/HygieneHabits.js';
import type { MedicalHistory } from '../../../patients/domain/MedicalHistory.js';
import type { Patient } from '../../../patients/domain/Patient.js';
import type { PatientWithUser } from '../../../patients/domain/PatientWithUser.js';
import { XraysService } from '../../../xrays/application/xrays.service.js';
import type { PatientXrayInventory } from '../../../xrays/application/xray-view.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import { assuranceAtLeast } from '../../domain/ToolContext.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { clinicDate } from './clinic-time.js';
import { calendarDay, groupFindings, modifierLabel } from './clinical-views.js';
import type { GroupedFinding } from './clinical-views.js';
import { PATIENT_NAME_PARAMETER, teethLabel } from './doctor-common.js';
import { PatientQueryTool, withLinks } from './doctor-patient.tools.js';
import {
  CLINICAL_SECTIONS,
  PatientClinicalRecordArgsDto,
} from './dto/doctor-clinical-args.dto.js';
import type { ClinicalSection } from './dto/doctor-clinical-args.dto.js';
import { panelLinks } from './panel-links.js';
import type { PatientCandidate } from './patient-lookup.js';

/**
 * La historia clínica de un paciente, para el odontólogo. Es lo más sensible
 * que lee el asistente, así que:
 * - existe solo con CHAT_CLINICAL_ENABLED y con la identidad comprobada
 *   (sesión en el panel o número vinculado), nunca con el número del perfil;
 * - devuelve lo mínimo: el contacto solo si se pide, el documento solo por su
 *   final, y de las radiografías cuántas hay y de cuándo, sin ningún enlace.
 */
const MAX_FINDINGS = 40;
const MAX_MEDICATIONS = 20;
const MAX_XRAYS = 10;
const DOCUMENT_TAIL = 3;

/** Lo que trae cuando no se pide una parte: lo clínico, sin el contacto. */
const DEFAULT_SECTIONS: readonly ClinicalSection[] = [
  'medical_history',
  'diagnosis',
  'exam',
  'xrays',
];

const NOT_VERIFIED = { error: 'not_allowed' };

const BRUSHING_LABEL: Record<string, string> = {
  once_daily: '1 vez al día',
  twice_daily: '2 veces al día',
  thrice_daily: '3 veces al día',
  more_than_thrice: 'más de 3 veces al día',
  occasionally: 'ocasionalmente',
};

/** Sí / No / No sabe: null es un valor de la ficha, no un dato que falta. */
function triState(value: boolean | null): string {
  if (value === null) return 'no sabe';
  return value ? 'sí' : 'no';
}

function firstVisitView(patient: Patient) {
  const view = {
    ...(patient.consultationReason && {
      consultationReason: patient.consultationReason,
    }),
    ...(patient.familyHistory && { familyHistory: patient.familyHistory }),
    ...(patient.lastDentistVisit && {
      lastDentistVisit: calendarDay(patient.lastDentistVisit),
    }),
    ...(patient.lastVisitTreatment && {
      lastVisitTreatment: patient.lastVisitTreatment,
    }),
  };
  return Object.keys(view).length > 0 ? { firstVisit: view } : {};
}

function medicalHistoryView(history: MedicalHistory | null) {
  if (!history) return null;
  return {
    conditions: history.conditions.map((condition) => ({
      name: condition.name,
      ...(condition.notes && { notes: condition.notes }),
    })),
    ...(history.otherDiseases && { otherDiseases: history.otherDiseases }),
    anesthesiaReactions: triState(history.anesthesiaReactions),
    ...(history.gestationLmpDate && {
      pregnancy: {
        lastPeriod: calendarDay(history.gestationLmpDate),
        ...(history.gestationTrimester && {
          trimester: history.gestationTrimester,
        }),
      },
    }),
    medications: history.medications
      .slice(0, MAX_MEDICATIONS)
      .map((medication) => ({
        drug: medication.drugName,
        ...(medication.dose && { dose: medication.dose }),
        ...(medication.frequency && { frequency: medication.frequency }),
        ...(medication.startedAt && {
          since: calendarDay(medication.startedAt),
        }),
      })),
    updated: clinicDate(history.updatedAt),
  };
}

function findingView(finding: GroupedFinding) {
  const modifier = modifierLabel(finding.modifierValue);
  return {
    diagnosis: finding.diagnosisName,
    ...(finding.teeth.length > 0 && { teeth: teethLabel(finding.teeth) }),
    ...(modifier && { modifier }),
    ...(finding.description && { description: finding.description }),
    ...(finding.notes && { notes: finding.notes }),
    ...(finding.xrayRequested && { xrayRequested: true }),
  };
}

/** Por pieza, y los generales al final: así los lee el doctor en el odontograma. */
function byFirstTooth(a: GroupedFinding, b: GroupedFinding): number {
  return (
    (a.teeth[0] ?? Number.MAX_SAFE_INTEGER) -
    (b.teeth[0] ?? Number.MAX_SAFE_INTEGER)
  );
}

function diagnosisView(exam: DentalExam | null) {
  if (!exam) return null;
  const findings = groupFindings(exam.findings).toSorted(byFirstTooth);
  return {
    date: clinicDate(exam.recordedAt),
    version: exam.version,
    ...(exam.recordedByName && { recordedBy: exam.recordedByName }),
    ...(exam.changeReason && { changeReason: exam.changeReason }),
    ...(exam.notes && { notes: exam.notes }),
    totalFindings: findings.length,
    findings: findings.slice(0, MAX_FINDINGS).map(findingView),
  };
}

function clinicalExamView(exam: ClinicalExam | null) {
  if (!exam) return null;
  return {
    date: calendarDay(exam.examDate),
    tartar: exam.tartar,
    saburra: exam.saburra,
    bacterialPlaque: exam.bacterialPlaque,
    halitosis: exam.halitosis,
    ...(exam.occlusion && { occlusion: exam.occlusion }),
  };
}

function hygieneView(habits: HygieneHabits | null) {
  if (!habits) return null;
  return {
    usesToothbrush: habits.usesToothbrush,
    ...(habits.brushingFrequency && {
      brushingFrequency:
        BRUSHING_LABEL[habits.brushingFrequency] ?? habits.brushingFrequency,
    }),
    usesDentalFloss: habits.usesDentalFloss,
    usesToothpick: habits.usesToothpick,
    brushesTongue: habits.brushesTongue,
    usesMouthwash: habits.usesMouthwash,
  };
}

function teethOrWholeMouth(teeth: readonly number[]): string {
  return teeth.length > 0 ? teethLabel(teeth) : 'sin pieza indicada';
}

function xraysView(inventory: PatientXrayInventory) {
  if (!inventory.enabled) {
    return { available: false };
  }
  return {
    total: inventory.xrays.length,
    latest: inventory.xrays.slice(0, MAX_XRAYS).map((xray) => ({
      taken: calendarDay(xray.takenDate),
      teeth: teethOrWholeMouth(xray.toothNumbers),
      ...(xray.notes && { notes: xray.notes }),
    })),
    requestedAndMissing: inventory.requests.map((request) => ({
      requested: clinicDate(request.requestedAt),
      teeth: teethOrWholeMouth(request.toothNumbers),
    })),
    note: 'Las imágenes se ven en su ficha del panel: tú solo sabes cuántas hay y de cuándo.',
  };
}

function contactView(record: PatientWithUser, patient: Patient) {
  const digits = (patient.dni ?? '').replaceAll(/\D/g, '');
  const emergencyName = [
    patient.emergencyContactFirstName,
    patient.emergencyContactLastName,
  ]
    .filter(Boolean)
    .join(' ');
  return {
    phone: record.phone,
    email: record.email,
    hasAccount: record.hasAccount,
    ...(digits.length >= DOCUMENT_TAIL && {
      documentEnding: digits.slice(-DOCUMENT_TAIL),
    }),
    ...(patient.address && { address: patient.address }),
    ...(patient.zona && { zona: patient.zona }),
    ...(patient.ciudad && { ciudad: patient.ciudad }),
    ...(emergencyName && {
      emergencyContact: {
        name: emergencyName,
        ...(patient.emergencyContactPhone && {
          phone: patient.emergencyContactPhone,
        }),
        ...(patient.emergencyContactRelationship && {
          relationship: patient.emergencyContactRelationship,
        }),
      },
    }),
  };
}

@Injectable()
export class GetPatientClinicalRecordTool
  extends PatientQueryTool<PatientClinicalRecordArgsDto>
  implements ChatTool<PatientClinicalRecordArgsDto>
{
  readonly name = 'get_patient_clinical_record';
  readonly description =
    'Historia clínica de UN paciente: antecedentes médicos, anestesia, embarazo, medicación, diagnóstico vigente por pieza, examen clínico, higiene y radiografías (cuántas y de cuándo). section trae una sola parte; contact (teléfono, correo, dirección, contacto de emergencia) solo si se pide. null = sin registrar.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      patient: PATIENT_NAME_PARAMETER,
      section: { type: 'string', enum: [...CLINICAL_SECTIONS] },
    },
    required: ['patient'],
    additionalProperties: false,
  };
  readonly argsDto = PatientClinicalRecordArgsDto;

  private readonly loaders: Record<
    ClinicalSection,
    (patientId: string) => Promise<object>
  > = {
    medical_history: (patientId) => this.medicalHistory(patientId),
    diagnosis: (patientId) => this.diagnosis(patientId),
    exam: (patientId) => this.exam(patientId),
    xrays: (patientId) => this.xrays(patientId),
    contact: (patientId) => this.contact(patientId),
  };

  constructor(
    patientsService: PatientsService,
    private readonly xraysService: XraysService,
  ) {
    super(patientsService);
  }

  protected async answer(
    patient: PatientCandidate,
    args: PatientClinicalRecordArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    // La matriz ya lo exige; aquí va otra vez, dentro de la herramienta.
    if (!assuranceAtLeast(context.assurance, 'linked')) {
      return NOT_VERIFIED;
    }
    const sections = args.section ? [args.section] : DEFAULT_SECTIONS;
    const parts = await Promise.all(
      sections.map((section) => this.loaders[section](patient.patientId)),
    );
    const data = parts.reduce<object>(
      (whole, part) => ({ ...whole, ...part }),
      { name: patient.name },
    );
    return withLinks(data, context, [
      panelLinks.patientFile(context.locale, patient.patientId),
      panelLinks.diagnosis(context.locale, patient.patientId),
    ]);
  }

  private async medicalHistory(patientId: string): Promise<object> {
    const [history, record] = await Promise.all([
      this.patientsService.findMedicalHistory(patientId),
      this.patientsService.findOneWithUser(patientId),
    ]);
    return {
      medicalHistory: medicalHistoryView(history),
      ...(record.patient && firstVisitView(record.patient)),
    };
  }

  private async diagnosis(patientId: string): Promise<object> {
    return {
      diagnosis: diagnosisView(
        await this.patientsService.findCurrentDentalExam(patientId),
      ),
    };
  }

  private async exam(patientId: string): Promise<object> {
    const [clinicalExam, habits] = await Promise.all([
      this.patientsService.findLatestClinicalExam(patientId),
      this.patientsService.findHygieneHabits(patientId),
    ]);
    return {
      clinicalExam: clinicalExamView(clinicalExam),
      hygiene: hygieneView(habits),
    };
  }

  private async xrays(patientId: string): Promise<object> {
    return {
      xrays: xraysView(await this.xraysService.findInventory(patientId)),
    };
  }

  private async contact(patientId: string): Promise<object> {
    const record = await this.patientsService.findOneWithUser(patientId);
    return record.patient
      ? { contact: contactView(record, record.patient) }
      : {};
  }
}

export const DOCTOR_CLINICAL_TOOLS = [GetPatientClinicalRecordTool];
