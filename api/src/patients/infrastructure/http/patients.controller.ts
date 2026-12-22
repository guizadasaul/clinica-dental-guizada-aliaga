import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PatientsService } from '../../application/patients.service.js';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard.js';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard.js';
import { Roles } from '../../../auth/infrastructure/roles.decorator.js';
import { CurrentUser } from '../../../auth/infrastructure/CurrentUserDecorator.js';
import type { AuthenticatedUser } from '../../../auth/domain/AuthenticatedUser.js';
import { CurrentAppUser } from '../../../auth/infrastructure/CurrentAppUserDecorator.js';
import type { User } from '../../../auth/domain/User.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import type { PatientBrief } from '../../domain/PatientBrief.js';
import { CreatePatientDto } from './dto/create-patient.dto.js';
import { ListPatientsQueryDto } from './dto/list-patients-query.dto.js';
import { PatientBriefsQueryDto } from './dto/patient-briefs-query.dto.js';
import { UpdatePatientDto } from './dto/update-patient.dto.js';
import { UpdateMyContactDto } from './dto/update-my-contact.dto.js';
import { CreateMedicalHistoryDto } from './dto/create-medical-history.dto.js';
import { CreateHygieneHabitsDto } from './dto/create-hygiene-habits.dto.js';
import { CreateClinicalExamDto } from './dto/create-clinical-exam.dto.js';
import { CreateOdontogramEntriesDto } from './dto/create-odontogram-entries.dto.js';
import { CreateDentalExamDto } from './dto/create-dental-exam.dto.js';

const RECENT_LIMIT = 8;
const MAX_RECENT_LIMIT = 20;

@Controller('patients')
@UseGuards(SupabaseAuthGuard, RolesGuard)
export class PatientsController {
  constructor(private readonly patientsService: PatientsService) {}

  @Get()
  @Roles(UserRole.ODONTOLOGIST, UserRole.ADMIN)
  findAll(@Query() query: ListPatientsQueryDto) {
    return this.patientsService.findAll(query.doctorId);
  }

  /** CLI-266: ids de los pacientes que el doctor atendió hace poco, el más reciente primero. */
  @Get('recently-treated')
  @Roles(UserRole.ODONTOLOGIST)
  findRecentlyTreated(
    @CurrentAppUser() appUser: User,
    @Query('limit', new DefaultValuePipe(RECENT_LIMIT), ParseIntPipe)
    limit: number,
  ): Promise<string[]> {
    return this.patientsService.findRecentlyTreatedIds(
      appUser.id,
      Math.min(Math.max(limit, 1), MAX_RECENT_LIMIT),
    );
  }

  @Get('me')
  getMyPatient(@CurrentUser() currentUser: AuthenticatedUser) {
    return this.patientsService.findMyPatient(currentUser.uid);
  }

  /** Lugares de nacimiento, zonas y ciudades ya usados, para sugerirlos en la ficha (CLI-178). */
  @Get('field-options')
  @Roles(UserRole.ODONTOLOGIST)
  findFieldOptions() {
    return this.patientsService.findFieldOptions();
  }

  @Get('me/status')
  getMyPatientStatus(@CurrentUser() currentUser: AuthenticatedUser) {
    return this.patientsService.findMyPatientStatus(currentUser.uid);
  }

  /**
   * Historial de tratamientos del propio paciente (CLI-102). La ficha sale
   * de la sesión, nunca de un parámetro: GET /:patientId/tooth-procedures
   * sigue siendo solo para odontólogos.
   */
  @Get('me/tooth-procedures')
  @Roles(UserRole.PATIENT)
  findMyToothProcedures(@CurrentUser() currentUser: AuthenticatedUser) {
    return this.patientsService.findMyToothProcedures(currentUser.uid);
  }

  // CLI-213: "Mi perfil" — historia clínica inicial, solo lectura.
  @Get('me/clinical-record')
  @Roles(UserRole.PATIENT)
  findMyClinicalRecord(@CurrentUser() currentUser: AuthenticatedUser) {
    return this.patientsService.findMyClinicalRecord(currentUser.uid);
  }

  /** El paciente corrige su teléfono o su correo ("Mis datos"). */
  @Patch('me/contact')
  @Roles(UserRole.PATIENT)
  updateMyContact(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: UpdateMyContactDto,
  ) {
    return this.patientsService.updateMyContact(currentUser, {
      phone: dto.phone,
      email: dto.email,
    });
  }

