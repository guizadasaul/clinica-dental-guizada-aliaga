import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.config';
import {
  PaymentGateway,
  QrStatus,
  type QrStatusResult,
} from '../src/payments/domain/PaymentGateway';
import { BookingPaymentSettler } from '../src/payments/application/booking-payment-settler.service';
import { LATE_PAYMENT_WITHOUT_SLOT_NOTE } from '../src/payments/domain/BookingConfirmationRepository';
import {
  AppointmentRepository,
  type IAppointmentRepository,
} from '../src/appointments/domain/AppointmentRepository';
import { SlotUnavailableError } from '../src/appointments/domain/AppointmentRepository';
import { PrismaService } from '../src/shared/prisma/prisma.service';

/**
 * Ningún pago QR de una reserva web queda suelto: el que llega con el hold
 * vencido, o con la reserva ya marcada vencida, se registra igual (paciente,
 * consulta y pago en su presupuesto), y un hold con QR solo libera su horario
 * cuando BANECO confirma que ya no se puede pagar.
 */

const DOMAIN = '@e2e-qr-sueltos.test';
const CATEGORY_CODE = 'e2e_qr_sueltos';
const TREATMENT_CODE = 'e2e_qr_sueltos_consulta';

/** BANECO de mentira: solo conoce los QR de esta suite (el resto, error). */
class FakeGateway {
  readonly statuses = new Map<string, QrStatusResult>();
  readonly cancelled: string[] = [];

  generateQr(): Promise<never> {
    return Promise.reject(new Error('no se usa en esta suite'));
  }

  getQrStatus(qrId: string): Promise<QrStatusResult> {
    const status = this.statuses.get(qrId);
    return status
      ? Promise.resolve(status)
      : Promise.reject(new Error(`QR desconocido: ${qrId}`));
  }

  cancelQr(qrId: string): Promise<void> {
    if (!this.statuses.has(qrId)) {
      return Promise.reject(new Error(`QR desconocido: ${qrId}`));
    }
    this.cancelled.push(qrId);
    this.statuses.set(qrId, { status: QrStatus.CANCELLED, payment: null });
    return Promise.resolve();
  }
}

const paidAt = new Date(Date.now() - 30_000);
const PAID: QrStatusResult = {
  status: QrStatus.PAID,
  payment: {
    qrId: 'x',
    transactionId: 'x',
    amount: 50,
    currency: 'BOB',
    paidAt,
    senderName: null,
  },
};
const PENDING: QrStatusResult = { status: QrStatus.PENDING, payment: null };

