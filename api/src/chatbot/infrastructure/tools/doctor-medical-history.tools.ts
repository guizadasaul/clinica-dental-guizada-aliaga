import { Inject, Injectable } from '@nestjs/common';
import type { MedicalCondition } from '../../../medical-conditions/domain/MedicalCondition.js';
import { MedicalConditionRepository } from '../../../medical-conditions/domain/MedicalConditionRepository.js';
import type { IMedicalConditionRepository } from '../../../medical-conditions/domain/MedicalConditionRepository.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import type { MedicalHistory } from '../../../patients/domain/MedicalHistory.js';
import {
  FIELD,
  NOTE,
  PHRASE,
  tr,
  TRI_STATE_LABEL,
} from '../../application/action-texts.js';
import { ChatActionsService } from '../../application/chat-actions.service.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ActionProposalLine } from '../../domain/ChatAttachment.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { normalizeText } from './clinic-time.js';
import { calendarDay, medicalHistorySignature } from './clinical-views.js';
import { DATE_PARAMETER, PATIENT_NAME_PARAMETER } from './doctor-common.js';
import {
  ProposeMedicalHistoryUpdateArgsDto,
  TRI_STATE,
} from './dto/doctor-clinical-args.dto.js';
import type {
  ConditionToAddDto,
  MedicationToAddDto,
} from './dto/doctor-clinical-args.dto.js';
import {
  anesthesiaState,
  isEmptyChange,
  joinOtherDiseases,
  MAX_OTHER_DISEASES,
} from './medical-history-change.js';
import type { MedicalHistoryChange } from './medical-history-change.js';
import type { PatientCandidate } from './patient-lookup.js';
import { PatientProposalTool } from './patient-proposal.tool.js';
import {
  found,
  instead,
  line,
  namedLike,
  problem,
  summaryOf,
} from './proposal-helpers.js';
import type { Resolved } from './proposal-helpers.js';

/**
 * Antecedentes médicos desde el chat del odontólogo. La herramienta recibe
 * solo el cambio («agrégale diabetes», «quítale la aspirina»), lo resuelve
 * contra el catálogo y contra lo que el paciente ya tiene, y deja la tarjeta.
 * Nada se guarda hasta que el doctor la confirma.
 */
type Condition = MedicalHistoryChange['addConditions'][number] & {
  name: string;
};
type Medication = MedicalHistoryChange['addMedications'][number];

/** Lo que quedó resuelto de un pedido: el cambio y cómo se le muestra al doctor. */
interface ResolvedChange {
  change: MedicalHistoryChange;
  lines: ActionProposalLine[];
}

/** Ya lo tiene anotado y no hay una nota distinta que guardar: no cambia nada. */
function hasNothingNew(
  recorded: { notes: string | null } | undefined,
  notes: string | undefined,
): boolean {
  if (!recorded) return false;
  return notes === undefined || notes === recorded.notes;
}

/** Los antecedentes a sumar: del catálogo, y sin los que ya tiene igual. */
function conditionsToAdd(
  asked: readonly ConditionToAddDto[],
  catalog: readonly MedicalCondition[],
  history: MedicalHistory | null,
): Resolved<Condition[]> {
  const chosen: Condition[] = [];
  for (const entry of asked) {
    const matches = namedLike(catalog, (item) => item.name, entry.condition);
    if (matches.length !== 1) {
      return instead({
        error:
          matches.length === 0
            ? 'condition_not_in_catalog'
            : 'ambiguous_condition',
        asked: entry.condition,
        catalog: (matches.length === 0 ? catalog : matches).map(
          (item) => item.name,
        ),
        note: 'Los antecedentes se eligen de catalog, con ese nombre. Si lo que dijo no es ninguno, va en addOtherDiseases: llama otra vez así, sin preguntarle.',
      });
    }
    const [condition] = matches;
    const recorded = history?.conditions.find(
      (item) => item.code === condition.code,
    );
    if (hasNothingNew(recorded, entry.notes)) continue;
    chosen.push({
      code: condition.code,
      name: condition.name,
      ...(entry.notes && { notes: entry.notes }),
    });
  }
  return found(chosen);
}

function conditionsToRemove(
  asked: readonly string[],
  history: MedicalHistory | null,
): Resolved<{ code: string; name: string }[]> {
  const recorded = history?.conditions ?? [];
  const chosen: { code: string; name: string }[] = [];
  for (const query of asked) {
    const matches = namedLike(recorded, (item) => item.name, query);
    if (matches.length !== 1) {
      return instead({
        error: 'condition_not_recorded',
        asked: query,
        recorded: recorded.map((item) => item.name),
        note: 'Ese antecedente no está en su ficha: los que tiene están en recorded. Díselo.',
      });
    }
    chosen.push({ code: matches[0].code, name: matches[0].name });
  }
  return found(chosen);
}

