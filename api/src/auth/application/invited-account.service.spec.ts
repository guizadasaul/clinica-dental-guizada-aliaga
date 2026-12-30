import {
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InvitedAccountService } from './invited-account.service';
import { AccountPhoneService } from './account-phone.service';
import type { UserRepository } from '../domain/UserRepository';
import type { AuthenticatedUser } from '../domain/AuthenticatedUser';
import { User } from '../domain/User';
import { UserRole } from '../domain/value-objects/UserRole';
import type { PatientInvitesService } from '../../patient-invites/application/patient-invites.service';
import type { SupabaseAdminService } from '../infrastructure/SupabaseAdminService';
import type { EmailSender } from '../../patient-invites/domain/EmailSender';
import type { NotificationEvents } from '../../notifications/application/notification-events.service';

const FICHA = 'user-ficha';
const NEW_UID = 'auth-nuevo';
const OLD_UID = 'auth-viejo';
const EMAIL = 'carla@example.com';
const PASSWORD = 'una-clave-segura';

function person(over: Partial<User> = {}): User {
  return Object.assign(
    new User(
      FICHA,
      NEW_UID,
      EMAIL,
      UserRole.PATIENT,
      'Carla Mendoza',
      null,
      null,
      true,
      new Date(),
      new Date(),
    ),
    over,
  );
}

