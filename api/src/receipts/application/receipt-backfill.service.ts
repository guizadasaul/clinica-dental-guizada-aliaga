import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ReceiptRepository } from '../domain/ReceiptRepository';
import type { IReceiptRepository } from '../domain/ReceiptRepository';

/**
 * Al arrancar, crea los recibos de los pagos que no lo tienen: los anteriores
 * a esta función y los que haya registrado la versión vieja de la API mientras
 * se desplegaba la nueva. No demora el arranque y se puede repetir sin
 * duplicar. El log lleva solo cantidades, nunca datos de pacientes.
 * RECEIPT_BACKFILL=off lo apaga (los e2e comparten la base entre suites).
 */
@Injectable()
export class ReceiptBackfillService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReceiptBackfillService.name);

  constructor(
    @Inject(ReceiptRepository)
    private readonly receipts: IReceiptRepository,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.RECEIPT_BACKFILL !== 'off') {
      void this.run();
    }
  }

  /** Devuelve cuántos creó. Un presupuesto con error no frena a los demás. */
  async run(): Promise<number> {
    let issued = 0;
    let failed = 0;
    try {
      for (const quoteId of await this.receipts.findQuotesMissingReceipts()) {
        try {
          issued += await this.receipts.issueMissing(quoteId);
        } catch (error) {
          failed += 1;
          this.logger.warn(
            `No se pudieron crear los recibos del presupuesto ${quoteId}`,
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        'No se pudieron buscar los pagos sin recibo',
        error instanceof Error ? error.message : String(error),
      );
    }
    if (issued > 0 || failed > 0) {
      this.logger.log(
        `Recibos de pagos anteriores: ${issued} creados, ${failed} presupuestos con error`,
      );
    }
    return issued;
  }
}
