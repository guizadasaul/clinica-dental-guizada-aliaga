import { Prisma } from '@prisma/client';
import {
  findPhoneOwner,
  isPhoneIndexViolation,
  settleSharedPhone,
  writeUserPhone,
} from './phone-writes';
import { PhoneTakenError } from '../../domain/exceptions/PhoneTakenError';

const PHONE = '+59171234567';

function setup(options: { current?: string | null; matches?: object[] } = {}) {
  const tx = {
    users: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ phone: options.current ?? null }),
      findMany: jest.fn().mockResolvedValue(options.matches ?? []),
      update: jest.fn(),
    },
    patients: { findUnique: jest.fn().mockResolvedValue(null) },
    chat_channel_identities: { updateMany: jest.fn() },
  };
  return { tx, db: tx as unknown as Prisma.TransactionClient };
}

function uniqueError(index: string) {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { driverAdapterError: { cause: { constraint: { index } } } },
  });
}

describe('phone-writes', () => {
  describe('writeUserPhone', () => {
    it('guarda el número en E.164 y suelta los otros que tenía vinculados', async () => {
      const { tx, db } = setup();

      await writeUserPhone(db, 'user-1', '71234567');

      expect(tx.users.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: {
          phone: PHONE,
          phone_shared: false,
          updated_at: expect.any(Date) as Date,
        },
      });
      expect(tx.chat_channel_identities.updateMany).toHaveBeenCalledWith({
        where: {
          user_id: 'user-1',
          revoked_at: null,
          external_id: { not: PHONE },
        },
        data: { revoked_at: expect.any(Date) as Date },
      });
    });

    it('el mismo número no escribe nada: uno repetido sigue marcado', async () => {
      const { tx, db } = setup({ current: PHONE });

      await writeUserPhone(db, 'user-1', '59171234567');

      expect(tx.users.update).not.toHaveBeenCalled();
    });

    it('rechaza el de otra persona, aunque esté guardado sin el código de país', async () => {
      const { tx, db } = setup({
        matches: [{ id: 'user-2', phone: '71234567' }],
      });

      await expect(writeUserPhone(db, 'user-1', PHONE)).rejects.toThrow(
        PhoneTakenError,
      );
      expect(tx.users.update).not.toHaveBeenCalled();
    });

    it('si dos lo guardan a la vez, el choque de la base es el mismo rechazo', async () => {
      const { tx, db } = setup();
      tx.users.update.mockRejectedValue(uniqueError('users_phone_active_key'));

      await expect(writeUserPhone(db, 'user-1', PHONE)).rejects.toThrow(
        PhoneTakenError,
      );
    });

    it('propaga cualquier otro error', async () => {
      const { tx, db } = setup();
      const boom = new Error('connection lost');
      tx.users.update.mockRejectedValue(boom);

      await expect(writeUserPhone(db, 'user-1', PHONE)).rejects.toBe(boom);
    });

    it('al quitarlo, quien compartía el número se lo queda sin la marca', async () => {
      const { tx, db } = setup({
        current: PHONE,
        matches: [{ id: 'user-2', phone: PHONE, phone_shared: true }],
      });

      await writeUserPhone(db, 'user-1', null);

      expect(tx.users.update).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          data: expect.objectContaining({ phone: null }) as object,
        }),
      );
      expect(tx.users.update).toHaveBeenNthCalledWith(2, {
        where: { id: 'user-2' },
        data: { phone_shared: false },
      });
    });
  });

  it('settleSharedPhone deja la marca si todavía son varios', async () => {
    const { tx, db } = setup({
      matches: [
        { id: 'user-2', phone: PHONE, phone_shared: true },
        { id: 'user-3', phone: PHONE, phone_shared: true },
      ],
    });

    await settleSharedPhone(db, PHONE);

    expect(tx.users.update).not.toHaveBeenCalled();
  });

  describe('findPhoneOwner', () => {
    it('da el nombre de la ficha antes que el de la cuenta', async () => {
      const { tx, db } = setup({
        matches: [{ id: 'user-2', phone: PHONE, display_name: 'caro.c' }],
      });
      tx.patients.findUnique.mockResolvedValue({
        first_name: 'Carla',
        last_name_paternal: 'Cruz',
        last_name_maternal: null,
      });

      await expect(findPhoneOwner(db, PHONE)).resolves.toEqual({
        id: 'user-2',
        name: 'Carla Cruz',
      });
    });

    it('sin ficha (un doctor) usa el nombre de la cuenta, y no cuenta a la propia persona', async () => {
      const { db } = setup({
        matches: [{ id: 'user-2', phone: PHONE, display_name: 'Dra. Ruiz' }],
      });

      await expect(findPhoneOwner(db, PHONE)).resolves.toEqual({
        id: 'user-2',
        name: 'Dra. Ruiz',
      });
      await expect(findPhoneOwner(db, PHONE, 'user-2')).resolves.toBeNull();
    });
  });

  it('isPhoneIndexViolation distingue el teléfono del correo', () => {
    expect(isPhoneIndexViolation(uniqueError('users_phone_active_key'))).toBe(
      true,
    );
    expect(isPhoneIndexViolation(uniqueError('users_email_key'))).toBe(false);
    expect(isPhoneIndexViolation(new Error('phone'))).toBe(false);
  });
});
