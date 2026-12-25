import { Injectable } from '@nestjs/common';
import { ReceiptNumberingService } from '../../../receipts/application/receipt-numbering.service.js';
import { receiptNumberLabel } from '../../../receipts/domain/receipt-number.js';
import { ReportsService } from '../../../reports/application/reports.service.js';
import type {
  CollectionsDayRow,
  CollectionsMethodRow,
} from '../../../reports/domain/CollectionsReport.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ChatTool } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import {
  INVALID_RANGE,
  seesClinic,
  NOT_ADMIN,
  REPORT_PARAMETERS,
  round2,
  validRange,
  withPanelButtons,
} from './admin-common.js';
import { daysBetween, weekdayOf } from './clinic-time.js';
import { ClinicReportArgsDto } from './dto/admin-tool-args.dto.js';
import { adminPanelLinks } from './panel-links.js';

/**
 * Cobros en detalle para el administrador: cuánto entró, por qué forma de
 * pago y cuándo. Son totales: no trae nombres de pacientes ni lo que debe
 * cada uno, que el administrador tampoco ve en su panel.
 */
const MAX_DAYS_BY_DAY = 31;

/**
 * Los pagos viejos guardaron texto libre ("efectivo", "qr"): se juntan con
 * los de ahora. Lo que no se reconoce va como «otra»: ese texto lo escribió
 * una persona y no pasa por el modelo.
 */
const METHOD_LABEL: Record<string, string> = {
  cash: 'efectivo',
  efectivo: 'efectivo',
  qr_baneco: 'QR',
  qr: 'QR',
};

function methodLabel(method: string | null): string {
  const key = method?.trim().toLowerCase();
  if (!key) return 'sin forma de pago registrada';
  return METHOD_LABEL[key] ?? 'otra forma de pago';
}

interface Total {
  payments: number;
  collectedBob: number;
}

/** Suma las filas que terminan con la misma etiqueta, en el orden en que llegan. */
function groupBy<T extends { payments: number; amount: number }>(
  rows: T[],
  labelOf: (row: T) => string,
): Map<string, Total> {
  const groups = new Map<string, Total>();
  for (const row of rows) {
    const label = labelOf(row);
    const total = groups.get(label) ?? { payments: 0, collectedBob: 0 };
    total.payments += row.payments;
    total.collectedBob = round2(total.collectedBob + row.amount);
    groups.set(label, total);
  }
  return groups;
}

function byMethod(rows: CollectionsMethodRow[]) {
  return [...groupBy(rows, (row) => methodLabel(row.method))].map(
    ([method, total]) => ({ method, ...total }),
  );
}

function byDay(rows: CollectionsDayRow[]) {
  return rows.map((row) => ({
    date: row.date,
    weekday: weekdayOf(row.date),
    payments: row.payments,
    collectedBob: round2(row.amount),
  }));
}

function byMonth(rows: CollectionsDayRow[]) {
  return [...groupBy(rows, (row) => row.date.slice(0, 7))].map(
    ([month, total]) => ({ month, ...total }),
  );
}

@Injectable()
export class GetClinicCollectionsTool implements ChatTool<ClinicReportArgsDto> {
  readonly name = 'get_clinic_collections';
  readonly description =
    'Cobros entre from y to, de la clínica o de un doctor: por forma de pago (efectivo, QR) y por día o mes, recibos y próximo número, QR sin pagar. Totales, sin pacientes.';
  readonly parameters = REPORT_PARAMETERS;
  readonly argsDto = ClinicReportArgsDto;

  constructor(
    private readonly reportsService: ReportsService,
    private readonly receiptNumbering: ReceiptNumberingService,
  ) {}

  async execute(
    actor: ChatActor,
    args: ClinicReportArgsDto,
    context?: ToolContext,
  ): Promise<unknown> {
    if (!seesClinic(actor)) return NOT_ADMIN;
    if (!validRange(args.from, args.to)) return INVALID_RANGE;
    const [report, numbering] = await Promise.all([
      this.reportsService.getCollectionsReport(args),
      this.receiptNumbering.get(),
    ]);
    // Un mes o menos se lee día por día; más, mes por mes.
    const overTime =
      daysBetween(args.from, args.to) < MAX_DAYS_BY_DAY
        ? { byDay: byDay(report.byDay) }
        : { byMonth: byMonth(report.byDay) };
    return withPanelButtons(
      {
        from: report.from,
        to: report.to,
        totals: {
          payments: report.payments,
          collectedBob: round2(report.amount),
        },
        byMethod: byMethod(report.byMethod),
        ...overTime,
        receipts: {
          issued: report.payments,
          first: report.firstReceipt,
          last: report.lastReceipt,
          next: receiptNumberLabel(numbering.nextNumber),
        },
        qr: {
          pendingNow: {
            count: report.pendingQr.count,
            amountBob: round2(report.pendingQr.amount),
          },
          unpaidInRange: report.unpaidQr,
        },
        notes: [
          'Cada pago tiene su recibo. Solo aparecen los días o meses con pagos. Cada monto se atribuye al doctor asignado al paciente, como en el reporte financiero.',
          'qr.pendingNow: QR de presupuestos que todavía se pueden pagar (vencen a los 30 minutos); no depende del rango. qr.unpaidInRange: los generados en el rango que se anularon o vencieron sin pagarse.',
          'Son totales: aquí no hay nombres de pacientes ni lo que debe cada uno.',
        ],
      },
      actor,
      context,
      (locale) => [adminPanelLinks.reports(locale)],
    );
  }
}

export const ADMIN_COLLECTION_TOOLS = [GetClinicCollectionsTool];
