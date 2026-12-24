import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { TreatmentPricesService } from '../../application/treatment-prices.service.js';
import type { TreatmentPrice } from '../../domain/TreatmentPrice.js';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard.js';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard.js';
import { Roles } from '../../../auth/infrastructure/roles.decorator.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import { UpdateTreatmentPricesDto } from './dto/update-treatment-prices.dto.js';

/** Los precios base del catálogo entero: solo los cambia el administrador. */
@Controller('admin/treatment-prices')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminTreatmentPricesController {
  constructor(private readonly prices: TreatmentPricesService) {}

  @Get()
  list(): Promise<TreatmentPrice[]> {
    return this.prices.list();
  }

  @Patch()
  update(@Body() dto: UpdateTreatmentPricesDto): Promise<TreatmentPrice[]> {
    return this.prices.update(dto.changes);
  }
}
