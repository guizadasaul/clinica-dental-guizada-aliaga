import { Injectable } from '@nestjs/common';
import { AppointmentsService } from '../../../appointments/application/appointments.service.js';
import type { DoctorTimeBlock } from '../../../appointments/domain/DoctorTimeBlock.js';
import { FIELD, NOTE, tr } from '../../application/action-texts.js';
import { ChatActionsService } from '../../application/chat-actions.service.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ActionProposalLine } from '../../domain/ChatAttachment.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import {
  addDays,
  clinicDate,
  clinicDayStart,
  clinicTime,
} from './clinic-time.js';
import { agendaView } from './doctor-agenda.tools.js';
import {
  DATE_PARAMETER,
  doctorIdOf,
  NOT_A_DOCTOR,
  TIME_PARAMETER,
} from './doctor-common.js';
import {
  ProposeTimeBlockArgsDto,
  TIME_BLOCK_ACTIONS,
} from './dto/doctor-proposal-args.dto.js';
import {
  found,
  instantOf,
  instead,
  isOnStep,
  line,
  plusMinutes,
  problem,
  STEP_MINUTES,
  summaryOf,
  whenLong,
  whenShort,
} from './proposal-helpers.js';
import type { Resolved } from './proposal-helpers.js';

/**
 * Propuestas sobre los horarios que el odontólogo aparta de su agenda (un
 * curso, una emergencia, vacaciones). Igual que las de citas: arman la
 * tarjeta y no guardan nada hasta que el doctor confirma.
 */
const MAX_BLOCK_DAYS = 31;
const MAX_CANDIDATES = 8;
/** La cita más larga dura 8 horas: una que empezó antes todavía puede chocar. */
const LOOKBACK_MINUTES = 8 * 60;
const DAY_MS = 24 * 60 * 60_000;
const MIDNIGHT = '00:00';

interface BlockRange {
  startsAt: Date;
  endsAt: Date;
}

/** Hasta dónde llega una reserva: si termina a medianoche, se muestra el último minuto de ese día. */
function shownEnd(endsAt: Date): Date {
  return clinicTime(endsAt) === MIDNIGHT ? plusMinutes(endsAt, -1) : endsAt;
}

function blockLines(
  range: BlockRange,
  reason: string | null | undefined,
  locale: ChatLocale,
): ActionProposalLine[] {
  return [
    line(FIELD.from, whenLong(range.startsAt, locale), locale),
    line(FIELD.until, whenLong(shownEnd(range.endsAt), locale), locale),
    ...(reason ? [line(FIELD.reason, reason, locale)] : []),
  ];
}

function rangeLabel(range: BlockRange, locale: ChatLocale): string {
  return `${whenShort(range.startsAt, locale)} – ${whenShort(shownEnd(range.endsAt), locale)}`;
}

