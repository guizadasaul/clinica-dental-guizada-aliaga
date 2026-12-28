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
  UseGuards,
} from '@nestjs/common';
import { QuotesService } from '../../application/quotes.service.js';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard.js';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard.js';
import { Roles } from '../../../auth/infrastructure/roles.decorator.js';
import { CurrentAppUser } from '../../../auth/infrastructure/CurrentAppUserDecorator.js';
import type { User } from '../../../auth/domain/User.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import { AddQuoteItemDto } from './dto/add-quote-item.dto.js';
import { AddPaymentDto } from './dto/add-payment.dto.js';
import { linesToCharge } from './dto/charge-lines.dto.js';

@Controller('quotes')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles(UserRole.ODONTOLOGIST)
export class QuotesController {
  constructor(private readonly quotesService: QuotesService) {}

  @Get(':id')
  findById(@Param('id', ParseUUIDPipe) id: string) {
    return this.quotesService.findById(id);
  }

  @Post(':id/items')
  @HttpCode(HttpStatus.CREATED)
  addItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddQuoteItemDto,
  ) {
    return this.quotesService.addItem(id, {
      treatmentId: dto.treatmentId,
      toothNumbers: dto.toothNumbers,
      customPrice: dto.customPrice,
      quantity: dto.quantity,
    });
  }

  @Post(':id/share')
  share(@Param('id', ParseUUIDPipe) id: string) {
    return this.quotesService.share(id);
  }

  @Delete(':id/items/:itemId')
  removeItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.quotesService.removeItem(id, itemId);
  }

  @Post(':id/payments')
  @HttpCode(HttpStatus.CREATED)
  addPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentAppUser() appUser: User,
    @Body() dto: AddPaymentDto,
  ) {
    return this.quotesService.addPayment(id, {
      lines: linesToCharge(dto),
      paymentMethod: dto.paymentMethod,
      notes: dto.notes,
      collectedByName: appUser.displayName,
    });
  }
}
