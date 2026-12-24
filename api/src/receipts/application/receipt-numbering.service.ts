import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { receiptNumberLabel } from '../domain/receipt-number';
import { ReceiptNumberTakenError } from '../domain/ReceiptNumberTakenError';
import { ReceiptNumberingRepository } from '../domain/ReceiptNumberingRepository';
import type {
  IReceiptNumberingRepository,
  ReceiptNumbering,
} from '../domain/ReceiptNumberingRepository';

/** Desde qué número siguen los recibos: lo elige el administrador. */
@Injectable()
export class ReceiptNumberingService {
  constructor(
    @Inject(ReceiptNumberingRepository)
    private readonly numbering: IReceiptNumberingRepository,
  ) {}

  get(): Promise<ReceiptNumbering> {
    return this.numbering.get();
  }

  async setNext(nextNumber: number): Promise<ReceiptNumbering> {
    try {
      await this.numbering.setNext(nextNumber);
    } catch (err) {
      if (!(err instanceof ReceiptNumberTakenError)) {
        throw err;
      }
      const free = await this.numbering.firstFreeFrom(nextNumber);
      throw new ConflictException(
        `El recibo ${receiptNumberLabel(nextNumber)} ya existe. El siguiente número libre es ${free}.`,
      );
    }
    return this.numbering.get();
  }
}
