import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { QuoteRepository } from '../domain/QuoteRepository';
import type { IQuoteRepository } from '../domain/QuoteRepository';
import type { Quote } from '../domain/Quote';
import { PaymentMethod } from '../domain/PaymentMethod';
import { TreatmentRepository } from '../../treatments/domain/TreatmentRepository';
import type { ITreatmentRepository } from '../../treatments/domain/TreatmentRepository';
import {
  assertTeethMatchApplicationType,
  InvalidApplicationTypeError,
  typeAllowsQuantity,
} from '../../treatments/domain/TreatmentApplicationType';
import { PatientRepository } from '../../patients/domain/PatientRepository';
import type { IPatientRepository } from '../../patients/domain/PatientRepository';
import { ExchangeRateProvider } from '../../exchange-rate/domain/ExchangeRateProvider';
import type { ExchangeRateProvider as IExchangeRateProvider } from '../../exchange-rate/domain/ExchangeRateProvider';
import { buildQuoteLine, priceInBob } from './quote-pricing';
import { chargedLines, type LineToCharge } from './charged-lines';
import { NotificationEvents } from '../../notifications/application/notification-events.service';

interface AddQuoteItemInput {
  treatmentId: string;
  toothNumbers?: number[];
  customPrice?: number;
  quantity?: number;
}

interface AddPaymentInput {
  /** CLI-261: los tratamientos que se pagan, enteros o en parte. */
  lines: LineToCharge[];
  paymentMethod?: string;
  notes?: string;
  /** El doctor que lo cobró: su nombre va en el recibo. */
  collectedByName?: string | null;
}

@Injectable()
export class QuotesService {
  constructor(
    @Inject(QuoteRepository)
    private readonly quoteRepo: IQuoteRepository,
    @Inject(TreatmentRepository)
    private readonly treatmentRepo: ITreatmentRepository,
    @Inject(PatientRepository)
    private readonly patientRepo: IPatientRepository,
    @Inject(ExchangeRateProvider)
    private readonly exchangeRateProvider: IExchangeRateProvider,
    private readonly notificationEvents: NotificationEvents,
  ) {}

  async createForPatient(patientId: string, notes?: string): Promise<Quote> {
    await this.requirePatient(patientId);
    // Solo después de terminar el diagnóstico (CLI-189).
    if (!(await this.patientRepo.findCurrentDentalExam(patientId))) {
      throw new ConflictException(
        'Primero termina el diagnóstico del paciente.',
      );
    }
    return this.quoteRepo.createForPatient(patientId, notes ?? null);
  }

  async findByPatient(patientId: string): Promise<Quote[]> {
    await this.requirePatient(patientId);
    return this.quoteRepo.findByPatient(patientId);
  }

  async findById(quoteId: string): Promise<Quote> {
    const quote = await this.quoteRepo.findById(quoteId);
    if (!quote) {
      throw new NotFoundException(
        `Presupuesto con id ${quoteId} no encontrado`,
      );
    }
    return quote;
  }

  async addItem(quoteId: string, data: AddQuoteItemInput): Promise<Quote> {
    const quote = await this.quoteRepo.findById(quoteId);
    if (!quote) {
      throw new NotFoundException(
        `Presupuesto con id ${quoteId} no encontrado`,
      );
    }
    const treatment = await this.treatmentRepo.findById(data.treatmentId);
    if (!treatment) {
      throw new NotFoundException(
        `Tratamiento con id ${data.treatmentId} no encontrado`,
      );
    }

    const toothNumbers = data.toothNumbers ?? [];
    try {
      assertTeethMatchApplicationType(treatment.applicationType, toothNumbers);
    } catch (error: unknown) {
      if (error instanceof InvalidApplicationTypeError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    const quantity = data.quantity ?? 1;
    if (quantity > 1 && !typeAllowsQuantity(treatment.applicationType)) {
      throw new BadRequestException(
        'Solo los tratamientos sin dientes ni arcadas admiten cantidad mayor a 1',
      );
    }

    const price = await priceInBob(
      data.customPrice ?? treatment.basePrice,
      treatment.currency,
      this.exchangeRateProvider,
    );
    const line = buildQuoteLine(
      treatment.applicationType,
      toothNumbers,
      treatment.id,
      price.amount,
      quantity,
      treatment.currency,
      price.exchangeRate,
    );
    return line.kind === 'group'
      ? this.quoteRepo.addItemGroup(quoteId, line.group)
      : this.quoteRepo.addItems(quoteId, line.rows);
  }

  async addPayment(quoteId: string, data: AddPaymentInput): Promise<Quote> {
    const quote = await this.quoteRepo.findById(quoteId);
    if (!quote) {
      throw new NotFoundException(
        `Presupuesto con id ${quoteId} no encontrado`,
      );
    }
    const { lines, amount } = chargedLines(quote, data.lines);
    return this.quoteRepo.addPayment(quoteId, {
      amount,
      paymentMethod: data.paymentMethod ?? PaymentMethod.CASH,
      notes: data.notes ?? null,
      lines,
      collectedByName: data.collectedByName ?? null,
    });
  }

  /** Lo que ve el paciente: solo presupuestos compartidos (CLI-156). */
  async findSharedByPatient(patientId: string): Promise<Quote[]> {
    return this.quoteRepo.findSharedByPatient(patientId);
  }

  /** "Guardar y compartir" (CLI-156): desde acá el paciente lo ve. */
  async share(quoteId: string): Promise<Quote> {
    const quote = await this.quoteRepo.findById(quoteId);
    if (!quote) {
      throw new NotFoundException(
        `Presupuesto con id ${quoteId} no encontrado`,
      );
    }
    if (quote.items.length === 0) {
      throw new BadRequestException(
        'No se puede compartir un presupuesto sin tratamientos',
      );
    }
    const shared = await this.quoteRepo.share(quoteId);
    // Aviso push al paciente solo la primera vez: volver a guardar y
    // compartir después de editar no es un presupuesto nuevo.
    if (!quote.sharedAt) {
      void this.notificationEvents.quoteShared(quoteId);
    }
    return shared;
  }

  async removeItem(quoteId: string, itemId: string): Promise<Quote> {
    // CLI-226: lo que ya se realizó se debe — no se quita del presupuesto.
    const current = await this.quoteRepo.findById(quoteId);
    const target = current?.items.find((i) => i.id === itemId);
    if (target) {
      const lineKey = target.applicationGroupId ?? target.id;
      const line = current?.lines.find((l) => l.key === lineKey);
      if (line?.performedAt) {
        throw new ConflictException(
          'Este tratamiento ya se realizó: no se puede quitar del presupuesto.',
        );
      }
    }
    const quote = await this.quoteRepo.removeItemGroup(quoteId, itemId);
    if (!quote) {
      throw new NotFoundException(
        `Línea de presupuesto con id ${itemId} no encontrada`,
      );
    }
    return quote;
  }

  private async requirePatient(patientId: string): Promise<void> {
    const patient = await this.patientRepo.findPatientById(patientId);
    if (!patient) {
      throw new NotFoundException(`Paciente con id ${patientId} no encontrado`);
    }
  }
}
