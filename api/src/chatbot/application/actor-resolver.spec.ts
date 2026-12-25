import { ForbiddenException } from '@nestjs/common';
import { User } from '../../auth/domain/User';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import type { UserRepository } from '../../auth/domain/UserRepository';
import type { IPatientRepository } from '../../patients/domain/PatientRepository';
import { ActorResolver, assuranceOf } from './actor-resolver';
import type { ChannelLinkingService } from './channel-linking.service';

function user(
  role: UserRole,
  isActive = true,
  whatsapp = true,
  adminAccess = false,
): User {
  const now = new Date('2026-09-24T12:00:00Z');
  return new User(
    'user-1',
    'auth-1',
    'a@b.com',
    role,
    'Nombre',
    null,
    null,
    isActive,
    now,
    now,
    false,
    null,
    whatsapp,
    adminAccess,
  );
}

describe('ActorResolver', () => {
  const findByUserId = jest.fn();
  // El vínculo que todavía vale para ese número (o null): lo decide
  // ChannelLinkingService, que descarta los vencidos por falta de uso.
  const findActiveByExternalId = jest.fn();
  const findById = jest.fn();
  const findActiveByPhone = jest.fn();
  const resolver = new ActorResolver(
    { findByUserId } as unknown as IPatientRepository,
    {
      usableIdentity: findActiveByExternalId,
    } as unknown as ChannelLinkingService,
    { findById, findActiveByPhone } as unknown as UserRepository,
  );

  beforeEach(() => {
    findByUserId.mockReset();
    findActiveByExternalId.mockReset();
    findById.mockReset();
    findActiveByPhone.mockReset();
  });

  it('un paciente con ficha lleva su patientId', async () => {
    findByUserId.mockResolvedValue({ id: 'patient-9' });

    await expect(resolver.fromAppUser(user(UserRole.PATIENT))).resolves.toEqual(
      {
        kind: 'user',
        userId: 'user-1',
        role: UserRole.PATIENT,
        patientId: 'patient-9',
      },
    );
    expect(findByUserId).toHaveBeenCalledWith('user-1');
  });

  it('un paciente sin ficha queda con patientId null', async () => {
    findByUserId.mockResolvedValue(null);

    await expect(
      resolver.fromAppUser(user(UserRole.PATIENT)),
    ).resolves.toMatchObject({ patientId: null });
  });

  it.each([UserRole.ODONTOLOGIST, UserRole.ADMIN])(
    'un %s no busca ficha de paciente',
    async (role) => {
      await expect(resolver.fromAppUser(user(role))).resolves.toEqual({
        kind: 'user',
        userId: 'user-1',
        role,
        patientId: null,
      });
      expect(findByUserId).not.toHaveBeenCalled();
    },
  );

  describe('el permiso de administrador en el asistente', () => {
    it('un doctor que lo tiene lo lleva en el actor', async () => {
      await expect(
        resolver.fromAppUser(user(UserRole.ODONTOLOGIST, true, true, true)),
      ).resolves.toEqual({
        kind: 'user',
        userId: 'user-1',
        role: UserRole.ODONTOLOGIST,
        patientId: null,
        adminAccess: true,
      });
    });

    // La base no deja la marca en otro rol; si llegara, no vale.
    it.each([UserRole.PATIENT, UserRole.ADMIN])(
      'la marca en un %s no llega al actor',
      async (role) => {
        findByUserId.mockResolvedValue(null);

        const actor = await resolver.fromAppUser(user(role, true, true, true));

        expect(actor).not.toHaveProperty('adminAccess');
      },
    );

    it('un doctor dado de baja con la marca recibe 403', async () => {
      await expect(
        resolver.fromAppUser(user(UserRole.ODONTOLOGIST, false, true, true)),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('por WhatsApp lo lleva igual, con el número vinculado o con el del perfil', async () => {
      const doctor = user(UserRole.ODONTOLOGIST, true, true, true);
      findActiveByExternalId.mockResolvedValue({ userId: 'user-1' });
      findById.mockResolvedValue(doctor);

      const linked = await resolver.fromChannelSender(
        'whatsapp',
        '+59171234567',
      );

      expect(linked.match).toBe('linked');
      expect(linked.actor).toMatchObject({ adminAccess: true });

      findActiveByExternalId.mockResolvedValue(null);
      findActiveByPhone.mockResolvedValue([doctor]);

      const byPhone = await resolver.fromChannelSender(
        'whatsapp',
        '+59171234567',
      );

      // Con solo el número del perfil la matriz no le da lo de la clínica.
      expect(byPhone.match).toBe('staff');
      expect(byPhone.actor).toMatchObject({ adminAccess: true });
    });

    it('con el asistente por WhatsApp desactivado no se lo atiende', async () => {
      findActiveByExternalId.mockResolvedValue({ userId: 'user-1' });
      findById.mockResolvedValue(
        user(UserRole.ODONTOLOGIST, true, false, true),
      );

      await expect(
        resolver.fromChannelSender('whatsapp', '+59171234567'),
      ).resolves.toEqual({ actor: { kind: 'anonymous' }, match: 'disabled' });
    });
  });

  it('un usuario desactivado recibe 403', async () => {
    await expect(
      resolver.fromAppUser(user(UserRole.ODONTOLOGIST, false)),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  describe('fromChannelSender (CLI-100 + CLI-146)', () => {
    const NUMBER = '+59171234567';
    const identity = {
      id: 'link-1',
      userId: 'user-1',
      channel: 'whatsapp',
      externalId: NUMBER,
      verifiedAt: new Date(),
      revokedAt: null,
      lastUsedAt: null,
    };
    function account(id: string, role: UserRole, whatsapp = true): User {
      const now = new Date('2026-09-24T12:00:00Z');
      return new User(
        id,
        null,
        null,
        role,
        id,
        null,
        NUMBER,
        true,
        now,
        now,
        false,
        null,
        whatsapp,
      );
    }

    beforeEach(() => {
      findActiveByExternalId.mockResolvedValue(null);
      findActiveByPhone.mockResolvedValue([]);
    });

    it('un número vinculado con código es esa cuenta, aunque la ficha diga otra cosa', async () => {
      findActiveByExternalId.mockResolvedValue(identity);
      findById.mockResolvedValue(user(UserRole.PATIENT));
      findByUserId.mockResolvedValue({ id: 'patient-9' });

      await expect(
        resolver.fromChannelSender('whatsapp', NUMBER),
      ).resolves.toEqual({
        actor: {
          kind: 'user',
          userId: 'user-1',
          role: UserRole.PATIENT,
          patientId: 'patient-9',
        },
        match: 'linked',
      });
      expect(findActiveByExternalId).toHaveBeenCalledWith('whatsapp', NUMBER);
      expect(findActiveByPhone).not.toHaveBeenCalled();
    });

    it('con el asistente desactivado, el número vinculado no lo identifica: disabled', async () => {
      findActiveByExternalId.mockResolvedValue(identity);
      findById.mockResolvedValue(user(UserRole.ODONTOLOGIST, true, false));

      await expect(
        resolver.fromChannelSender('whatsapp', NUMBER),
      ).resolves.toEqual({ actor: { kind: 'anonymous' }, match: 'disabled' });
      expect(findActiveByPhone).not.toHaveBeenCalled();
    });

    it.each([UserRole.ODONTOLOGIST, UserRole.ADMIN, UserRole.PATIENT])(
      'con el asistente desactivado, el número del perfil de un %s tampoco: disabled',
      async (role) => {
        findActiveByPhone.mockResolvedValue([account('doc-1', role, false)]);

        await expect(
          resolver.fromChannelSender('whatsapp', NUMBER),
        ).resolves.toEqual({
          actor: { kind: 'anonymous' },
          match: 'disabled',
        });
        // Ni siquiera se busca su ficha: no se arma un actor con sus datos.
        expect(findByUserId).not.toHaveBeenCalled();
      },
    );

    it('un vínculo vencido por falta de uso no vale: sigue con el número de la ficha', async () => {
      findActiveByExternalId.mockResolvedValue(null);
      findActiveByPhone.mockResolvedValue([
        account('doc-1', UserRole.ODONTOLOGIST),
      ]);

      await expect(
        resolver.fromChannelSender('whatsapp', NUMBER),
      ).resolves.toMatchObject({ actor: { userId: 'doc-1' }, match: 'staff' });
    });

    it('el vínculo de una cuenta dada de baja no vale: sigue con el número de la ficha', async () => {
      findActiveByExternalId.mockResolvedValue(identity);
      findById.mockResolvedValue(user(UserRole.PATIENT, false));

      await expect(
        resolver.fromChannelSender('whatsapp', NUMBER),
      ).resolves.toEqual({ actor: { kind: 'anonymous' }, match: 'unknown' });
      expect(findActiveByPhone).toHaveBeenCalledWith(NUMBER);
    });

    it.each([UserRole.ODONTOLOGIST, UserRole.ADMIN])(
      'el número de un solo %s lo reconoce directo',
      async (role) => {
        findActiveByPhone.mockResolvedValue([account('doc-1', role)]);

        await expect(
          resolver.fromChannelSender('whatsapp', NUMBER),
        ).resolves.toEqual({
          actor: { kind: 'user', userId: 'doc-1', role, patientId: null },
          match: 'staff',
        });
      },
    );

    it('el número de un solo paciente lo reconoce directo, con su ficha', async () => {
      findActiveByPhone.mockResolvedValue([account('pat-1', UserRole.PATIENT)]);
      findByUserId.mockResolvedValue({ id: 'patient-1' });

      await expect(
        resolver.fromChannelSender('whatsapp', NUMBER),
      ).resolves.toEqual({
        actor: {
          kind: 'user',
          userId: 'pat-1',
          role: UserRole.PATIENT,
          patientId: 'patient-1',
        },
        match: 'patient',
      });
    });

    it('si un doctor y un paciente comparten el número, es el doctor', async () => {
      findActiveByPhone.mockResolvedValue([
        account('pat-1', UserRole.PATIENT),
        account('doc-1', UserRole.ODONTOLOGIST),
      ]);

      await expect(
        resolver.fromChannelSender('whatsapp', NUMBER),
      ).resolves.toMatchObject({ actor: { userId: 'doc-1' }, match: 'staff' });
    });

    it.each([
      ['dos pacientes (una familia)', [UserRole.PATIENT, UserRole.PATIENT]],
      ['dos doctores', [UserRole.ODONTOLOGIST, UserRole.ADMIN]],
    ])(
      'un número compartido por %s no se adivina: ambiguous',
      async (_name, roles) => {
        findActiveByPhone.mockResolvedValue(
          roles.map((role, i) => account(`u-${i}`, role)),
        );

        await expect(
          resolver.fromChannelSender('whatsapp', NUMBER),
        ).resolves.toEqual({
          actor: { kind: 'anonymous' },
          match: 'ambiguous',
        });
      },
    );

    it('un número que no es de nadie es un visitante', async () => {
      await expect(
        resolver.fromChannelSender('whatsapp', NUMBER),
      ).resolves.toEqual({ actor: { kind: 'anonymous' }, match: 'unknown' });
    });
  });

  it('anonymous devuelve un actor anónimo', () => {
    expect(resolver.anonymous()).toEqual({ kind: 'anonymous' });
  });

  describe('assuranceOf', () => {
    it('solo el número vinculado con un código cuenta como verificado', () => {
      expect(assuranceOf('linked')).toBe('linked');
    });

    it('el número del perfil reconoce a la persona, pero nadie lo verificó', () => {
      expect(assuranceOf('staff')).toBe('phone');
      expect(assuranceOf('patient')).toBe('phone');
    });

    it('un número compartido o desconocido no identifica a nadie', () => {
      expect(assuranceOf('ambiguous')).toBe('none');
      expect(assuranceOf('unknown')).toBe('none');
    });

    it('con el asistente desactivado no hay identidad', () => {
      expect(assuranceOf('disabled')).toBe('none');
    });
  });
});
