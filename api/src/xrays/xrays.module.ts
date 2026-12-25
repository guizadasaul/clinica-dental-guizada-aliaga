import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { XraysService } from './application/xrays.service';
import { XrayCleanupScheduler } from './application/xray-cleanup.scheduler';
import { XrayRepository } from './domain/XrayRepository';
import { XrayStorage } from './domain/XrayStorage';
import { XraysController } from './infrastructure/http/xrays.controller';
import { PrismaXrayRepository } from './infrastructure/persistence/prisma-xray.repository';
import { R2XrayStorage } from './infrastructure/r2/r2-xray.storage';

@Module({
  imports: [AuthModule],
  controllers: [XraysController],
  providers: [
    XraysService,
    XrayCleanupScheduler,
    { provide: XrayRepository, useClass: PrismaXrayRepository },
    { provide: XrayStorage, useClass: R2XrayStorage },
  ],
  // El asistente del doctor dice cuántas radiografías hay y de cuándo.
  exports: [XraysService],
})
export class XraysModule {}
