import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Receipt } from '../domain/Receipt';
import { ReceiptRepository } from '../domain/ReceiptRepository';
import type {
  IReceiptRepository,
  ReceiptPage,
} from '../domain/ReceiptRepository';

export const RECEIPTS_PAGE_SIZE = 20;

export interface ListReceiptsInput {
  search?: string;
  /** Días de calendario en la clínica (YYYY-MM-DD), los dos incluidos. */
  from?: string;
  to?: string;
  page?: number;
}

export interface ReceiptList extends ReceiptPage {
  page: number;
  pageSize: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Medianoche de ese día en La Paz (UTC-4, sin horario de verano). */
function dayStart(date: string): Date {
  const start = new Date(`${date}T00:00:00-04:00`);
  if (Number.isNaN(start.getTime())) {
    throw new BadRequestException(`La fecha ${date} no existe`);
  }
  return start;
}

/** Los recibos guardados: solo lectura, se emiten al registrar cada pago. */
@Injectable()
export class ReceiptsService {
  constructor(
    @Inject(ReceiptRepository)
    private readonly receipts: IReceiptRepository,
  ) {}

  async list({
    search,
    from,
    to,
    page = 1,
  }: ListReceiptsInput): Promise<ReceiptList> {
    const result = await this.receipts.list(
      {
        search,
        from: from ? dayStart(from) : undefined,
        before: to ? new Date(dayStart(to).getTime() + DAY_MS) : undefined,
      },
      (page - 1) * RECEIPTS_PAGE_SIZE,
      RECEIPTS_PAGE_SIZE,
    );
    return { ...result, page, pageSize: RECEIPTS_PAGE_SIZE };
  }

  async findOne(paymentId: string): Promise<Receipt> {
    return this.orNotFound(await this.receipts.findByPaymentId(paymentId));
  }

  /** El del paciente logueado: uno ajeno da el mismo 404 que uno inexistente. */
  async findForPatient(patientId: string, paymentId: string): Promise<Receipt> {
    return this.orNotFound(
      await this.receipts.findSharedWithPatient(patientId, paymentId),
    );
  }

  private orNotFound(receipt: Receipt | null): Receipt {
    if (!receipt) {
      throw new NotFoundException('Recibo no encontrado');
    }
    return receipt;
  }
}
