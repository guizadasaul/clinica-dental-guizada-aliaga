import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard.js';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard.js';
import { Roles } from '../../../auth/infrastructure/roles.decorator.js';
import { CurrentAppUser } from '../../../auth/infrastructure/CurrentAppUserDecorator.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import type { User } from '../../../auth/domain/User.js';
import { AssistantAdminAccessService } from '../../application/assistant-admin-access.service.js';
import type { AssistantAdminAccessStatus } from '../../application/assistant-admin-access.service.js';
import { SetAssistantAdminAccessDto } from './dto/set-assistant-admin-access.dto.js';

/**
 * Permiso de administrador en el asistente, desde la ficha del doctor en el
 * panel del administrador. Solo el administrador: un doctor no se lo da a sí
 * mismo ni a otro.
 */
@Controller('admin/doctors/:id/assistant-admin-access')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminAssistantAccessController {
  constructor(private readonly access: AssistantAdminAccessService) {}

  @Get()
  status(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AssistantAdminAccessStatus> {
    return this.access.statusOfDoctor(id);
  }

  @Patch()
  set(
    @CurrentAppUser() admin: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetAssistantAdminAccessDto,
  ): Promise<AssistantAdminAccessStatus> {
    return this.access.setForDoctor(admin.id, id, dto.enabled);
  }
}