  /**
   * Antecedentes, diagnóstico y última visita de varias fichas en una sola
   * llamada, para el Inicio del doctor: `?ids=<uuid>,<uuid>` (de 1 a 50). Las
   * fichas que no existen o están dadas de baja se omiten.
   */
  @Get('briefs')
  @Roles(UserRole.ODONTOLOGIST)
  findBriefs(@Query() query: PatientBriefsQueryDto): Promise<PatientBrief[]> {
    return this.patientsService.findBriefs(query.ids);
  }

  /** La ficha de un paciente para su página en el panel (después de las rutas fijas de arriba). */
  @Get(':id')
  @Roles(UserRole.ODONTOLOGIST, UserRole.ADMIN)
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.patientsService.findOneWithUser(id);
  }

  @Post()
  @Roles(UserRole.ODONTOLOGIST)
  @HttpCode(HttpStatus.CREATED)
  createPatient(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: CreatePatientDto,
  ) {
    return this.patientsService.createPatient(currentUser.uid, dto.userId, {
      firstName: dto.firstName,
      lastNamePaternal: dto.lastNamePaternal,
      lastNameMaternal: dto.lastNameMaternal,
      birthDate: new Date(dto.birthDate),
      birthPlace: dto.birthPlace,
      sex: dto.sex,
      occupation: dto.occupation,
      address: dto.address,
      zona: dto.zona,
      ciudad: dto.ciudad,
      phone: dto.phone,
      email: dto.email,
      emergencyContactFirstName: dto.emergencyContactFirstName,
      emergencyContactLastName: dto.emergencyContactLastName,
      emergencyContactPhone: dto.emergencyContactPhone,
      emergencyContactRelationship: dto.emergencyContactRelationship,
      consultationReason: dto.consultationReason,
      lastDentistVisit: dto.lastDentistVisit
        ? new Date(dto.lastDentistVisit)
        : undefined,
      lastVisitTreatment: dto.lastVisitTreatment,
      familyHistory: dto.familyHistory,
      documentType: dto.documentType,
      dni: dto.dni,
    });
  }

  /**
   * Baja lógica de un paciente de la lista (CLI-184): no borra nada, la ficha
   * y la cuenta quedan dadas de baja. Se identifica por users.id porque la
   * lista también trae personas sin ficha.
   */
  @Delete('users/:userId')
  @Roles(UserRole.ODONTOLOGIST)
  @HttpCode(HttpStatus.NO_CONTENT)
  async deletePatient(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    await this.patientsService.deletePatient(currentUser.uid, userId);
  }

  @Patch(':id')
  @Roles(UserRole.ODONTOLOGIST)
  updatePatient(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePatientDto,
  ) {
    return this.patientsService.updatePatient(id, {
      firstName: dto.firstName,
      lastNamePaternal: dto.lastNamePaternal,
      lastNameMaternal: dto.lastNameMaternal,
      birthDate: dto.birthDate ? new Date(dto.birthDate) : undefined,
      birthPlace: dto.birthPlace,
      sex: dto.sex,
      occupation: dto.occupation,
      address: dto.address,
      zona: dto.zona,
      ciudad: dto.ciudad,
      phone: dto.phone,
      emergencyContactFirstName: dto.emergencyContactFirstName,
      emergencyContactLastName: dto.emergencyContactLastName,
      emergencyContactPhone: dto.emergencyContactPhone,
      emergencyContactRelationship: dto.emergencyContactRelationship,
      consultationReason: dto.consultationReason,
      lastDentistVisit: dto.lastDentistVisit
        ? new Date(dto.lastDentistVisit)
        : undefined,
      lastVisitTreatment: dto.lastVisitTreatment,
      familyHistory: dto.familyHistory,
      documentType: dto.documentType,
      dni: dto.dni,
      email: dto.email,
    });
  }

  @Post(':id/medical-history')
  @Roles(UserRole.ODONTOLOGIST)
  @HttpCode(HttpStatus.OK)
  upsertMedicalHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateMedicalHistoryDto,
  ) {
    return this.patientsService.upsertMedicalHistory(id, {
      conditions: dto.conditions?.map((c) => ({
        code: c.code,
        notes: c.notes,
      })),
      otherDiseases: dto.otherDiseases,
      gestationLmpDate: dto.gestationLmpDate
        ? new Date(dto.gestationLmpDate)
        : undefined,
      anesthesiaReactions: dto.anesthesiaReactions,
      medications: dto.medications?.map((m) => ({
        drugName: m.drugName,
        dose: m.dose,
        frequency: m.frequency,
        startedAt: m.startedAt ? new Date(m.startedAt) : undefined,
      })),
    });
  }

  @Get(':id/medical-history')
  @Roles(UserRole.ODONTOLOGIST)
  findMedicalHistory(@Param('id', ParseUUIDPipe) id: string) {
    return this.patientsService.findMedicalHistory(id);
  }

  @Post(':id/hygiene-habits')
  @Roles(UserRole.ODONTOLOGIST)
  @HttpCode(HttpStatus.OK)
  upsertHygieneHabits(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateHygieneHabitsDto,
  ) {
    return this.patientsService.upsertHygieneHabits(id, {
      usesToothbrush: dto.usesToothbrush,
      brushingFrequency: dto.brushingFrequency,
      usesDentalFloss: dto.usesDentalFloss,
      usesToothpick: dto.usesToothpick,
      brushesTongue: dto.brushesTongue,
      usesMouthwash: dto.usesMouthwash,
    });
  }

  @Get(':id/hygiene-habits')
  @Roles(UserRole.ODONTOLOGIST)
  findHygieneHabits(@Param('id', ParseUUIDPipe) id: string) {
    return this.patientsService.findHygieneHabits(id);
  }

  @Post(':id/clinical-exams')
  @Roles(UserRole.ODONTOLOGIST)
  @HttpCode(HttpStatus.CREATED)
  createClinicalExam(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateClinicalExamDto,
  ) {
    return this.patientsService.createClinicalExam(id, {
      tartar: dto.tartar,
      saburra: dto.saburra,
      bacterialPlaque: dto.bacterialPlaque,
      halitosis: dto.halitosis,
      occlusion: dto.occlusion,
    });
  }

  @Get(':id/clinical-exams/latest')
  @Roles(UserRole.ODONTOLOGIST)
  findLatestClinicalExam(@Param('id', ParseUUIDPipe) id: string) {
    return this.patientsService.findLatestClinicalExam(id);
  }

  @Get(':patientId/odontogram-entries')
  @Roles(UserRole.ODONTOLOGIST)
  findOdontogramEntries(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.patientsService.findOdontogramEntries(patientId);
  }

  @Post(':patientId/odontogram-entries')
  @Roles(UserRole.ODONTOLOGIST)
  @HttpCode(HttpStatus.CREATED)
  createOdontogramEntries(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: CreateOdontogramEntriesDto,
  ) {
    return this.patientsService.createOdontogramEntries(
      patientId,
      dto.entries.map((e) => ({
        toothNumber: e.toothNumber,
        toothType: e.toothType,
        toothCondition: e.toothCondition,
        diagnosisDescription: e.diagnosisDescription,
        treatmentId: e.treatmentId,
        customPrice: e.customPrice,
        notes: e.notes,
      })),
    );
  }

  @Get(':patientId/tooth-procedures')
  @Roles(UserRole.ODONTOLOGIST)
  findToothProcedures(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.patientsService.findToothProcedures(patientId);
  }

  @Post(':patientId/dental-exams')
  @Roles(UserRole.ODONTOLOGIST)
  @HttpCode(HttpStatus.CREATED)
  createDentalExam(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: CreateDentalExamDto,
  ) {
    return this.patientsService.createDentalExam(patientId, currentUser.uid, {
      findings: dto.findings.map((f) => ({
        diagnosisCode: f.diagnosisCode,
        toothNumbers: f.toothNumbers,
        modifierValue: f.modifierValue,
        description: f.description,
        xrayRequested: f.xrayRequested,
        notes: f.notes,
      })),
      kind: dto.kind,
      changeReason: dto.changeReason,
      notes: dto.notes,
    });
  }

  @Get(':patientId/dental-exams')
  @Roles(UserRole.ODONTOLOGIST)
  findDentalExamVersions(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.patientsService.findDentalExamVersions(patientId);
  }

  // Antes de :examId — si no, Nest matchea "current" contra el param.
  @Get(':patientId/dental-exams/current')
  @Roles(UserRole.ODONTOLOGIST)
  findCurrentDentalExam(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.patientsService.findCurrentDentalExam(patientId);
  }

  @Get(':patientId/dental-exams/:examId')
  @Roles(UserRole.ODONTOLOGIST)
  findDentalExam(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('examId', ParseUUIDPipe) examId: string,
  ) {
    return this.patientsService.findDentalExam(patientId, examId);
  }
}