describe('Pagos QR de reservas web sin pagos sueltos (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let settler: BookingPaymentSettler;
  let appointmentRepo: IAppointmentRepository;
  const gateway = new FakeGateway();
  let doctorId: string;
  let treatmentId: string;
  /** Cada reserva va a su propia hora: el horario activo es único por doctor. */
  let bookingCount = 0;

  const fromSuite = { users: { email: { endsWith: DOMAIN } } };

  async function cleanup(): Promise<void> {
    await prisma.appointments.deleteMany({
      where: {
        OR: [
          { guest_email: { endsWith: DOMAIN } },
          { patients: fromSuite },
          { doctor_id: doctorId ?? randomUUID() },
        ],
      },
    });
    const quotes = { patients: fromSuite };
    await prisma.payments.deleteMany({ where: { quotes } });
    await prisma.quote_items.deleteMany({ where: { quotes } });
    await prisma.quotes.deleteMany({ where: quotes });
    await prisma.treatments.deleteMany({ where: { code: TREATMENT_CODE } });
    await prisma.treatment_categories.deleteMany({
      where: { code: CATEGORY_CODE },
    });
    await prisma.patients.deleteMany({ where: fromSuite });
    await prisma.users.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  }

  /** Una reserva web con su QR, como queda después del checkout. */
  async function booking(
    key: string,
    options: {
      status: 'held' | 'expired';
      at?: Date;
      status_qr: QrStatusResult;
      phone?: string;
    },
  ): Promise<{ id: string; qrId: string; at: Date }> {
    const qrId = `qr-${randomUUID().slice(0, 30)}`;
    const at =
      options.at ??
      new Date(
        Math.ceil((Date.now() + 3 * 24 * 60 * 60_000) / 1_800_000) * 1_800_000 +
          bookingCount++ * 2 * 60 * 60_000,
      );
    gateway.statuses.set(qrId, options.status_qr);
    const appointment = await prisma.appointments.create({
      data: {
        doctor_id: doctorId,
        appointment_datetime: at,
        status: options.status,
        source: 'public_web',
        treatment_id: treatmentId,
        guest_first_name: 'Ana',
        guest_last_name_paternal: 'Sueltos',
        guest_phone:
          options.phone ??
          `+5917${Math.floor(1000000 + Math.random() * 8999999)}`,
        guest_email: `${key}${DOMAIN}`,
        hold_expires_at: new Date(Date.now() - 60_000),
        baneco_qr_id: qrId,
        baneco_qr_image: 'imagen-del-qr',
        payment_amount: 50,
      },
    });
    return { id: appointment.id, qrId, at };
  }

  async function paymentsOf(appointmentId: string) {
    const appointment = await prisma.appointments.findUniqueOrThrow({
      where: { id: appointmentId },
    });
    const payments = appointment.quote_item_id
      ? await prisma.payments.findMany({
          where: { quote_item_id: appointment.quote_item_id },
        })
      : [];
    return { appointment, payments };
  }

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PaymentGateway)
      .useValue(gateway)
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = moduleFixture.get(PrismaService);
    settler = moduleFixture.get(BookingPaymentSettler);
    appointmentRepo = moduleFixture.get(AppointmentRepository);
    await cleanup();

    doctorId = (
      await prisma.users.create({
        data: {
          auth_user_id: randomUUID(),
          email: `doctor${DOMAIN}`,
          role: 'odontologist',
          display_name: 'Doctora Sueltos',
        },
      })
    ).id;
    const category = await prisma.treatment_categories.create({
      data: {
        code: CATEGORY_CODE,
        name: 'Categoría E2E QR sueltos',
        display_order: 999,
        color: '#000000',
      },
    });
    treatmentId = (
      await prisma.treatments.create({
        data: {
          code: TREATMENT_CODE,
          name: 'Consulta E2E QR sueltos',
          base_price: 50,
          category_id: category.id,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('pagado justo cuando vencía el hold: la cita queda confirmada con la consulta pagada', async () => {
    const { id } = await booking('al-limite', {
      status: 'held',
      status_qr: PAID,
    });

    await settler.close(id);

    const { appointment, payments } = await paymentsOf(id);
    expect(appointment.status).toBe('confirmed');
    expect(appointment.paid_at).not.toBeNull();
    expect(appointment.patient_id).not.toBeNull();
    expect(payments).toEqual([
      expect.objectContaining({
        payment_method: 'qr_baneco',
        notes: 'Pago de la reserva web',
      }),
    ]);
    expect(Number(payments[0].amount)).toBe(50);
  });

  it('pagado con la reserva ya marcada vencida: se registra y, con el horario libre, vuelve a confirmada', async () => {
    const { id } = await booking('tardio', {
      status: 'expired',
      status_qr: PAID,
    });

    await settler.close(id);

    const { appointment, payments } = await paymentsOf(id);
    expect(appointment.status).toBe('confirmed');
    expect(appointment.baneco_qr_image).toBeNull();
    expect(payments).toHaveLength(1);

    // Otro aviso del mismo pago no suma nada.
    await settler.settle((await appointmentRepo.findById(id))!);
    expect((await paymentsOf(id)).payments).toHaveLength(1);
  });

  it('si el teléfono pasó a ser de otra persona mientras pagaba, el pago y la cita quedan igual', async () => {
    const phone = '+59169300291';
    const owner = await prisma.users.create({
      data: { email: `duena${DOMAIN}`, role: 'patient', phone },
    });
    const { id } = await booking('telefono-ocupado', {
      status: 'held',
      status_qr: PAID,
      phone,
    });

    await settler.close(id);

    const { appointment, payments } = await paymentsOf(id);
    expect(appointment.status).toBe('confirmed');
    // El número no se pierde: queda en la cita.
    expect(appointment.guest_phone).toBe(phone);
    expect(payments).toHaveLength(1);
    const patient = await prisma.patients.findUniqueOrThrow({
      where: { id: appointment.patient_id! },
      include: { users: true },
    });
    expect(patient.users.id).not.toBe(owner.id);
    expect(patient.users.phone).toBeNull();
  });

  it('pagado tarde con el horario ya ocupado: queda vencida con la nota, pero el pago se registra', async () => {
    const { id, at } = await booking('sin-horario', {
      status: 'expired',
      status_qr: PAID,
    });
    // Mientras figuraba vencida, el doctor agendó a otra persona a esa hora.
    const other = await prisma.users.create({
      data: {
        email: `otra${DOMAIN}`,
        role: 'patient',
        display_name: 'Otra',
      },
    });
    const otherPatient = await prisma.patients.create({
      data: {
        user_id: other.id,
        first_name: 'Otra',
        last_name_paternal: 'Persona',
      },
    });
    await prisma.appointments.create({
      data: {
        doctor_id: doctorId,
        patient_id: otherPatient.id,
        appointment_datetime: at,
        status: 'confirmed',
        source: 'doctor',
      },
    });

    await settler.close(id);

    const { appointment, payments } = await paymentsOf(id);
    expect(appointment.status).toBe('expired');
    expect(appointment.notes).toBe(LATE_PAYMENT_WITHOUT_SLOT_NOTE);
    expect(appointment.paid_at).not.toBeNull();
    expect(appointment.patient_id).not.toBeNull();
    expect(payments).toHaveLength(1);
  });

  it('sin pago: lo anula en BANECO, la cierra y el horario queda libre para otra reserva', async () => {
    const { id, qrId, at } = await booking('sin-pago', {
      status: 'held',
      status_qr: PENDING,
    });

    // Mientras el QR no se cierra, el horario sigue ocupado.
    await expect(
      appointmentRepo.createHold({
        doctorId,
        slot: at,
        holdExpiresAt: new Date(Date.now() + 10 * 60_000),
        treatmentId: null,
        durationMinutes: 30,
        source: 'public_web',
      }),
    ).rejects.toBeInstanceOf(SlotUnavailableError);

    await settler.close(id);

    const { appointment, payments } = await paymentsOf(id);
    expect(gateway.cancelled).toContain(qrId);
    expect(appointment.status).toBe('expired');
    expect(appointment.baneco_qr_image).toBeNull();
    expect(payments).toEqual([]);

    const next = await appointmentRepo.createHold({
      doctorId,
      slot: at,
      holdExpiresAt: new Date(Date.now() + 10 * 60_000),
      treatmentId: null,
      durationMinutes: 30,
      source: 'public_web',
    });
    expect(next.status).toBe('held');
    await prisma.appointments.delete({ where: { id: next.id } });
  });
});
