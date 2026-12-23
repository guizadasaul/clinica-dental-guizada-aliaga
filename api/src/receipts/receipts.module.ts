import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PatientsModule } from '../patients/patients.module';
import { ReceiptsService } from './application/receipts.service';
import { ReceiptBackfillService } from './application/receipt-backfill.service';
import { ReceiptRepository } from './domain/ReceiptRepository';
import { ReceiptsController } from './infrastructure/http/receipts.controller';
import { MyReceiptsController } from './infrastructure/http/my-receipts.controller';
import { PrismaReceiptsRepository } from './infrastructure/persistence/prisma-receipts.repository';

// Los recibos se emiten en la transacción de cada pago (receipt-writes.ts,
// llamado desde quotes/ y payments/); este módulo los lista y los muestra.
@Module({
  imports: [AuthModule, PatientsModule],
  controllers: [ReceiptsController, MyReceiptsController],
  providers: [
    ReceiptsService,
    ReceiptBackfillService,
    { provide: ReceiptRepository, useClass: PrismaReceiptsRepository },
  ],
})
export class ReceiptsModule {}
