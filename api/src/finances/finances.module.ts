import { Module } from '@nestjs/common';
import { FinancesController } from './infrastructure/http/finances.controller';
import { MyQrChargesController } from './infrastructure/http/my-qr-charges.controller';
import { FinancesService } from './application/finances.service';
import { QrChargeReconciler } from './application/qr-charge-reconciler.service';
import { FinancesReadRepository } from './domain/FinancesReadRepository';
import { PrismaFinancesReadRepository } from './infrastructure/persistence/prisma-finances-read.repository';
import { AuthModule } from '../auth/auth.module';
import { QuotesModule } from '../quotes/quotes.module';
import { BanecoModule } from '../payments/baneco.module';
import { PatientsModule } from '../patients/patients.module';
import { NotificationsCoreModule } from '../notifications/notifications-core.module';

@Module({
  imports: [
    NotificationsCoreModule,
    AuthModule,
    QuotesModule,
    BanecoModule,
    PatientsModule,
  ],
  controllers: [FinancesController, MyQrChargesController],
  providers: [
    FinancesService,
    QrChargeReconciler,
    {
      provide: FinancesReadRepository,
      useClass: PrismaFinancesReadRepository,
    },
  ],
  // CLI-220: el webhook de BANECO (PaymentsModule) también concilia los QR de presupuestos.
  // FinancesService: lo usan las tools del chatbot (CLI-234).
  exports: [QrChargeReconciler, FinancesService],
})
export class FinancesModule {}