describe('InvitedAccountService', () => {
  const users = {
    findByAuthUserId: jest.fn(),
    findByEmail: jest.fn(),
    findPhoneOwner: jest.fn(),
    findInactiveAccountsByPhone: jest.fn(),
    linkAuthIdentity: jest.fn(),
    unlinkAuthIdentity: jest.fn(),
    updateContactInfo: jest.fn(),
  };
  const invites = { registrationTarget: jest.fn(), close: jest.fn() };
  const supabase = {
    createPhoneUser: jest.fn(),
    createEmailUser: jest.fn(),
    setConfirmedPhone: jest.fn(),
    hasSignedIn: jest.fn(),
    findLogin: jest.fn(),
    deleteUser: jest.fn(),
  };
  const mailer = { sendAccountEmail: jest.fn() };
  const events = { doctorActivated: jest.fn() };
  const service = new InvitedAccountService(
    users as unknown as UserRepository,
    invites as unknown as PatientInvitesService,
    supabase as unknown as SupabaseAdminService,
    new AccountPhoneService(
      users as unknown as UserRepository,
      supabase as unknown as SupabaseAdminService,
    ),
    mailer as unknown as EmailSender,
    events as unknown as NotificationEvents,
  );

  function inviteFor(
    target: { phone?: string; authUserId?: string } | null,
  ): void {
    invites.registrationTarget.mockResolvedValue(
      target && { userId: FICHA, authUserId: null, phone: null, ...target },
    );
  }

  beforeEach(() => {
    jest.resetAllMocks();
    process.env['FRONTEND_URL'] = 'https://app.example.com';
    inviteFor({});
    users.findByAuthUserId.mockResolvedValue(null);
    users.findByEmail.mockResolvedValue(null);
    users.findPhoneOwner.mockResolvedValue(null);
    users.findInactiveAccountsByPhone.mockResolvedValue([]);
    users.linkAuthIdentity.mockResolvedValue(person());
    supabase.createPhoneUser.mockResolvedValue({ authUserId: NEW_UID });
    supabase.createEmailUser.mockResolvedValue({
      authUserId: NEW_UID,
      hashedToken: 'hash-1',
    });
    supabase.setConfirmedPhone.mockResolvedValue({ ok: true });
  });

  function byEmail(): Promise<void> {
    return service.registerWithEmail(EMAIL, PASSWORD, 'tok');
  }

  function byPhone(phone = '+59171234567'): Promise<void> {
    return service.registerWithPhone(phone, PASSWORD, 'tok');
  }

  describe('con un link vencido, usado o inventado', () => {
    it.each([
      ['correo', byEmail],
      ['teléfono', () => byPhone()],
    ])('por %s: 403 y no se crea nada', async (_name, register) => {
      inviteFor(null);

      await expect(register()).rejects.toThrow(ForbiddenException);
      expect(supabase.createEmailUser).not.toHaveBeenCalled();
      expect(supabase.createPhoneUser).not.toHaveBeenCalled();
    });
  });

  describe('la ficha ya tiene una cuenta', () => {
    beforeEach(() => inviteFor({ authUserId: OLD_UID }));

    it.each([
      ['correo', byEmail],
      ['teléfono', () => byPhone()],
    ])(
      'por %s: si nunca entró con ella, el registro nuevo la reemplaza',
      async (_name, register) => {
        supabase.hasSignedIn.mockResolvedValue(false);

        await register();

        expect(users.unlinkAuthIdentity).toHaveBeenCalledWith(FICHA, OLD_UID);
        expect(supabase.deleteUser).toHaveBeenCalledWith(OLD_UID);
        expect(users.linkAuthIdentity).toHaveBeenCalledWith(
          FICHA,
          expect.objectContaining({ authUserId: NEW_UID }),
        );
      },
    );

    it('si ya entró, 409 que manda a iniciar sesión y no se toca', async () => {
      supabase.hasSignedIn.mockResolvedValue(true);

      await expect(byEmail()).rejects.toThrow('Ya creaste tu cuenta');
      expect(users.unlinkAuthIdentity).not.toHaveBeenCalled();
      expect(supabase.deleteUser).not.toHaveBeenCalled();
    });

    it('si Supabase no responde, no se arriesga a borrarla', async () => {
      supabase.hasSignedIn.mockResolvedValue(null);

      await expect(byEmail()).rejects.toThrow(ServiceUnavailableException);
      expect(supabase.deleteUser).not.toHaveBeenCalled();
    });
  });

  describe('registerWithPhone', () => {
    it('crea la cuenta, la une a la ficha y cierra el link, todo junto', async () => {
      await byPhone('71234567');

      expect(supabase.createPhoneUser).toHaveBeenCalledWith(
        '+59171234567',
        PASSWORD,
      );
      expect(users.linkAuthIdentity).toHaveBeenCalledWith(FICHA, {
        authUserId: NEW_UID,
        email: null,
        phone: '+59171234567',
        displayName: null,
        photoUrl: null,
      });
      expect(invites.close).toHaveBeenCalledWith(FICHA);
    });

    // CLI-144: el teléfono de la ficha es el oficial.
    it('acepta el de la ficha aunque esté escrito de otra forma', async () => {
      inviteFor({ phone: '71234567' });

      await byPhone('+591 712-34567');

      expect(supabase.createPhoneUser).toHaveBeenCalledWith(
        '+59171234567',
        PASSWORD,
      );
    });

    // CLI-241: antes se le anteponía 591 a cualquier número extranjero.
    it('conserva el código de país de un número extranjero', async () => {
      inviteFor({ phone: '+54 9 11 2345-6789' });

      await byPhone('+5491123456789');

      expect(supabase.createPhoneUser).toHaveBeenCalledWith(
        '+5491123456789',
        PASSWORD,
      );
    });

    it('con otro número distinto al de la ficha, dice cuál usar', async () => {
      inviteFor({ phone: '+59175550198' });

      const attempt = byPhone();

      await expect(attempt).rejects.toThrow(UnprocessableEntityException);
      await expect(attempt).rejects.toThrow('terminado en 198');
      expect(supabase.createPhoneUser).not.toHaveBeenCalled();
    });

    it('con el número de otra persona, 409 sin crear nada', async () => {
      users.findPhoneOwner.mockResolvedValue({ name: 'Otra' });

      await expect(byPhone()).rejects.toThrow('ya está en otra ficha');
      expect(supabase.createPhoneUser).not.toHaveBeenCalled();
    });

    it('si no se puede unir, borra la cuenta y el link sigue sirviendo', async () => {
      users.linkAuthIdentity.mockRejectedValue(new Error('base caída'));

      await expect(byPhone()).rejects.toThrow('base caída');
      expect(supabase.deleteUser).toHaveBeenCalledWith(NEW_UID);
      expect(invites.close).not.toHaveBeenCalled();
    });

    it('dos registros a la vez con el mismo link: el segundo no deja una cuenta suelta', async () => {
      users.linkAuthIdentity.mockResolvedValue(null);

      await expect(byPhone()).rejects.toThrow(ConflictException);
      expect(supabase.deleteUser).toHaveBeenCalledWith(NEW_UID);
    });
  });

  describe('registerWithEmail', () => {
    it('crea la cuenta con su contraseña, la une y manda el correo', async () => {
      await byEmail();

      expect(supabase.createEmailUser).toHaveBeenCalledWith(EMAIL, PASSWORD);
      expect(users.linkAuthIdentity).toHaveBeenCalledWith(FICHA, {
        authUserId: NEW_UID,
        email: EMAIL,
        displayName: null,
        photoUrl: null,
      });
      expect(mailer.sendAccountEmail).toHaveBeenCalledWith({
        to: EMAIL,
        displayName: 'Carla Mendoza',
        actionUrl:
          'https://app.example.com/auth/confirmar?token_hash=hash-1&type=signup',
        kind: 'confirm_email',
      });
    });

    it('no cierra el link: hasta confirmar puede corregir un correo mal escrito', async () => {
      await byEmail();

      expect(invites.close).not.toHaveBeenCalled();
    });

    it('el correo de la ficha de otra persona: 409 antes de crear nada', async () => {
      users.findByEmail.mockResolvedValue(person({ id: 'otra' }));

      await expect(byEmail()).rejects.toThrow('la ficha de otra persona');
      expect(supabase.createEmailUser).not.toHaveBeenCalled();
    });

    it('el correo que ya está en su propia ficha sirve', async () => {
      users.findByEmail.mockResolvedValue(person({ authUserId: null }));

      await expect(byEmail()).resolves.toBeUndefined();
    });

    it('si no se puede unir, borra la cuenta recién creada', async () => {
      users.linkAuthIdentity.mockRejectedValue(new ConflictException());

      await expect(byEmail()).rejects.toThrow(ConflictException);
      expect(supabase.deleteUser).toHaveBeenCalledWith(NEW_UID);
      expect(mailer.sendAccountEmail).not.toHaveBeenCalled();
    });

    it('deja habilitado el teléfono de la ficha, o marcado si no se pudo', async () => {
      users.linkAuthIdentity.mockResolvedValue(person({ phone: '70011122' }));
      supabase.setConfirmedPhone.mockResolvedValue({
        ok: false,
        reason: 'phone_in_use',
      });

      await byEmail();

      expect(supabase.setConfirmedPhone).toHaveBeenCalledWith(
        NEW_UID,
        '+59170011122',
      );
      expect(users.updateContactInfo).toHaveBeenCalledWith(FICHA, {
        phoneLoginError: 'phone_in_use',
      });
    });

    it('si es un doctor, avisa al administrador', async () => {
      users.linkAuthIdentity.mockResolvedValue(
        person({ role: UserRole.ODONTOLOGIST }),
      );

      await byEmail();

      expect(events.doctorActivated).toHaveBeenCalledWith(FICHA);
    });

    describe('el correo ya tiene una cuenta', () => {
      beforeEach(() => {
        supabase.createEmailUser.mockRejectedValueOnce(
          new ConflictException('Ese correo ya tiene una cuenta.'),
        );
      });

      // Alguien la creó antes con otra contraseña: no puede quedar valiendo.
      it('suelta y sin usar: la borra y crea una nueva con la contraseña del paciente', async () => {
        supabase.findLogin.mockResolvedValue({
          authUserId: 'auth-intruso',
          hasSignedIn: false,
          usesGoogle: false,
        });

        await byEmail();

        expect(supabase.deleteUser).toHaveBeenCalledWith('auth-intruso');
        expect(supabase.createEmailUser).toHaveBeenLastCalledWith(
          EMAIL,
          PASSWORD,
        );
        expect(users.linkAuthIdentity).toHaveBeenCalledWith(
          FICHA,
          expect.objectContaining({ authUserId: NEW_UID }),
        );
      });

      it('de alguien dado de baja que vuelve: la suelta de su ficha vieja', async () => {
        supabase.findLogin.mockResolvedValue({
          authUserId: OLD_UID,
          hasSignedIn: true,
          usesGoogle: false,
        });
        users.findByAuthUserId.mockResolvedValue(
          person({ id: 'ficha-vieja', isActive: false }),
        );

        await byEmail();

        expect(users.unlinkAuthIdentity).toHaveBeenCalledWith(
          'ficha-vieja',
          OLD_UID,
        );
        expect(supabase.deleteUser).toHaveBeenCalledWith(OLD_UID);
      });

      it('de otra persona activa: 409 y no se toca', async () => {
        supabase.findLogin.mockResolvedValue({
          authUserId: OLD_UID,
          hasSignedIn: false,
          usesGoogle: false,
        });
        users.findByAuthUserId.mockResolvedValue(person({ id: 'otra' }));

        await expect(byEmail()).rejects.toThrow('ya tiene una cuenta');
        expect(supabase.deleteUser).not.toHaveBeenCalled();
      });

      it('suelta pero con Google: le dice que termine con Google', async () => {
        supabase.findLogin.mockResolvedValue({
          authUserId: OLD_UID,
          hasSignedIn: true,
          usesGoogle: true,
        });

        await expect(byEmail()).rejects.toThrow('Continuar con Google');
        expect(supabase.deleteUser).not.toHaveBeenCalled();
      });

      it('suelta, con contraseña y ya usada: 409, no se borra', async () => {
        supabase.findLogin.mockResolvedValue({
          authUserId: OLD_UID,
          hasSignedIn: true,
          usesGoogle: false,
        });

        await expect(byEmail()).rejects.toThrow('ya tiene una cuenta');
        expect(supabase.deleteUser).not.toHaveBeenCalled();
      });

      it('si no se pudo averiguar de quién es, 409', async () => {
        supabase.findLogin.mockResolvedValue(null);

        await expect(byEmail()).rejects.toThrow('ya tiene una cuenta');
      });
    });

    it('otro error de Supabase sube tal cual', async () => {
      supabase.createEmailUser.mockRejectedValue(
        new ServiceUnavailableException(),
      );

      await expect(byEmail()).rejects.toThrow(ServiceUnavailableException);
      expect(supabase.findLogin).not.toHaveBeenCalled();
    });
  });

  describe('linkLogin (Google)', () => {
    const login: AuthenticatedUser = {
      uid: 'auth-google',
      email: 'google@example.com',
      phone: null,
      displayName: 'Carla M.',
      photoUrl: 'https://foto',
    };

    it('une la sesión a la ficha y cierra el link', async () => {
      const linked = person();
      users.linkAuthIdentity.mockResolvedValue(linked);

      await expect(service.linkLogin(login, 'tok')).resolves.toBe(linked);
      expect(users.linkAuthIdentity).toHaveBeenCalledWith(FICHA, {
        authUserId: 'auth-google',
        email: 'google@example.com',
        displayName: 'Carla M.',
        photoUrl: 'https://foto',
      });
      expect(invites.close).toHaveBeenCalledWith(FICHA);
    });

    it('con un link vencido o usado no hace nada', async () => {
      inviteFor(null);

      await expect(service.linkLogin(login, 'tok')).resolves.toBeNull();
      expect(users.linkAuthIdentity).not.toHaveBeenCalled();
    });

    it('si la ficha ya es suya, el ingreso sigue normal', async () => {
      inviteFor({ authUserId: login.uid });
      users.findByAuthUserId.mockResolvedValue(person());

      await expect(service.linkLogin(login, 'tok')).resolves.toBeNull();
      expect(users.linkAuthIdentity).not.toHaveBeenCalled();
    });

    // Una mamá que abre el link de su hijo con su propia cuenta.
    it('si la cuenta es de otra persona: 409 y el link sigue sirviendo', async () => {
      users.findByAuthUserId.mockResolvedValue(person({ id: 'mama' }));

      await expect(service.linkLogin(login, 'tok')).rejects.toThrow(
        'ya es de otra persona',
      );
      expect(users.linkAuthIdentity).not.toHaveBeenCalled();
      expect(invites.close).not.toHaveBeenCalled();
    });

    it('si su correo está en la ficha de otra persona: 409 y el link sigue sirviendo', async () => {
      users.findByEmail.mockResolvedValue(person({ id: 'otra' }));

      await expect(service.linkLogin(login, 'tok')).rejects.toThrow(
        'la ficha de otra persona',
      );
      expect(invites.close).not.toHaveBeenCalled();
    });

    it('la cuenta de alguien dado de baja que vuelve pasa a su ficha nueva', async () => {
      users.findByAuthUserId.mockResolvedValue(
        person({ id: 'ficha-vieja', isActive: false }),
      );

      await service.linkLogin(login, 'tok');

      expect(users.unlinkAuthIdentity).toHaveBeenCalledWith(
        'ficha-vieja',
        login.uid,
      );
      expect(users.linkAuthIdentity).toHaveBeenCalled();
      expect(supabase.deleteUser).not.toHaveBeenCalled();
    });

    it('si antes se registró con un correo que nunca confirmó, Google lo reemplaza', async () => {
      inviteFor({ authUserId: OLD_UID });
      supabase.hasSignedIn.mockResolvedValue(false);

      await service.linkLogin(login, 'tok');

      expect(supabase.deleteUser).toHaveBeenCalledWith(OLD_UID);
      expect(users.linkAuthIdentity).toHaveBeenCalled();
    });
  });
});
