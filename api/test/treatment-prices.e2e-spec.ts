import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.config';
import { AccessTokenVerifier } from '../src/auth/domain/AccessTokenVerifier';
import { UserRepository } from '../src/auth/domain/UserRepository';
import { UserRole } from '../src/auth/domain/value-objects/UserRole';
import { PrismaService } from '../src/shared/prisma/prisma.service';
import { FakeAccessTokenVerifier } from './support/fake-access-token-verifier';

/**
 * Los precios base: los pone el administrador, valen para el próximo
 * presupuesto de cualquier doctor y no tocan los que ya existen.
 */

// Datos propios: jest corre los e2e en paralelo sobre la misma base.
const DOMAIN = '@e2e-prices.test';
const CATEGORY_CODE = 'e2e_prices';
const CODES = ['e2e_prices_a', 'e2e_prices_b', 'e2e_prices_off'] as const;

interface PriceBody {
  id: string;
  name: string;
  categoryName: string;
  currency: string;
  basePrice: number;
  isWebConsultation: boolean;
}
interface QuoteBody {
  id: string;
  items: { treatmentId: string; unitPrice: number }[];
}

describe('Precios base de los tratamientos (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const verifier = new FakeAccessTokenVerifier();
  const ids: Record<string, string> = {};
  let patientId: string;

  async function cleanup(): Promise<void> {
    const quotes = { patients: { users: { email: { endsWith: DOMAIN } } } };
    await prisma.quote_items.deleteMany({ where: { quotes } });
    await prisma.quotes.deleteMany({ where: quotes });
    await prisma.treatments.deleteMany({ where: { code: { in: [...CODES] } } });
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
  ): Promise<string> {
    const authUserId = randomUUID();
    const user = await prisma.users.create({
      data: {
        auth_user_id: authUserId,
        email: `${key}${DOMAIN}`,
        role,
        display_name: key,
      },
    });
    verifier.register(`token-prices-${key}`, authUserId);
    return user.id;
  }

  /**
   * La base admite un solo administrador (idx_one_admin_user) y otra suite ya
   * crea el suyo: acá es un doctor al que el guard ve como administrador.
   */
  async function createAdmin(): Promise<void> {
    const id = await createUser('admin', 'odontologist');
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

  function call(
    method: 'get' | 'patch' | 'post',
    path: string,
    who?: 'admin' | 'doctor' | 'patient',
  ) {
    const req = request(app.getHttpServer())[method](path);
    return who ? req.set('Authorization', `Bearer token-prices-${who}`) : req;
  }

  async function storedPrice(key: string): Promise<number> {
    const row = await prisma.treatments.findUniqueOrThrow({
      where: { id: ids[key] },
    });
    return Number(row.base_price);
  }

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AccessTokenVerifier)
      .useValue(verifier)
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    // Una dirección fija: con un puerto nuevo por pedido, en la Mac del CI a
    // veces contesta otro programa que ya lo usa en 127.0.0.1.
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
    await cleanup();

    await createAdmin();
    await createUser('doctor', 'odontologist');
    const patientUser = await createUser('patient', 'patient');
    const patient = await prisma.patients.create({
      data: {
        user_id: patientUser,
        first_name: 'Paula',
        last_name_paternal: 'Preciado',
      },
    });
    patientId = patient.id;

    const category = await prisma.treatment_categories.create({
      data: {
        code: CATEGORY_CODE,
        name: 'E2E Precios',
        display_order: 999,
        color: '#000000',
      },
    });
    for (const code of CODES) {
      const treatment = await prisma.treatments.create({
        data: {
          code,
          name: `Tratamiento ${code}`,
          base_price: 100,
          application_type: 'general',
          category_id: category.id,
          is_active: code !== 'e2e_prices_off',
        },
      });
      ids[code] = treatment.id;
    }
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it.each([
    [401, undefined],
    [403, 'doctor'],
    [403, 'patient'],
  ] as const)(
    'responde %i a quien no es administrador',
    async (status, who) => {
      const change = { treatmentId: ids.e2e_prices_a, basePrice: 1 };
      await call('get', '/admin/treatment-prices', who).expect(status);
      await call('patch', '/admin/treatment-prices', who)
        .send({ changes: [change] })
        .expect(status);
      await call('patch', `/treatments/${ids.e2e_prices_a}`, who)
        .send({ basePrice: 1 })
        .expect(status);
      await expect(storedPrice('e2e_prices_a')).resolves.toBe(100);
    },
  );

  it('lista los tratamientos activos con su precio', async () => {
    const res = await call('get', '/admin/treatment-prices', 'admin').expect(
      200,
    );
    const own = (res.body as PriceBody[]).filter(
      (p) => p.categoryName === 'E2E Precios',
    );
    expect(own.map((p) => p.id).sort()).toEqual(
      [ids.e2e_prices_a, ids.e2e_prices_b].sort(),
    );
    expect(own[0]).toMatchObject({
      currency: 'BOB',
      basePrice: 100,
      isWebConsultation: false,
    });
  });

  it('el precio nuevo vale para el próximo presupuesto; el que ya existe conserva el suyo', async () => {
    const addItem = async (): Promise<QuoteBody> => {
      const quote = await prisma.quotes.create({
        data: { patient_id: patientId },
      });
      const res = await call('post', `/quotes/${quote.id}/items`, 'doctor')
        .send({ treatmentId: ids.e2e_prices_a })
        .expect(201);
      return res.body as QuoteBody;
    };
    const before = await addItem();
    expect(before.items[0].unitPrice).toBe(100);

    const res = await call('patch', '/admin/treatment-prices', 'admin')
      .send({
        changes: [
          { treatmentId: ids.e2e_prices_a, basePrice: 180.5 },
          { treatmentId: ids.e2e_prices_b, basePrice: 220 },
        ],
      })
      .expect(200);

    const saved = new Map(
      (res.body as PriceBody[]).map((p) => [p.id, p.basePrice]),
    );
    expect(saved.get(ids.e2e_prices_a)).toBe(180.5);
    expect(saved.get(ids.e2e_prices_b)).toBe(220);
    expect((await addItem()).items[0].unitPrice).toBe(180.5);
    const old = await prisma.quote_items.findFirstOrThrow({
      where: { quote_id: before.id },
    });
    expect(Number(old.unit_price)).toBe(100);
  });

  it.each([
    ['uno que no existe', () => randomUUID()],
    ['uno desactivado', () => ids.e2e_prices_off],
  ])('con %s no guarda ninguno', async (_, missing) => {
    const before = await storedPrice('e2e_prices_b');
    await call('patch', '/admin/treatment-prices', 'admin')
      .send({
        changes: [
          { treatmentId: ids.e2e_prices_b, basePrice: before + 1 },
          { treatmentId: missing(), basePrice: 999 },
        ],
      })
      .expect(404);
    await expect(storedPrice('e2e_prices_b')).resolves.toBe(before);
  });

  it('un precio de 0 es un 400 que dice por qué', async () => {
    const res = await call('patch', '/admin/treatment-prices', 'admin')
      .send({ changes: [{ treatmentId: ids.e2e_prices_b, basePrice: 0 }] })
      .expect(400);
    expect(JSON.stringify(res.body)).toContain('mayor que 0');
  });
});
