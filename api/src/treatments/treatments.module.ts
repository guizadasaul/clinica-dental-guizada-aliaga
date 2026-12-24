import { Module } from '@nestjs/common';
import { TreatmentsController } from './infrastructure/http/treatments.controller';
import { AdminTreatmentPricesController } from './infrastructure/http/admin-treatment-prices.controller';
import { TreatmentsService } from './application/treatments.service';
import { TreatmentPricesService } from './application/treatment-prices.service';
import { TreatmentRepository } from './domain/TreatmentRepository';
import { PrismaTreatmentsRepository } from './infrastructure/persistence/prisma-treatments.repository';
import { AuthModule } from '../auth/auth.module';
import { ExchangeRateModule } from '../exchange-rate/exchange-rate.module';

@Module({
  imports: [AuthModule, ExchangeRateModule],
  controllers: [TreatmentsController, AdminTreatmentPricesController],
  providers: [
    TreatmentsService,
    TreatmentPricesService,
    { provide: TreatmentRepository, useClass: PrismaTreatmentsRepository },
  ],
  // TreatmentsService lo usa la tool list_services del chatbot (CLI-88).
  exports: [TreatmentRepository, TreatmentsService],
})
export class TreatmentsModule {}
