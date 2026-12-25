import { Injectable } from '@nestjs/common';
import { PatientsService } from '../../../patients/application/patients.service.js';
import type { DentalExam } from '../../../patients/domain/DentalExam.js';
import type { MedicalHistory } from '../../../patients/domain/MedicalHistory.js';
import type { PatientClinicalRecord } from '../../../patients/domain/PatientClinicalRecord.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import { ChatChannel } from '../../domain/ChatChannel.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import { assuranceAtLeast } from '../../domain/ToolContext.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { clinicDate } from './clinic-time.js';
import {
  byFirstTooth,
  clinicalExamView,
  groupFindings,
  hygieneView,
  modifierLabel,
  triState,
} from './clinical-views.js';
import type { GroupedFinding } from './clinical-views.js';
import { teethLabel } from './doctor-common.js';
import {
  MY_CLINICAL_SECTIONS,
  MyClinicalRecordArgsDto,
} from './dto/patient-tool-args.dto.js';
import type { MyClinicalSection } from './dto/patient-tool-args.dto.js';
import { patientPanelLinks, withButtons } from './panel-links.js';
import { NO_PROFILE, patientIdOf } from './patient-common.js';

/**
 * La historia clínica inicial del propio paciente: lo mismo que ve en "Mis
 * datos" de su panel, y nada más.
 * - Existe solo con CHAT_CLINICAL_ENABLED y con la identidad comprobada
 *   (sesión en la web o número vinculado con un código), nunca con el número
 *   de la ficha, que nadie verificó.
 * - El paciente es el del actor: no acepta un id ni un nombre.
 * - Sin lo que su pantalla no muestra: las notas del doctor en cada
 *   antecedente y en cada hallazgo, las versiones del diagnóstico ni su
 *   documento.
 * - Solo lectura.
 */
const MAX_FINDINGS = 40;
const MAX_MEDICATIONS = 20;

const NOT_VERIFIED = { error: 'not_allowed' };

const READ_ONLY_NOTE =
  'Es lo que su doctor registró en su primera visita. Léeselo tal cual: no lo interpretes, no digas si es grave ni recomiendes un tratamiento; para eso, su doctor. Si algo está mal, lo corrige su doctor: tú no cambias nada.';

function medicalHistoryView(history: MedicalHistory | null) {
  if (!history) return null;
  return {
    conditions: history.conditions.map((condition) => condition.name),
    ...(history.otherDiseases && { otherDiseases: history.otherDiseases }),
    medications: history.medications
      .slice(0, MAX_MEDICATIONS)
      .map((medication) => ({
        drug: medication.drugName,
        ...(medication.dose && { dose: medication.dose }),
        ...(medication.frequency && { frequency: medication.frequency }),
      })),
    anesthesiaReactions: triState(history.anesthesiaReactions),
    ...(history.gestationTrimester && {
      pregnancyTrimester: history.gestationTrimester,
    }),
  };
}

function findingView(finding: GroupedFinding) {
  const modifier = modifierLabel(finding.modifierValue);
  return {
    diagnosis: finding.diagnosisName,
    ...(finding.teeth.length > 0 && { teeth: teethLabel(finding.teeth) }),
    ...(modifier && { modifier }),
    ...(finding.description && { description: finding.description }),
    ...(finding.xrayRequested && { xrayRequested: true }),
  };
}

function diagnosisView(exam: DentalExam | null) {
  if (!exam) return null;
  const findings = groupFindings(exam.findings).toSorted(byFirstTooth);
  return {
    date: clinicDate(exam.recordedAt),
    ...(exam.recordedByName && { recordedBy: exam.recordedByName }),
    ...(exam.notes && { notes: exam.notes }),
    totalFindings: findings.length,
    findings: findings.slice(0, MAX_FINDINGS).map(findingView),
  };
}

const SECTION_VIEW: Record<
  MyClinicalSection,
  (record: PatientClinicalRecord) => object
> = {
  medical_history: (record) => ({
    medicalHistory: medicalHistoryView(record.medicalHistory),
    ...(record.patient.consultationReason && {
      firstVisitReason: record.patient.consultationReason,
    }),
  }),
  hygiene: (record) => ({ hygiene: hygieneView(record.hygieneHabits) }),
  exam: (record) => ({ clinicalExam: clinicalExamView(record.clinicalExam) }),
  diagnosis: (record) => ({
    initialDiagnosis: diagnosisView(record.initialDiagnosis),
  }),
};

@Injectable()
export class GetMyClinicalRecordTool implements ChatTool<MyClinicalRecordArgsDto> {
  readonly name = 'get_my_clinical_record';
  readonly description =
    'Su historia clínica inicial: antecedentes, medicación y anestesia (medical_history), higiene (hygiene), examen clínico (exam) y diagnóstico inicial por pieza (diagnosis). section trae una sola parte; null = no registrado.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      section: { type: 'string', enum: [...MY_CLINICAL_SECTIONS] },
    },
    additionalProperties: false,
  };
  readonly argsDto = MyClinicalRecordArgsDto;

  constructor(private readonly patientsService: PatientsService) {}

  async execute(
    actor: ChatActor,
    args: MyClinicalRecordArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    // La matriz ya lo exige; aquí va otra vez, dentro de la herramienta.
    if (!assuranceAtLeast(context.assurance, 'linked')) {
      return NOT_VERIFIED;
    }
    const patientId = patientIdOf(actor);
    if (!patientId) return NO_PROFILE;
    const record =
      await this.patientsService.findInitialClinicalRecord(patientId);
    const sections: readonly MyClinicalSection[] = args.section
      ? [args.section]
      : MY_CLINICAL_SECTIONS;
    const data = sections.reduce<object>(
      (whole, section) => ({ ...whole, ...SECTION_VIEW[section](record) }),
      { note: READ_ONLY_NOTE },
    );
    // El botón a su pantalla solo en la web: por WhatsApp alarga el mensaje.
    return context.channel === ChatChannel.WEB
      ? withButtons(data, [patientPanelLinks.profile(context.locale)])
      : data;
  }
}
