import { Module } from '@nestjs/common';
import { AppointmentsController } from './infrastructure/http/appointments.controller';
import { DoctorAppointmentsController } from './infrastructure/http/doctor-appointments.controller';
import { AppointmentsService } from './application/appointments.service';
import { AppointmentRepository } from './domain/AppointmentRepository';
import { PrismaAppointmentsRepository } from './infrastructure/persistence/prisma-appointments.repository';
import { DoctorTimeBlockRepository } from './domain/DoctorTimeBlockRepository';
import { PrismaDoctorTimeBlocksRepository } from './infrastructure/persistence/prisma-doctor-time-blocks.repository';
import { AuthModule } from '../auth/auth.module';
import { TreatmentsModule } from '../treatments/treatments.module';
import { DoctorsModule } from '../doctors/doctors.module';
import { NotificationsCoreModule } from '../notifications/notifications-core.module';

@Module({
  imports: [
    NotificationsCoreModule,
    AuthModule,
    TreatmentsModule,
    DoctorsModule,
  ],
  controllers: [AppointmentsController, DoctorAppointmentsController],
  providers: [
    AppointmentsService,
    { provide: AppointmentRepository, useClass: PrismaAppointmentsRepository },
    {
      provide: DoctorTimeBlockRepository,
      useClass: PrismaDoctorTimeBlocksRepository,
    },
  ],
  exports: [AppointmentsService, AppointmentRepository],
})
export class AppointmentsModule {}
