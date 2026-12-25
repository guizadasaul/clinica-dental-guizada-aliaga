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
import type { WhatsappAssistantStatus } from '../../application/channel-linking.service.js';
import { WhatsappAccessService } from '../../application/whatsapp-access.service.js';
import { SetWhatsappAssistantDto } from './dto/set-whatsapp-assistant.dto.js';

/**
 * El asistente por WhatsApp de un doctor, desde su ficha en el panel del
 * administrador. Solo el administrador: un doctor no puede activárselo a sí
 * mismo ni a otro.
 */
@Controller('admin/doctors/:id/whatsapp-assistant')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminWhatsappAssistantController {
  constructor(private readonly access: WhatsappAccessService) {}

  @Get()
  status(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WhatsappAssistantStatus> {
    return this.access.statusOfDoctor(id);
  }

  @Patch()
  set(
    @CurrentAppUser() admin: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetWhatsappAssistantDto,
  ): Promise<WhatsappAssistantStatus> {
    return this.access.setForDoctor(admin.id, id, dto.enabled);
  }
}