function medicationsToRemove(
  asked: readonly string[],
  history: MedicalHistory | null,
): Resolved<string[]> {
  const recorded = history?.medications ?? [];
  const chosen: string[] = [];
  for (const query of asked) {
    const matches = namedLike(recorded, (item) => item.drugName, query);
    if (matches.length !== 1) {
      return instead({
        error: 'medication_not_recorded',
        asked: query,
        recorded: recorded.map((item) => item.drugName),
        note: 'Ese medicamento no está en su ficha: los que tiene están en recorded. Díselo.',
      });
    }
    chosen.push(matches[0].drugName);
  }
  return found(chosen);
}

/** La medicación a sumar, sin la que ya tiene con la misma dosis y frecuencia. */
function medicationsToAdd(
  asked: readonly MedicationToAddDto[],
  history: MedicalHistory | null,
): Medication[] {
  const recorded = history?.medications ?? [];
  return asked.flatMap((entry) => {
    const before = recorded.find(
      (item) => normalizeText(item.drugName) === normalizeText(entry.drug),
    );
    const dose = entry.dose ?? before?.dose ?? undefined;
    const frequency = entry.frequency ?? before?.frequency ?? undefined;
    const same =
      before !== undefined &&
      (before.dose ?? undefined) === dose &&
      (before.frequency ?? undefined) === frequency;
    return same
      ? []
      : [
          {
            drugName: before?.drugName ?? entry.drug,
            ...(dose && { dose }),
            ...(frequency && { frequency }),
          },
        ];
  });
}

function medicationText(medication: Medication): string {
  return [medication.drugName, medication.dose, medication.frequency]
    .filter(Boolean)
    .join(' · ');
}

function conditionText(condition: Condition): string {
  return condition.notes
    ? `${condition.name}: ${condition.notes}`
    : condition.name;
}

/** La reacción a la anestesia, solo si cambia respecto de lo guardado. */
function anesthesiaChange(
  args: ProposeMedicalHistoryUpdateArgsDto,
  history: MedicalHistory | null,
  locale: ChatLocale,
): Pick<ResolvedChange, 'lines'> &
  Pick<MedicalHistoryChange, 'anesthesiaReactions'> {
  const next = args.anesthesiaReactions;
  const current = anesthesiaState(history?.anesthesiaReactions ?? null);
  if (next === undefined || (history && next === current)) {
    return { lines: [] };
  }
  const to = tr(TRI_STATE_LABEL[next], locale);
  return {
    anesthesiaReactions: next,
    lines: [
      line(
        FIELD.anesthesia,
        history ? `${tr(TRI_STATE_LABEL[current], locale)} → ${to}` : to,
        locale,
      ),
    ],
  };
}

/** El embarazo, solo si cambia respecto de lo guardado. */
function pregnancyChange(
  args: ProposeMedicalHistoryUpdateArgsDto,
  history: MedicalHistory | null,
  locale: ChatLocale,
): Pick<ResolvedChange, 'lines'> &
  Pick<MedicalHistoryChange, 'lastPeriodDate' | 'notPregnant'> {
  const recorded = history?.gestationLmpDate
    ? calendarDay(history.gestationLmpDate)
    : null;
  if (args.notPregnant && recorded) {
    return {
      notPregnant: true,
      lines: [
        line(FIELD.pregnancy, tr(PHRASE.noLongerPregnant, locale), locale),
      ],
    };
  }
  if (args.lastPeriodDate && args.lastPeriodDate !== recorded) {
    return {
      lastPeriodDate: args.lastPeriodDate,
      lines: [
        line(
          FIELD.pregnancy,
          tr(PHRASE.lastPeriod(args.lastPeriodDate), locale),
          locale,
        ),
      ],
    };
  }
  return { lines: [] };
}

