import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ReceiptsService,
  type ReceiptList,
} from '../../application/receipts.service.js';
import type { Receipt } from '../../domain/Receipt.js';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard.js';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard.js';
import { Roles } from '../../../auth/infrastructure/roles.decorator.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import { ListReceiptsQueryDto } from './dto/list-receipts-query.dto.js';

/**
 * El respaldo de recibos de los doctores. Solo lectura a propósito: un recibo
 * se emite al registrar el pago y nadie lo edita ni lo borra.
 */
@Controller('receipts')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles(UserRole.ODONTOLOGIST)
export class ReceiptsController {
  constructor(private readonly receiptsService: ReceiptsService) {}

  @Get()
  list(@Query() query: ListReceiptsQueryDto): Promise<ReceiptList> {
    return this.receiptsService.list({
      search: query.search,
      from: query.from,
      to: query.to,
      page: query.page,
    });
  }

  @Get(':paymentId')
  findOne(
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ): Promise<Receipt> {
    return this.receiptsService.findOne(paymentId);
  }
}
