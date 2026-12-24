import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { TreatmentNotInCatalogError } from '../domain/TreatmentPrice';
import type {
  TreatmentPrice,
  TreatmentPriceChange,
} from '../domain/TreatmentPrice';
import { TreatmentRepository } from '../domain/TreatmentRepository';
import type { ITreatmentRepository } from '../domain/TreatmentRepository';

/**
 * Los precios base del catálogo: los pone el administrador y valen para todos
 * los doctores. Un cambio cuenta desde el próximo presupuesto: los que ya
 * existen guardan su propio precio en cada línea.
 */
@Injectable()
export class TreatmentPricesService {
  constructor(
    @Inject(TreatmentRepository)
    private readonly treatments: ITreatmentRepository,
  ) {}

  async list(): Promise<TreatmentPrice[]> {
    const [active, consultation] = await Promise.all([
      this.treatments.findActive(),
      this.treatments.findDefaultConsultation(),
    ]);
    return active.map((t) => ({
      id: t.id,
      name: t.name,
      categoryCode: t.categoryCode,
      categoryName: t.categoryName,
      currency: t.currency,
      basePrice: t.basePrice,
      isWebConsultation: t.id === consultation?.id,
    }));
  }

  /** Guarda todos los cambios o ninguno, y devuelve la lista como quedó. */
  async update(changes: TreatmentPriceChange[]): Promise<TreatmentPrice[]> {
    try {
      await this.treatments.updatePrices(changes);
    } catch (err) {
      if (err instanceof TreatmentNotInCatalogError) {
        throw new NotFoundException(
          'Uno de los tratamientos ya no está en el catálogo. Vuelve a abrir la página.',
        );
      }
      throw err;
    }
    return this.list();
  }
}
