import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.config';
import { AccessTokenVerifier } from '../src/auth/domain/AccessTokenVerifier';
import { UserRepository } from '../src/auth/domain/UserRepository';
import { UserRole } from '../src/auth/domain/value-objects/UserRole';
import { PaymentGateway } from '../src/payments/domain/PaymentGateway';
import { ReceiptBackfillService } from '../src/receipts/application/receipt-backfill.service';
import { ReceiptRepository } from '../src/receipts/domain/ReceiptRepository';
import type { IReceiptRepository } from '../src/receipts/domain/ReceiptRepository';
import { PrismaService } from '../src/shared/prisma/prisma.service';
import { FakeAccessTokenVerifier } from './support/fake-access-token-verifier';

/**
 * Los recibos: cada pago deja el suyo, con una copia fija de lo que decía al
 * cobrarse; los doctores los buscan y cada paciente ve solo los propios.
 */

// Datos propios: jest corre los e2e en paralelo sobre la misma base.
const DOMAIN = '@e2e-receipts.test';
const CATEGORY_CODE = 'e2e_receipts';
const TREATMENT_CODE = 'e2e_receipts_treatment';
const TREATMENT_NAME = 'Tratamiento E2E Recibos';

interface QuoteBody {
  id: string;
  lines: { key: string; pending: number }[];
  payments: { id: string; amount: number; receiptNumber: string }[];
}
interface ReceiptBody {
  paymentId: string;
  number: string;
  patientName: string;
  patientDocument: string | null;
  amount: number;
  paymentMethod: string;
  lines: {
    treatmentName: string;
    toothNumbers: number[];
    amount: number;
    pendingAfter: number | null;
  }[];
  balanceAfter: number | null;
  collectedByName: string | null;
}
interface ReceiptListBody {
  items: ReceiptBody[];
  total: number;
  totalAmount: number;
}

