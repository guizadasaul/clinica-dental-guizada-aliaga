import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { XraysService } from '../../application/xrays.service.js';
import type {
  PatientXrays,
  XrayUploadTicket,
  XrayView,
} from '../../application/xray-view.js';
import type { XrayDetails } from '../../domain/XrayRepository.js';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard.js';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard.js';
import { Roles } from '../../../auth/infrastructure/roles.decorator.js';
import { CurrentAppUser } from '../../../auth/infrastructure/CurrentAppUserDecorator.js';
import type { User } from '../../../auth/domain/User.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import { StartXrayUploadsDto } from './dto/start-xray-uploads.dto.js';
import { XrayDetailsDto } from './dto/xray-details.dto.js';

function toDetails(dto: XrayDetailsDto): XrayDetails {
  return {
    takenDate: new Date(dto.takenDate),
    toothNumbers: dto.toothNumbers,
    notes: dto.notes ?? null,
  };
}

/** Radiografías de la ficha: solo para odontólogos, el paciente no las ve. */
@Controller('patients/:patientId/xrays')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles(UserRole.ODONTOLOGIST)
export class XraysController {
  constructor(private readonly xraysService: XraysService) {}

  /** Las radiografías con sus enlaces temporales, y las pedidas que faltan. */
  @Get()
  findByPatient(
    @Param('patientId', ParseUUIDPipe) patientId: string,
  ): Promise<PatientXrays> {
    return this.xraysService.findByPatient(patientId);
  }

  /** Paso 1 de subir: a dónde manda el navegador cada archivo. */
  @Post('uploads')
  @HttpCode(HttpStatus.CREATED)
  startUploads(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @CurrentAppUser() appUser: User,
    @Body() dto: StartXrayUploadsDto,
  ): Promise<XrayUploadTicket[]> {
    return this.xraysService.startUploads(patientId, appUser.id, dto.files);
  }

  /** Paso 2: el archivo ya está en R2; se comprueba y se guarda con sus datos. */
  @Post(':xrayId/complete')
  @HttpCode(HttpStatus.OK)
  complete(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('xrayId', ParseUUIDPipe) xrayId: string,
    @Body() dto: XrayDetailsDto,
  ): Promise<XrayView> {
    return this.xraysService.completeUpload(patientId, xrayId, toDetails(dto));
  }

  @Put(':xrayId')
  update(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('xrayId', ParseUUIDPipe) xrayId: string,
    @Body() dto: XrayDetailsDto,
  ): Promise<XrayView> {
    return this.xraysService.updateDetails(patientId, xrayId, toDetails(dto));
  }

  @Delete(':xrayId')
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('xrayId', ParseUUIDPipe) xrayId: string,
    @CurrentAppUser() appUser: User,
  ): Promise<void> {
    return this.xraysService.delete(patientId, xrayId, appUser.id);
  }

  /** "Deshacer" después de eliminar. */
  @Post(':xrayId/restore')
  @HttpCode(HttpStatus.OK)
  restore(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('xrayId', ParseUUIDPipe) xrayId: string,
  ): Promise<XrayView> {
    return this.xraysService.restore(patientId, xrayId);
  }
}
