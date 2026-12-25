import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PatientsModule } from '../patients/patients.module';
import { ReceiptsService } from './application/receipts.service';
import { ReceiptBackfillService } from './application/receipt-backfill.service';
import { ReceiptNumberingService } from './application/receipt-numbering.service';
import { ReceiptNumberingRepository } from './domain/ReceiptNumberingRepository';
import { ReceiptRepository } from './domain/ReceiptRepository';
import { AdminReceiptNumberingController } from './infrastructure/http/admin-receipt-numbering.controller';
import { ReceiptsController } from './infrastructure/http/receipts.controller';
import { MyReceiptsController } from './infrastructure/http/my-receipts.controller';
import { PrismaReceiptNumberingRepository } from './infrastructure/persistence/prisma-receipt-numbering.repository';
import { PrismaReceiptsRepository } from './infrastructure/persistence/prisma-receipts.repository';

// Los recibos se emiten en la transacción de cada pago (receipt-writes.ts,
// llamado desde quotes/ y payments/); este módulo los lista y los muestra.
@Module({
  imports: [AuthModule, PatientsModule],
  controllers: [
    ReceiptsController,
    MyReceiptsController,
    AdminReceiptNumberingController,
  ],
  providers: [
    ReceiptsService,
    ReceiptBackfillService,
    ReceiptNumberingService,
    { provide: ReceiptRepository, useClass: PrismaReceiptsRepository },
    {
      provide: ReceiptNumberingRepository,
      useClass: PrismaReceiptNumberingRepository,
    },
  ],
  // El asistente del doctor consulta los cobros del día (get_payments_received).
  // El asistente del administrador dice el próximo número de recibo.
  exports: [ReceiptsService, ReceiptNumberingService],
})
export class ReceiptsModule {}