describe('Recibos (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const verifier = new FakeAccessTokenVerifier();
  const gateway = {
    generateQr: jest.fn(() =>
      Promise.resolve({ qrId: `qr-${randomUUID()}`, qrImageBase64: 'img' }),
    ),
    getQrStatus: jest.fn(() =>
      Promise.resolve({ status: 'paid', payment: null }),
    ),
    cancelQr: jest.fn(() => Promise.resolve()),
  };
  let treatmentId: string;
  let patientId: string;
  let quoteId: string;
  let itemKey: string;
  let groupKey: string;

  async function cleanup(): Promise<void> {
    const quotes = { patients: { users: { email: { endsWith: DOMAIN } } } };
    await prisma.quote_qr_charges.deleteMany({ where: { quotes } });
    await prisma.payments.deleteMany({ where: { quotes } });
    await prisma.quote_items.deleteMany({ where: { quotes } });
    await prisma.application_groups.deleteMany({
      where: { treatments: { code: TREATMENT_CODE } },
    });
    await prisma.quotes.deleteMany({ where: quotes });
    await prisma.treatments.deleteMany({ where: { code: TREATMENT_CODE } });
    await prisma.treatment_categories.deleteMany({
      where: { code: CATEGORY_CODE },
    });
    await prisma.patients.deleteMany({
      where: { users: { email: { endsWith: DOMAIN } } },
    });
    await prisma.users.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  }

  async function createUser(
    key: string,
    role: 'patient' | 'odontologist',
    displayName: string,
  ): Promise<string> {
    const authUserId = randomUUID();
    const user = await prisma.users.create({
      data: {
        auth_user_id: authUserId,
        email: `${key}${DOMAIN}`,
        role,
        display_name: displayName,
      },
    });
    verifier.register(`token-receipts-${key}`, authUserId);
    return user.id;
  }

  /**
   * La base admite un solo administrador (idx_one_admin_user) y otra suite ya
   * crea el suyo: acá es un doctor al que el guard ve como administrador.
   */
  async function createAdmin(): Promise<void> {
    const id = await createUser('admin', 'odontologist', 'Admin');
    const users = app.get<UserRepository>(UserRepository);
    const find = users.findByAuthUserId.bind(
      users,
    ) as UserRepository['findByAuthUserId'];
    jest.spyOn(users, 'findByAuthUserId').mockImplementation(async (uid) => {
      const user = await find(uid);
      return user?.id === id
        ? Object.assign(user, { role: UserRole.ADMIN })
        : user;
    });
  }

  /** Un presupuesto con una línea suelta, por ese monto. */
  async function createQuote(
    patient: string,
    amount: number,
    sharedAt: Date | null,
  ): Promise<string> {
    const quote = await prisma.quotes.create({
      data: { patient_id: patient, total_amount: amount, shared_at: sharedAt },
    });
    await prisma.quote_items.create({
      data: {
        quote_id: quote.id,
        treatment_id: treatmentId,
        unit_price: amount,
        subtotal: amount,
      },
    });
    return quote.id;
  }

  const as = (key: string) => ({
    Authorization: `Bearer token-receipts-${key}`,
  });
  const http = () => request(app.getHttpServer());

  async function pay(
    quote: string,
    lineKeys: string[],
  ): Promise<QuoteBody['payments'][number]> {
    const known = (
      await prisma.payments.findMany({ where: { quote_id: quote } })
    ).map((p) => p.id);
    const res = await http()
      .post(`/quotes/${quote}/payments`)
      .set(as('doctor'))
      .send({ lineKeys })
      .expect(201);
    return (res.body as QuoteBody).payments.find((p) => !known.includes(p.id))!;
  }

  async function receiptOf(paymentId: string): Promise<ReceiptBody> {
    const res = await http()
      .get(`/receipts/${paymentId}`)
      .set(as('doctor'))
      .expect(200);
    return res.body as ReceiptBody;
  }

  async function list(query: Record<string, string>): Promise<ReceiptListBody> {
    const res = await http()
      .get('/receipts')
      .query(query)
      .set(as('doctor'))
      .expect(200);
    return res.body as ReceiptListBody;
  }

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AccessTokenVerifier)
      .useValue(verifier)
      .overrideProvider(PaymentGateway)
      .useValue(gateway)
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = moduleFixture.get(PrismaService);
    await cleanup();

    await createUser('doctor', 'odontologist', 'Dra. Prueba Recibos');
    await createAdmin();
    const category = await prisma.treatment_categories.create({
      data: {
        code: CATEGORY_CODE,
        name: 'Categoría E2E Recibos',
        display_order: 997,
        color: '#000000',
      },
    });
    treatmentId = (
      await prisma.treatments.create({
        data: {
          code: TREATMENT_CODE,
          name: TREATMENT_NAME,
          base_price: 100,
          category_id: category.id,
        },
      })
    ).id;

    patientId = (
      await prisma.patients.create({
        data: {
          user_id: await createUser('ana', 'patient', 'Ana'),
          first_name: 'Ana',
          last_name_paternal: 'Recibérez',
          last_name_maternal: 'Rojas',
          document_type: 'ci',
          dni: 'E2EREC-1',
        },
      })
    ).id;
    await prisma.patients.create({
      data: {
        user_id: await createUser('bruno', 'patient', 'Bruno'),
        first_name: 'Bruno',
        last_name_paternal: 'Otro',
      },
    });

    // 300 sueltos + 400 en un grupo de dos piezas.
    quoteId = await createQuote(patientId, 300, new Date());
    const group = await prisma.application_groups.create({
      data: {
        quote_id: quoteId,
        treatment_id: treatmentId,
        unit_price: 400,
        subtotal: 400,
      },
    });
    await prisma.quote_items.createMany({
      data: [21, 22].map((tooth) => ({
        quote_id: quoteId,
        treatment_id: treatmentId,
        tooth_number: tooth,
        application_group_id: group.id,
      })),
    });
    await prisma.quotes.update({
      where: { id: quoteId },
      data: { total_amount: 700 },
    });
    // Otro compartido (cuenta en el saldo) y un borrador (no cuenta).
    await createQuote(patientId, 50, new Date());
    await createQuote(patientId, 9000, null);

    const res = await http()
      .get(`/quotes/${quoteId}`)
      .set(as('doctor'))
      .expect(200);
    const { lines } = res.body as QuoteBody;
    itemKey = lines.find((l) => l.pending === 300)!.key;
    groupKey = lines.find((l) => l.pending === 400)!.key;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  let cashPaymentId: string;

  it('cobrar en efectivo deja el recibo guardado, con quién cobró y el saldo', async () => {
    const payment = await pay(quoteId, [groupKey]);
    cashPaymentId = payment.id;

    expect(await receiptOf(payment.id)).toMatchObject({
      paymentId: payment.id,
      number: payment.receiptNumber,
      patientName: 'Ana Recibérez Rojas',
      patientDocument: 'CI E2EREC-1',
      amount: 400,
      paymentMethod: 'cash',
      lines: [
        { treatmentName: TREATMENT_NAME, toothNumbers: [21, 22], amount: 400 },
      ],
      // 300 de este presupuesto + 50 del otro compartido; el borrador no cuenta.
      balanceAfter: 350,
      collectedByName: 'Dra. Prueba Recibos',
    });
  });

  it('cambiar después el nombre del paciente o del tratamiento no cambia el recibo', async () => {
    const before = await receiptOf(cashPaymentId);
    await prisma.patients.update({
      where: { id: patientId },
      data: { first_name: 'Otra', dni: 'E2EREC-2' },
    });
    await prisma.treatments.update({
      where: { id: treatmentId },
      data: { name: 'Nombre nuevo' },
    });

    expect(await receiptOf(cashPaymentId)).toEqual(before);

    await prisma.patients.update({
      where: { id: patientId },
      data: { first_name: 'Ana', dni: 'E2EREC-1' },
    });
    await prisma.treatments.update({
      where: { id: treatmentId },
      data: { name: TREATMENT_NAME },
    });
  });

  it('un pago con QR también deja el suyo, sin «cobrado por»', async () => {
    const charge = await http()
      .post(`/finances/quotes/${quoteId}/qr-charges`)
      .set(as('doctor'))
      .send({ lineKeys: [itemKey] })
      .expect(201);
    const { chargeId } = charge.body as { chargeId: string };
    const res = await http()
      .post(`/finances/qr-charges/${chargeId}/verify`)
      .set(as('doctor'))
      .expect(200);
    const { quote } = res.body as { quote: QuoteBody };
    const payment = quote.payments.find((p) => p.amount === 300)!;

    expect(await receiptOf(payment.id)).toMatchObject({
      amount: 300,
      paymentMethod: 'qr_baneco',
      balanceAfter: 50,
      collectedByName: null,
    });
  });

  it('los doctores los buscan por nombre, número y fecha, con el total', async () => {
    const byName = await list({ search: 'reciberez ANA' });
    expect(byName).toMatchObject({ total: 2, totalAmount: 700 });
    // El más reciente primero.
    expect(byName.items.map((r) => r.amount)).toEqual([300, 400]);

    const { number } = await receiptOf(cashPaymentId);
    const byNumber = await list({ search: number.toLowerCase() });
    expect(byNumber.items.map((r) => r.number)).toEqual([number]);

    await expect(
      list({ search: 'reciberez', to: '2020-01-01' }),
    ).resolves.toMatchObject({ items: [], total: 0, totalAmount: 0 });
    await http()
      .get('/receipts')
      .query({ from: 'ayer' })
      .set(as('doctor'))
      .expect(400);
  });

  it('el paciente ve el suyo; el de otro es un 404', async () => {
    const mine = await http()
      .get(`/patients/me/receipts/${cashPaymentId}`)
      .set(as('ana'))
      .expect(200);
    expect(mine.body).toEqual(await receiptOf(cashPaymentId));

    await http()
      .get(`/patients/me/receipts/${cashPaymentId}`)
      .set(as('bruno'))
      .expect(404);
  });

  it('el de un presupuesto que no se compartió tampoco se le muestra', async () => {
    const draft = await createQuote(patientId, 80, null);
    const res = await http().get(`/quotes/${draft}`).set(as('doctor'));
    const payment = await pay(draft, [(res.body as QuoteBody).lines[0].key]);

    await http()
      .get(`/patients/me/receipts/${payment.id}`)
      .set(as('ana'))
      .expect(404);
    expect((await receiptOf(payment.id)).amount).toBe(80);
  });

  it('el respaldo es solo de los doctores y nadie lo puede cambiar', async () => {
    await http().get('/receipts').expect(401);
    await http().get('/receipts').set(as('ana')).expect(403);
    await http().get(`/receipts/${cashPaymentId}`).set(as('ana')).expect(403);
    for (const method of ['put', 'patch', 'delete'] as const) {
      await http()
        [method](`/receipts/${cashPaymentId}`)
        .set(as('doctor'))
        .expect(404);
    }
  });

  describe('pagar solo una parte de un tratamiento', () => {
    let partial: string;
    let line: QuoteBody['lines'][number];

    const readLine = async () => {
      const res = await http()
        .get(`/quotes/${partial}`)
        .set(as('doctor'))
        .expect(200);
      return (res.body as QuoteBody).lines[0];
    };
    const payCash = (amount: number) =>
      http()
        .post(`/quotes/${partial}/payments`)
        .set(as('doctor'))
        .send({ lines: [{ key: line.key, amount }] });

    beforeAll(async () => {
      partial = await createQuote(patientId, 500, new Date());
      line = await readLine();
    });

    it('en efectivo: el recibo dice cuánto pagó y cuánto debe de ese tratamiento', async () => {
      const res = await payCash(200.5).expect(201);
      const [payment] = (res.body as QuoteBody).payments;

      const receipt = await receiptOf(payment.id);
      expect(receipt).toMatchObject({
        amount: 200.5,
        lines: [
          {
            treatmentName: TREATMENT_NAME,
            amount: 200.5,
            pendingAfter: 299.5,
          },
        ],
      });
      // Debe también lo de los otros presupuestos compartidos.
      expect(receipt.balanceAfter).toBeGreaterThanOrEqual(299.5);
      expect(await readLine()).toMatchObject({ pending: 299.5 });
    });

    it('no acepta más de lo que debe, ni cero', async () => {
      const res = await payCash(299.51).expect(422);
      expect((res.body as { message: string }).message).toContain('299.50');
      await payCash(0).expect(400);
      expect(await readLine()).toMatchObject({ pending: 299.5 });
    });

    it('con QR se cobra otra parte, y el último pago lo termina', async () => {
      const charge = await http()
        .post(`/finances/quotes/${partial}/qr-charges`)
        .set(as('doctor'))
        .send({ lines: [{ key: line.key, amount: 99.5 }] })
        .expect(201);
      const { chargeId, amount } = charge.body as {
        chargeId: string;
        amount: number;
      };
      expect(amount).toBe(99.5);
      const verified = await http()
        .post(`/finances/qr-charges/${chargeId}/verify`)
        .set(as('doctor'))
        .expect(200);
      const { quote } = verified.body as { quote: QuoteBody };
      const byQr = quote.payments.find((p) => p.amount === 99.5)!;
      expect((await receiptOf(byQr.id)).lines).toMatchObject([
        { amount: 99.5, pendingAfter: 200 },
      ]);

      const last = await pay(partial, [line.key]);
      expect((await receiptOf(last.id)).lines).toMatchObject([
        { amount: 200, pendingAfter: 0 },
      ]);
    });
  });

  it('los pagos anteriores reciben el suyo una sola vez, sin inventar saldo', async () => {
    const old = await createQuote(patientId, 120, new Date());
    const payment = await prisma.payments.create({
      data: { quote_id: old, amount: 150, payment_method: 'efectivo' },
    });
    // Solo este presupuesto: run() recorrería también los de otras suites.
    const receipts = app.get<IReceiptRepository>(ReceiptRepository);
    await expect(receipts.findQuotesMissingReceipts()).resolves.toContain(old);
    const scoped = new ReceiptBackfillService({
      ...receipts,
      findQuotesMissingReceipts: () => Promise.resolve([old]),
      issueMissing: (id: string) => receipts.issueMissing(id),
    });

    await expect(scoped.run()).resolves.toBe(1);
    await expect(scoped.run()).resolves.toBe(0);

    expect(await receiptOf(payment.id)).toMatchObject({
      paymentMethod: 'efectivo',
      lines: [
        { treatmentName: TREATMENT_NAME, amount: 120 },
        { treatmentName: 'Pago a cuenta', amount: 30 },
      ],
      balanceAfter: null,
      collectedByName: null,
    });
  });

  describe('desde qué número siguen', () => {
    interface NumberingBody {
      nextNumber: number;
      last: { number: string; issuedAt: string } | null;
    }
    const numberOf = (label: string) => Number(label.replace('REC-', ''));

    async function numbering(): Promise<NumberingBody> {
      const res = await http()
        .get('/admin/receipt-numbering')
        .set(as('admin'))
        .expect(200);
      return res.body as NumberingBody;
    }
    const setNext = (nextNumber: unknown) =>
      http()
        .put('/admin/receipt-numbering')
        .set(as('admin'))
        .send({ nextNumber });

    it('el próximo pago de cualquier doctor sale con el número elegido', async () => {
      const before = await receiptOf(cashPaymentId);
      const chosen = (await numbering()).nextNumber + 500;
      await setNext(chosen).expect(200);

      const quote = await createQuote(patientId, 60, new Date());
      const res = await http().get(`/quotes/${quote}`).set(as('doctor'));
      const payment = await pay(quote, [(res.body as QuoteBody).lines[0].key]);

      // Otras suites pagan a la vez sobre la misma base: puede no ser el primero.
      const given = numberOf(payment.receiptNumber);
      expect(given).toBeGreaterThanOrEqual(chosen);
      expect(given).toBeLessThan(chosen + 500);
      expect((await receiptOf(payment.id)).number).toBe(payment.receiptNumber);
      expect((await numbering()).nextNumber).toBeGreaterThan(given);
      expect(await receiptOf(cashPaymentId)).toEqual(before);
    });

    it('no deja repetir un número: dice cuál es el siguiente libre', async () => {
      const { number } = await receiptOf(cashPaymentId);
      const before = (await numbering()).nextNumber;

      const res = await setNext(numberOf(number)).expect(409);

      expect((res.body as { message: string }).message).toMatch(
        new RegExp(
          `^El recibo ${number} ya existe\\. El siguiente número libre es \\d+\\.$`,
        ),
      );
      expect((await numbering()).nextNumber).toBeGreaterThanOrEqual(before);
    });

    it('salta los ya usados, y un pago que falla no gasta su número', async () => {
      const start = 700_000;
      const create = (
        tx: Pick<PrismaService, 'payments'>,
        receiptNumber?: string,
      ) =>
        tx.payments.create({
          data: {
            quote_id: quoteId,
            amount: 1,
            receipt_number: receiptNumber,
          },
        });
      const given: string[] = [];
      const counterBefore = (await numbering()).nextNumber;

      // Dentro de una transacción que se deshace: el contador queda como estaba
      // y ninguna otra suite puede tomar un número en el medio.
      await expect(
        prisma.transaction(async (tx) => {
          await tx.receipt_numbering.update({
            where: { id: 1 },
            data: { next_number: start },
          });
          await create(tx, `REC-${start + 1}`);
          for (let i = 0; i < 3; i++) {
            given.push((await create(tx)).receipt_number);
          }
          throw new Error('se deshace');
        }),
      ).rejects.toThrow('se deshace');

      expect(given.map(numberOf)).toEqual([start, start + 2, start + 3]);
      const { nextNumber } = await numbering();
      expect(nextNumber).toBeGreaterThanOrEqual(counterBefore);
      expect(nextNumber).toBeLessThan(start);
    });

    it('dos doctores cobrando a la vez nunca reciben el mismo', async () => {
      const quotes: { id: string; key: string }[] = [];
      for (let i = 0; i < 4; i++) {
        const id = await createQuote(patientId, 90, null);
        const res = await http().get(`/quotes/${id}`).set(as('doctor'));
        quotes.push({ id, key: (res.body as QuoteBody).lines[0].key });
      }

      const payments = await Promise.all(quotes.map((q) => pay(q.id, [q.key])));

      expect(new Set(payments.map((p) => p.receiptNumber)).size).toBe(4);
    });

    it('es solo del administrador, y pide un número entero de 1 a 999999', async () => {
      await http().get('/admin/receipt-numbering').expect(401);
      for (const key of ['doctor', 'ana']) {
        await http().get('/admin/receipt-numbering').set(as(key)).expect(403);
        await http()
          .put('/admin/receipt-numbering')
          .set(as(key))
          .send({ nextNumber: 5 })
          .expect(403);
      }
      for (const wrong of [0, -3, 1.5, 1_000_000, 'doce', null, undefined]) {
        await setNext(wrong).expect(400);
      }
    });
  });
});
