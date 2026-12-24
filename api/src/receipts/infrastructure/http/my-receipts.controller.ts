import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ReceiptsService } from '../../application/receipts.service.js';
import type { Receipt } from '../../domain/Receipt.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard.js';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard.js';
import { Roles } from '../../../auth/infrastructure/roles.decorator.js';
import { CurrentUser } from '../../../auth/infrastructure/CurrentUserDecorator.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import type { AuthenticatedUser } from '../../../auth/domain/AuthenticatedUser.js';

/** El recibo de un pago propio. El paciente sale siempre de la sesión. */
@Controller('patients/me/receipts')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles(UserRole.PATIENT)
export class MyReceiptsController {
  constructor(
    private readonly patientsService: PatientsService,
    private readonly receiptsService: ReceiptsService,
  ) {}

  @Get(':paymentId')
  async findOne(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ): Promise<Receipt> {
    const patient = await this.patientsService.findMyPatient(currentUser.uid);
    return this.receiptsService.findForPatient(patient.id, paymentId);
  }
}
