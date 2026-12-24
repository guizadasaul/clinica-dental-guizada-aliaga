import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ReceiptNumberingService } from '../../application/receipt-numbering.service.js';
import type { ReceiptNumbering } from '../../domain/ReceiptNumberingRepository.js';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard.js';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard.js';
import { Roles } from '../../../auth/infrastructure/roles.decorator.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import { SetNextReceiptNumberDto } from './dto/set-next-receipt-number.dto.js';

/** El número del próximo recibo, para seguir la numeración de los de papel. */
@Controller('admin/receipt-numbering')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminReceiptNumberingController {
  constructor(private readonly numbering: ReceiptNumberingService) {}

  @Get()
  get(): Promise<ReceiptNumbering> {
    return this.numbering.get();
  }

  @Put()
  setNext(@Body() dto: SetNextReceiptNumberDto): Promise<ReceiptNumbering> {
    return this.numbering.setNext(dto.nextNumber);
  }
}
