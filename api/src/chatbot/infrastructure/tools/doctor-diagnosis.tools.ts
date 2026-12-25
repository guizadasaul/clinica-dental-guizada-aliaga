import { Inject, Injectable } from '@nestjs/common';
import type { Diagnosis } from '../../../diagnoses/domain/Diagnosis.js';
import { DiagnosisRepository } from '../../../diagnoses/domain/DiagnosisRepository.js';
import type { IDiagnosisRepository } from '../../../diagnoses/domain/DiagnosisRepository.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import { FIELD, NOTE, tr } from '../../application/action-texts.js';
import { ChatActionsService } from '../../application/chat-actions.service.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ActionProposalLine } from '../../domain/ChatAttachment.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import {
  findingsSignature,
  groupFindings,
  modifierLabel,
} from './clinical-views.js';
import type { GroupedFinding } from './clinical-views.js';
import {
  addFinding,
  applyRemovals,
  MAX_EXAM_FINDINGS,
  resolveAddition,
  toFindingInputs,
} from './diagnosis-change.js';
import { PATIENT_NAME_PARAMETER, teethLabel } from './doctor-common.js';
import { ProposeDiagnosisUpdateArgsDto } from './dto/doctor-clinical-args.dto.js';
import type { FindingToAddDto } from './dto/doctor-clinical-args.dto.js';
import type { PatientCandidate } from './patient-lookup.js';
import { PatientProposalTool } from './patient-proposal.tool.js';
import { found, line, problem, summaryOf } from './proposal-helpers.js';
import type { Resolved } from './proposal-helpers.js';

/**
 * Diagnóstico (el odontograma) desde el chat del odontólogo. La herramienta
 * recibe solo el cambio, lo valida contra el catálogo de diagnósticos y arma
 * la versión nueva completa con lo que el paciente ya tenía. Nada se guarda
 * hasta que el doctor confirma la tarjeta; ahí se llama al mismo servicio
 * que la pantalla del diagnóstico, que deja la versión anterior en el historial.
 */
const MAX_REASON = 500;
const XRAY = 'con radiografía pedida';

