import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AppointmentsService } from '../../application/appointments.service.js';
import { AppointmentWithPatient } from '../../domain/AppointmentWithPatient.js';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard.js';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard.js';
import { Roles } from '../../../auth/infrastructure/roles.decorator.js';
import { CurrentAppUser } from '../../../auth/infrastructure/CurrentAppUserDecorator.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import type { User } from '../../../auth/domain/User.js';
import type { DoctorScheduleBlock } from '../../../doctors/domain/DoctorScheduleRepository.js';
import { ListAppointmentsQueryDto } from './dto/list-appointments-query.dto.js';
import { CreateDoctorAppointmentDto } from './dto/create-doctor-appointment.dto.js';
import { LinkAppointmentPatientDto } from './dto/link-appointment-patient.dto.js';
import { RescheduleDoctorAppointmentDto } from './dto/reschedule-doctor-appointment.dto.js';
import { CancelDoctorAppointmentDto } from './dto/cancel-doctor-appointment.dto.js';
import { CreateTimeBlockDto } from './dto/create-time-block.dto.js';
import { ListTimeBlocksQueryDto } from './dto/list-time-blocks-query.dto.js';
import type { DoctorTimeBlock } from '../../domain/DoctorTimeBlock.js';
import { CLINIC_UTC_OFFSET } from '../../domain/ClinicSchedule.js';

// Las fechas del query son días de la clínica (Bolivia), no de UTC: con
// medianoche UTC la semana lunes→lunes cortaba el domingo a las 20:00 y las
// citas de 20:00 a 24:00 de ese día no aparecían en ninguna semana (CLI-148).
function clinicMidnight(date: string): Date {
  return new Date(`${date}T00:00:00${CLINIC_UTC_OFFSET}`);
}

// Agenda del doctor — distinto del AppointmentsController público (mismo
// prefijo /appointments pero otras rutas, con guard y solo para odontólogos
// y, desde CLI-64, admin en modo solo lectura sobre la agenda de cualquier doctor).
@Controller('appointments')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles(UserRole.ODONTOLOGIST, UserRole.ADMIN)
export class DoctorAppointmentsController {
  constructor(private readonly appointmentsService: AppointmentsService) {}

  @Get()
  findForAgenda(
    @CurrentAppUser() appUser: User,
    @Query() query: ListAppointmentsQueryDto,
  ): Promise<AppointmentWithPatient[]> {
    // CLI-110: la agenda común (scope=all) no filtra por doctor — coherente
    // con que cualquier odontólogo ya ve a todos los pacientes (CLI-58).
    // CLI-64: si no, solo un ADMIN puede pedir la agenda de otro doctor vía
    // doctorId; un odontólogo lo manda o no, siempre ve la propia.
    let doctorId: string | undefined;
    if (query.scope !== 'all') {
      doctorId =
        appUser.role === UserRole.ADMIN && query.doctorId
          ? query.doctorId
          : appUser.id;
    }

    return this.appointmentsService.getAgenda({
      doctorId,
      status: query.status,
      from: query.from ? clinicMidnight(query.from) : undefined,
      to: query.to ? clinicMidnight(query.to) : undefined,
    });
  }

  // CLI-148: agendar es solo del doctor dueño de la agenda — el admin sigue
  // en solo lectura (CLI-64). El doctor sale del token, nunca del body.
  @Post('doctor')
  @Roles(UserRole.ODONTOLOGIST)
  createByDoctor(
    @CurrentAppUser() appUser: User,
    @Body() dto: CreateDoctorAppointmentDto,
  ): Promise<AppointmentWithPatient> {
    return this.appointmentsService.createByDoctor(appUser.id, dto);
  }

  @Get('doctor/:id')
  @Roles(UserRole.ODONTOLOGIST)
  findOwn(
    @CurrentAppUser() appUser: User,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AppointmentWithPatient> {
    return this.appointmentsService.findOwnAppointment(appUser.id, id);
  }

  // La persona a la que se le dio hora sin ficha ya la tiene: la cita pasa a
  // ser de ese paciente.
  @Post('doctor/:id/patient')
  @HttpCode(200)
  @Roles(UserRole.ODONTOLOGIST)
  linkPatient(
    @CurrentAppUser() appUser: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkAppointmentPatientDto,
  ): Promise<AppointmentWithPatient> {
    return this.appointmentsService.linkPatient(appUser.id, id, dto.patientId);
  }

  // CLI-149: reprogramar/cancelar solo citas propias — una de otro doctor
  // da 404, igual que una inexistente.
  @Patch('doctor/:id')
  @Roles(UserRole.ODONTOLOGIST)
  rescheduleByDoctor(
    @CurrentAppUser() appUser: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleDoctorAppointmentDto,
  ): Promise<AppointmentWithPatient> {
    return this.appointmentsService.rescheduleByDoctor(appUser.id, id, dto);
  }

  @Post('doctor/:id/cancel')
  @HttpCode(200)
  @Roles(UserRole.ODONTOLOGIST)
  cancelByDoctor(
    @CurrentAppUser() appUser: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelDoctorAppointmentDto,
  ): Promise<AppointmentWithPatient> {
    return this.appointmentsService.cancelByDoctor(appUser.id, id, dto.reason);
  }

  // CLI-208: "No asistió" — solo citas propias que ya pasaron.
  @Post('doctor/:id/no-show')
  @HttpCode(200)
  @Roles(UserRole.ODONTOLOGIST)
  markNoShow(
    @CurrentAppUser() appUser: User,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AppointmentWithPatient> {
    return this.appointmentsService.markNoShow(appUser.id, id);
  }

  @Delete('doctor/:id/no-show')
  @Roles(UserRole.ODONTOLOGIST)
  undoNoShow(
    @CurrentAppUser() appUser: User,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AppointmentWithPatient> {
    return this.appointmentsService.undoNoShow(appUser.id, id);
  }

  // CLI-195: horarios que el doctor aparta de su agenda. Siempre los propios:
  // el doctor sale del token y uno ajeno da 404 al quitarlo.
  @Post('blocks')
  @Roles(UserRole.ODONTOLOGIST)
  createTimeBlock(
    @CurrentAppUser() appUser: User,
    @Body() dto: CreateTimeBlockDto,
  ): Promise<DoctorTimeBlock> {
    return this.appointmentsService.createTimeBlock(appUser.id, dto);
  }

  @Get('blocks')
  @Roles(UserRole.ODONTOLOGIST)
  listTimeBlocks(
    @CurrentAppUser() appUser: User,
    @Query() query: ListTimeBlocksQueryDto,
  ): Promise<DoctorTimeBlock[]> {
    return this.appointmentsService.listTimeBlocks(
      appUser.id,
      clinicMidnight(query.from),
      clinicMidnight(query.to),
    );
  }

  @Delete('blocks/:id')
  @HttpCode(204)
  @Roles(UserRole.ODONTOLOGIST)
  async deleteTimeBlock(
    @CurrentAppUser() appUser: User,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.appointmentsService.deleteTimeBlock(appUser.id, id);
  }

  /** CLI-148: horario de atención propio, para marcar en la agenda lo que queda fuera. */
  @Get('my-schedule')
  @Roles(UserRole.ODONTOLOGIST)
  getMySchedule(
    @CurrentAppUser() appUser: User,
  ): Promise<DoctorScheduleBlock[]> {
    return this.appointmentsService.getDoctorSchedule(appUser.id);
  }
}
