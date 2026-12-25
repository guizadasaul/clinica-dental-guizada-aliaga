import { Injectable } from '@nestjs/common';
import { TestimonialsService } from '../../../testimonials/application/testimonials.service.js';
import { ChatUsageService } from '../../application/chat-usage.service.js';
import type { ChatUsageRow } from '../../application/chat-usage.service.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import {
  seesClinic,
  NOT_ADMIN,
  round2,
  validRange,
  withPanelButtons,
} from './admin-common.js';
import { clinicDate } from './clinic-time.js';
import { AssistantUsageArgsDto } from './dto/admin-tool-args.dto.js';
import { adminPanelLinks } from './panel-links.js';

/**
 * Dos cosas que el administrador cuida y que no son de ningún paciente:
 * cuántos comentarios esperan su aprobación y cuánto se usa (y cuesta) este
 * asistente. En los dos casos van conteos: ni el texto de un comentario ni
 * el de una conversación pasan por el modelo.
 */
const NO_ARGS = Object;
const NO_PARAMETERS: JsonSchema = {
  type: 'object',
  properties: {},
  additionalProperties: false,
};

/** El reporte de uso cubre hasta 92 días (ChatUsageService). */
const MAX_USAGE_DAYS = 92;
const INVALID_USAGE_RANGE = {
  error: 'invalid_range',
  note: 'Rango de hasta 92 días, con from <= to.',
};

const CHANNEL_LABEL: Record<string, string> = {
  web: 'web',
  whatsapp: 'WhatsApp',
};
const ROLE_LABEL: Record<string, string> = {
  anonymous: 'visitantes',
  patient: 'pacientes',
  odontologist: 'doctores',
  admin: 'administrador',
};

@Injectable()
export class GetPendingCommentsTool implements ChatTool<object> {
  readonly name = 'get_pending_comments';
  readonly description =
    'Cuántos comentarios de pacientes esperan aprobación y desde cuándo.';
  readonly parameters = NO_PARAMETERS;
  readonly argsDto = NO_ARGS;

  constructor(private readonly testimonialsService: TestimonialsService) {}

  async execute(
    actor: ChatActor,
    _args: object,
    context?: ToolContext,
  ): Promise<unknown> {
    if (!seesClinic(actor)) return NOT_ADMIN;
    const pending = await this.testimonialsService.findPending();
    const oldest = pending
      .map((comment) => comment.createdAt.getTime())
      .reduce((min, at) => Math.min(min, at), Number.POSITIVE_INFINITY);
    return withPanelButtons(
      {
        pending: pending.length,
        waitingSince: pending.length > 0 ? clinicDate(new Date(oldest)) : null,
        note: 'Son comentarios que dejaron los pacientes y no se publican hasta que los apruebes. Lo que dice cada uno se lee en "Comentarios" del panel: aquí solo está la cantidad.',
      },
      actor,
      context,
      (locale) => [adminPanelLinks.comments(locale)],
    );
  }
}

/** Mensajes por etiqueta (canal o tipo de usuario), del más usado al menos. */
function messagesBy(
  rows: ChatUsageRow[],
  labelOf: (row: ChatUsageRow) => string,
): { label: string; messages: number }[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const label = labelOf(row);
    totals.set(label, (totals.get(label) ?? 0) + row.turns);
  }
  return [...totals]
    .map(([label, messages]) => ({ label, messages }))
    .sort((a, b) => b.messages - a.messages);
}

@Injectable()
export class GetAssistantUsageTool implements ChatTool<AssistantUsageArgsDto> {
  readonly name = 'get_assistant_usage';
  readonly description =
    'Uso de este asistente entre from y to (máx. 92 días): mensajes, personas, gasto estimado en USD, errores y pedidos denegados, por canal y tipo de usuario.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      from: { type: 'string', description: 'YYYY-MM-DD' },
      to: { type: 'string', description: 'YYYY-MM-DD inclusive' },
    },
    required: ['from', 'to'],
    additionalProperties: false,
  };
  readonly argsDto = AssistantUsageArgsDto;

  constructor(private readonly usageService: ChatUsageService) {}

  async execute(
    actor: ChatActor,
    args: AssistantUsageArgsDto,
  ): Promise<unknown> {
    if (!seesClinic(actor)) return NOT_ADMIN;
    if (!validRange(args.from, args.to, MAX_USAGE_DAYS)) {
      return INVALID_USAGE_RANGE;
    }
    const report = await this.usageService.getUsage(args.from, args.to);
    return {
      from: report.from,
      to: report.to,
      totals: {
        messages: report.totals.turns,
        people: report.totals.users,
        estimatedCostUsd: round2(report.totals.estimatedCostUsd),
        errors: report.totals.errors,
        deniedRequests: report.totals.deniedTools,
      },
      byChannel: messagesBy(
        report.rows,
        (row) => CHANNEL_LABEL[row.channel] ?? row.channel,
      ).map(({ label, messages }) => ({ channel: label, messages })),
      byUser: messagesBy(
        report.rows,
        (row) => ROLE_LABEL[row.role] ?? row.role,
      ).map(({ label, messages }) => ({ who: label, messages })),
      notes: [
        ...report.notes,
        'El gasto está en dólares (USD), no en Bs. people: cada persona con cuenta una vez, más cada conversación de un visitante. deniedRequests: veces que el asistente intentó consultar algo que esa persona no tenía permitido y el sistema lo negó.',
        'Son conteos: lo que se escribió en cada conversación no está aquí.',
      ],
    };
  }
}

export const ADMIN_INSIGHT_TOOLS = [
  GetPendingCommentsTool,
  GetAssistantUsageTool,
];