/** «Caries de segundo grado · clase II · pieza 16»: como lo lee el doctor. */
export function findingText(finding: GroupedFinding): string {
  return [
    finding.diagnosisName,
    modifierLabel(finding.modifierValue),
    finding.teeth.length > 0 ? teethLabel(finding.teeth) : null,
    finding.description,
    finding.xrayRequested ? XRAY : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Lo mismo sin la descripción: para decir cuál se quita o cuál se reemplaza. */
function findingName(finding: GroupedFinding): string {
  return findingText({ ...finding, description: null, xrayRequested: false });
}

/** Lo que cambia, para la tarjeta y para el motivo de la corrección. */
interface DiagnosisDiff {
  findings: GroupedFinding[];
  added: GroupedFinding[];
  removed: GroupedFinding[];
  replaced: GroupedFinding[];
}

function addAll(
  start: readonly GroupedFinding[],
  asks: readonly FindingToAddDto[],
  catalog: readonly Diagnosis[],
): Resolved<Omit<DiagnosisDiff, 'removed'>> {
  let findings = [...start];
  const added: GroupedFinding[] = [];
  const replaced: GroupedFinding[] = [];
  for (const ask of asks) {
    const resolved = resolveAddition(ask, catalog);
    if (!resolved.ok) return resolved;
    for (const finding of resolved.value) {
      const step = addFinding(findings, finding, {
        description: ask.description !== undefined,
        xray: ask.xray !== undefined,
      });
      findings = step.findings;
      replaced.push(...step.replaced);
      if (step.added) added.push(step.added);
    }
  }
  return found({ findings, added, replaced });
}

/** El motivo de la corrección cuando el doctor no dictó uno: qué cambió, tal cual. */
function reasonOf(diff: DiagnosisDiff): string {
  const parts = [
    ...diff.added.map((item) => `se agrega ${findingName(item)}`),
    ...diff.removed.map((item) => `se quita ${findingName(item)}`),
  ];
  const text = `Desde el asistente: ${parts.join('; ')}`;
  return text.length > MAX_REASON ? `${text.slice(0, MAX_REASON - 1)}…` : text;
}

function diffLines(
  diff: DiagnosisDiff,
  locale: ChatLocale,
): ActionProposalLine[] {
  return [
    ...diff.added.map((item) => line(FIELD.adds, findingText(item), locale)),
    ...diff.replaced.map((item) =>
      line(FIELD.replaces, findingName(item), locale),
    ),
    ...diff.removed.map((item) =>
      line(FIELD.removes, findingName(item), locale),
    ),
  ];
}

const FINDING_PROPERTIES = {
  diagnosis: { type: 'string', description: 'nombre del diagnóstico' },
  teeth: { type: 'array', items: { type: 'integer' } },
};

@Injectable()
export class ProposeDiagnosisUpdateTool
  extends PatientProposalTool<ProposeDiagnosisUpdateArgsDto>
  implements ChatTool<ProposeDiagnosisUpdateArgsDto>
{
  readonly name = 'propose_diagnosis_update';
  readonly description =
    'Prepara un cambio en el diagnóstico (odontograma) de un paciente: sumar o quitar hallazgos por pieza; si no tiene, crea el primero. NO guarda: muestra una tarjeta y el doctor la confirma. Llámala con lo que dijo: si falta la pieza, la clase o cuál diagnóstico es, ella te lo dice.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      patient: PATIENT_NAME_PARAMETER,
      add: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            ...FINDING_PROPERTIES,
            modifier: {
              type: 'string',
              description: 'clase de Black o grado de movilidad, si lo dijo',
            },
            description: { type: 'string' },
            xray: { type: 'boolean', description: 'true si pide radiografía' },
          },
          required: ['diagnosis'],
          additionalProperties: false,
        },
      },
      remove: {
        type: 'array',
        items: {
          type: 'object',
          properties: FINDING_PROPERTIES,
          required: ['diagnosis'],
          additionalProperties: false,
        },
      },
      reason: { type: 'string', description: 'motivo, si lo dijo' },
    },
    required: ['patient'],
    additionalProperties: false,
  };
  readonly argsDto = ProposeDiagnosisUpdateArgsDto;

  constructor(
    patientsService: PatientsService,
    @Inject(DiagnosisRepository)
    private readonly diagnoses: IDiagnosisRepository,
    private readonly actions: ChatActionsService,
  ) {
    super(patientsService);
  }

  protected async proposeFor(
    actor: ChatActor,
    candidate: PatientCandidate,
    args: ProposeDiagnosisUpdateArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const [exam, categories] = await Promise.all([
      this.patientsService.findCurrentDentalExam(candidate.patientId),
      this.diagnoses.findCatalog(),
    ]);
    const current = exam ? groupFindings(exam.findings) : [];
    const removal = applyRemovals(current, args.remove ?? [], findingName);
    if (!removal.ok) return removal.output;
    const addition = addAll(
      removal.value.kept,
      args.add ?? [],
      categories.flatMap((category) => category.diagnoses),
    );
    if (!addition.ok) return addition.output;
    const diff: DiagnosisDiff = {
      ...addition.value,
      removed: removal.value.removed,
    };
    if (findingsSignature(diff.findings) === findingsSignature(current)) {
      return problem(
        'nothing_to_change',
        'Su diagnóstico ya dice eso (o no dijiste qué agregar o quitar): no hay nada que guardar. Díselo.',
      );
    }
    if (diff.findings.length > MAX_EXAM_FINDINGS) {
      return problem(
        'too_many_findings',
        'El diagnóstico quedaría con demasiados hallazgos: eso se carga en su pantalla del panel. Díselo.',
      );
    }

    const { locale } = context;
    // La primera versión no tiene nada que explicar; una corrección, sí.
    const changeReason = exam ? (args.reason ?? reasonOf(diff)) : undefined;
    return this.actions.propose(actor, context, {
      kind: 'diagnosis_update',
      patientId: candidate.patientId,
      payload: {
        patientId: candidate.patientId,
        expectedExamId: exam?.id ?? null,
        findings: toFindingInputs(diff.findings),
        ...(changeReason && { changeReason }),
      },
      summary: summaryOf(
        'diagnosis_update',
        locale,
        [
          line(FIELD.patient, candidate.name, locale),
          ...diffLines(diff, locale),
          ...(changeReason ? [line(FIELD.reason, changeReason, locale)] : []),
        ],
        exam
          ? [tr(NOTE.diagnosisVersion, locale), tr(NOTE.restUnchanged, locale)]
          : [tr(NOTE.firstDiagnosis, locale)],
        candidate.name,
      ),
    });
  }
}

export const DOCTOR_DIAGNOSIS_TOOLS = [ProposeDiagnosisUpdateTool];