@Injectable()
export class ProposeTimeBlockTool implements ChatTool<ProposeTimeBlockArgsDto> {
  readonly name = 'propose_time_block';
  readonly description =
    'Prepara reservar (block) o liberar (unblock) un horario de SU agenda para que no se agenden citas. NO lo guarda: muestra una tarjeta y el doctor la confirma. Sin from/to: el día entero; endDate para varios días (máx. 31).';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...TIME_BLOCK_ACTIONS] },
      date: DATE_PARAMETER,
      from: TIME_PARAMETER,
      to: TIME_PARAMETER,
      endDate: DATE_PARAMETER,
      reason: { type: 'string', maxLength: 120 },
    },
    required: ['action', 'date'],
    additionalProperties: false,
  };
  readonly argsDto = ProposeTimeBlockArgsDto;

  constructor(
    private readonly appointmentsService: AppointmentsService,
    private readonly actions: ChatActionsService,
  ) {}

  async execute(
    actor: ChatActor,
    args: ProposeTimeBlockArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    return args.action === 'block'
      ? this.proposeBlock(actor, doctorId, args, context)
      : this.proposeUnblock(actor, doctorId, args, context);
  }

  private async proposeBlock(
    actor: ChatActor,
    doctorId: string,
    args: ProposeTimeBlockArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const now = new Date();
    const range = this.rangeOf(args, now);
    if (!range.ok) return range.output;
    const { startsAt, endsAt } = range.value;
    // createTimeBlock lo vuelve a comprobar al guardar; acá se avisa antes.
    const clashes = (
      await this.appointmentsService.getAgenda({
        doctorId,
        status: 'confirmed',
        from: plusMinutes(startsAt, -LOOKBACK_MINUTES),
        to: endsAt,
      })
    ).filter(
      (a) =>
        plusMinutes(a.appointmentDatetime, a.durationMinutes).getTime() >
        startsAt.getTime(),
    );
    if (clashes.length > 0) {
      return {
        error: 'has_appointments',
        appointments: clashes
          .slice(0, MAX_CANDIDATES)
          .map((a) => agendaView(a, now)),
        note: 'Tiene citas en ese horario: hay que moverlas o cancelarlas antes de reservarlo. Muéstralas.',
      };
    }
    const { locale } = context;
    const reason = args.reason?.trim();
    return this.actions.propose(actor, context, {
      kind: 'time_block_create',
      patientId: null,
      payload: {
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        ...(reason && { reason }),
      },
      summary: summaryOf(
        'time_block_create',
        locale,
        blockLines(range.value, reason, locale),
        [tr(NOTE.block, locale)],
        rangeLabel(range.value, locale),
      ),
    });
  }

  /** Mismas reglas que createTimeBlock: de 5 en 5, futuro y hasta 31 días. */
  private rangeOf(
    args: ProposeTimeBlockArgsDto,
    now: Date,
  ): Resolved<BlockRange> {
    const lastDay = args.endDate ?? args.date;
    const startsAt = instantOf(args.date, args.from ?? MIDNIGHT);
    // Sin hora de fin: hasta el final del último día.
    const endsAt = args.to
      ? instantOf(lastDay, args.to)
      : instantOf(addDays(lastDay, 1), MIDNIGHT);
    if (!startsAt || !endsAt || !isOnStep(startsAt) || !isOnStep(endsAt)) {
      return instead(
        problem(
          'invalid_time',
          `Esa fecha u hora no existe o no es múltiplo de ${STEP_MINUTES} minutos.`,
        ),
      );
    }
    if (endsAt.getTime() <= startsAt.getTime()) {
      return instead(
        problem('invalid_range', 'El fin tiene que ser posterior al inicio.'),
      );
    }
    if (endsAt.getTime() <= now.getTime()) {
      return instead(
        problem('past_time', 'El horario a reservar tiene que ser futuro.'),
      );
    }
    if (endsAt.getTime() - startsAt.getTime() > MAX_BLOCK_DAYS * DAY_MS) {
      return instead(
        problem('too_long', 'Una reserva no puede durar más de 31 días.'),
      );
    }
    return found({ startsAt, endsAt });
  }

  private async proposeUnblock(
    actor: ChatActor,
    doctorId: string,
    args: ProposeTimeBlockArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const block = await this.findBlock(doctorId, args);
    if (!block.ok) return block.output;
    const { locale } = context;
    return this.actions.propose(actor, context, {
      kind: 'time_block_delete',
      patientId: null,
      payload: { blockId: block.value.id },
      summary: summaryOf(
        'time_block_delete',
        locale,
        blockLines(block.value, block.value.reason, locale),
        [tr(NOTE.unblock, locale)],
        rangeLabel(block.value, locale),
      ),
    });
  }

  /** La reserva de ese día; con `from`, la que cubre esa hora. */
  private async findBlock(
    doctorId: string,
    args: ProposeTimeBlockArgsDto,
  ): Promise<Resolved<DoctorTimeBlock>> {
    const dayStart = clinicDayStart(args.date);
    const blocks = await this.appointmentsService.listTimeBlocks(
      doctorId,
      dayStart,
      clinicDayStart(addDays(args.date, 1)),
    );
    const at = args.from ? instantOf(args.date, args.from) : null;
    const matches = at
      ? blocks.filter(
          (b) =>
            b.startsAt.getTime() <= at.getTime() &&
            at.getTime() < b.endsAt.getTime(),
        )
      : blocks;
    if (matches.length === 1) return found(matches[0]);
    if (matches.length === 0) {
      return instead(
        problem(
          'block_not_found',
          'No tiene un horario reservado ese día (o a esa hora). Revisa con get_my_agenda.',
        ),
      );
    }
    return instead({
      ambiguous: true,
      reservedTimes: matches.slice(0, MAX_CANDIDATES).map((b) => ({
        from: `${clinicDate(b.startsAt)} ${clinicTime(b.startsAt)}`,
        to: `${clinicDate(b.endsAt)} ${clinicTime(b.endsAt)}`,
        ...(b.reason && { reason: b.reason }),
      })),
      note: 'Tiene más de una reserva ese día: pregunta cuál y llama otra vez con from (su hora de inicio).',
    });
  }
}

export const DOCTOR_TIME_BLOCK_TOOLS = [ProposeTimeBlockTool];