@Injectable()
export class ProposeMedicalHistoryUpdateTool
  extends PatientProposalTool<ProposeMedicalHistoryUpdateArgsDto>
  implements ChatTool<ProposeMedicalHistoryUpdateArgsDto>
{
  readonly name = 'propose_medical_history_update';
  readonly description =
    'Prepara un cambio en los antecedentes médicos de un paciente. NO guarda: muestra una tarjeta y el doctor la confirma. Los antecedentes son de un catálogo (alergias, diabetes, hipertensión…): el detalle va en notes y lo que no sea del catálogo, en addOtherDiseases.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      patient: PATIENT_NAME_PARAMETER,
      addConditions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            condition: { type: 'string' },
            notes: { type: 'string', description: 'el detalle, si lo dijo' },
          },
          required: ['condition'],
          additionalProperties: false,
        },
      },
      removeConditions: { type: 'array', items: { type: 'string' } },
      addMedications: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            drug: { type: 'string' },
            dose: { type: 'string' },
            frequency: { type: 'string' },
          },
          required: ['drug'],
          additionalProperties: false,
        },
      },
      removeMedications: { type: 'array', items: { type: 'string' } },
      addOtherDiseases: { type: 'string' },
      anesthesiaReactions: { type: 'string', enum: [...TRI_STATE] },
      lastPeriodDate: {
        ...DATE_PARAMETER,
        description: 'YYYY-MM-DD, si está embarazada',
      },
      notPregnant: { type: 'boolean', description: 'true si ya no lo está' },
    },
    required: ['patient'],
    additionalProperties: false,
  };
  readonly argsDto = ProposeMedicalHistoryUpdateArgsDto;

  constructor(
    patientsService: PatientsService,
    @Inject(MedicalConditionRepository)
    private readonly conditions: IMedicalConditionRepository,
    private readonly actions: ChatActionsService,
  ) {
    super(patientsService);
  }

  protected async proposeFor(
    actor: ChatActor,
    candidate: PatientCandidate,
    args: ProposeMedicalHistoryUpdateArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    if (args.lastPeriodDate && args.notPregnant) {
      return problem(
        'invalid_pregnancy',
        'lastPeriodDate y notPregnant no van juntos: pregúntale cuál es.',
      );
    }
    const [history, catalog] = await Promise.all([
      this.patientsService.findMedicalHistory(candidate.patientId),
      this.conditions.findCatalog(),
    ]);
    const resolved = this.resolve(args, history, catalog, context.locale);
    if (!resolved.ok) return resolved.output;
    const { change, lines } = resolved.value;
    if (isEmptyChange(change)) {
      return problem(
        'nothing_to_change',
        'Su ficha ya dice eso: no hay nada que guardar. Díselo.',
      );
    }

    const { locale } = context;
    return this.actions.propose(actor, context, {
      kind: 'medical_history_update',
      patientId: candidate.patientId,
      payload: {
        patientId: candidate.patientId,
        expected: medicalHistorySignature(history),
        change,
      },
      summary: summaryOf(
        'medical_history_update',
        locale,
        [line(FIELD.patient, candidate.name, locale), ...lines],
        [tr(history ? NOTE.restUnchanged : NOTE.newMedicalHistory, locale)],
        candidate.name,
      ),
    });
  }

  private resolve(
    args: ProposeMedicalHistoryUpdateArgsDto,
    history: MedicalHistory | null,
    catalog: readonly MedicalCondition[],
    locale: ChatLocale,
  ): Resolved<ResolvedChange> {
    const added = conditionsToAdd(args.addConditions ?? [], catalog, history);
    if (!added.ok) return added;
    const removed = conditionsToRemove(args.removeConditions ?? [], history);
    if (!removed.ok) return removed;
    const droppedDrugs = medicationsToRemove(
      args.removeMedications ?? [],
      history,
    );
    if (!droppedDrugs.ok) return droppedDrugs;
    const drugs = medicationsToAdd(args.addMedications ?? [], history);
    const others = joinOtherDiseases(
      history?.otherDiseases ?? null,
      args.addOtherDiseases,
    );
    if (args.addOtherDiseases && (others?.length ?? 0) > MAX_OTHER_DISEASES) {
      return instead(
        problem(
          'other_diseases_too_long',
          'No entra en «otras enfermedades» junto con lo que ya tiene: ese texto se edita en su ficha del panel. Díselo.',
        ),
      );
    }
    const anesthesia = anesthesiaChange(args, history, locale);
    const pregnancy = pregnancyChange(args, history, locale);

    return found({
      change: {
        addConditions: added.value.map(({ code, notes }) => ({
          code,
          ...(notes && { notes }),
        })),
        removeConditions: removed.value.map((condition) => condition.code),
        addMedications: drugs,
        removeMedications: droppedDrugs.value,
        ...(args.addOtherDiseases && {
          addOtherDiseases: args.addOtherDiseases,
        }),
        ...(anesthesia.anesthesiaReactions && {
          anesthesiaReactions: anesthesia.anesthesiaReactions,
        }),
        ...(pregnancy.lastPeriodDate && {
          lastPeriodDate: pregnancy.lastPeriodDate,
        }),
        ...(pregnancy.notPregnant && { notPregnant: true }),
      },
      lines: [
        ...added.value.map((item) =>
          line(FIELD.adds, conditionText(item), locale),
        ),
        ...removed.value.map((item) => line(FIELD.removes, item.name, locale)),
        ...drugs.map((item) =>
          line(FIELD.medicationAdded, medicationText(item), locale),
        ),
        ...droppedDrugs.value.map((name) =>
          line(FIELD.medicationRemoved, name, locale),
        ),
        ...(args.addOtherDiseases
          ? [line(FIELD.otherDiseases, args.addOtherDiseases, locale)]
          : []),
        ...anesthesia.lines,
        ...pregnancy.lines,
      ],
    });
  }
}

export const DOCTOR_MEDICAL_HISTORY_TOOLS = [ProposeMedicalHistoryUpdateTool];
