import {
  BadRequestException,
  ConflictException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createClient } from '@supabase/supabase-js';
import { SupabaseAdminService } from './SupabaseAdminService';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

describe('SupabaseAdminService', () => {
  const savedEnv = { ...process.env };
  const admin = {
    updateUserById: jest.fn(),
    createUser: jest.fn(),
    generateLink: jest.fn(),
    getUserById: jest.fn(),
    deleteUser: jest.fn(),
    listUsers: jest.fn(),
  };
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    (createClient as jest.Mock).mockReturnValue({ auth: { admin } });
    process.env['SUPABASE_URL'] = 'https://proyecto.supabase.co';
    process.env['SUPABASE_SERVICE_ROLE_KEY'] = 'service-role';
  });

  afterAll(() => {
    process.env = { ...savedEnv };
  });

  it('crea el cliente admin sin sesión persistente', () => {
    new SupabaseAdminService();

    expect(createClient).toHaveBeenCalledWith(
      'https://proyecto.supabase.co',
      'service-role',
      { auth: { autoRefreshToken: false, persistSession: false } },
    );
  });

  describe('sin service role key configurada', () => {
    beforeEach(() => {
      delete process.env['SUPABASE_SERVICE_ROLE_KEY'];
    });

    it('setConfirmedPhone no hace nada (solo avisa)', async () => {
      const service = new SupabaseAdminService();

      await expect(
        service.setConfirmedPhone('auth-1', '+59170000000'),
      ).resolves.toEqual({ ok: true });
      expect(createClient).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalled();
    });

    it('no libera números ni sabe cómo entra una cuenta', async () => {
      const service = new SupabaseAdminService();

      await expect(
        service.releasePhone('auth-1', '+59170000000'),
      ).resolves.toBe(false);
      await expect(service.hasEmailLogin('auth-1')).resolves.toBeNull();
    });

    it('createPhoneUser responde 503', async () => {
      await expect(
        new SupabaseAdminService().createPhoneUser('+59170000000', 'clave'),
      ).rejects.toThrow(ServiceUnavailableException);
    });
  });

  // Supabase no deja vaciar el teléfono de una cuenta: se cambia por uno imposible.
  describe('releasePhone', () => {
    const PHONE = '+59170000000';

    it('reemplaza el número por uno que no puede existir', async () => {
      admin.getUserById.mockResolvedValue({
        data: { user: { phone: '59170000000' } },
      });
      admin.updateUserById.mockResolvedValue({ error: null });

      await expect(
        new SupabaseAdminService().releasePhone('auth-1', PHONE),
      ).resolves.toBe(true);
      expect(admin.updateUserById).toHaveBeenCalledWith('auth-1', {
        phone: expect.stringMatching(/^\+999\d{12}$/) as string,
        phone_confirm: true,
      });
    });

    it('no toca una cuenta que entra con otro número', async () => {
      admin.getUserById.mockResolvedValue({
        data: { user: { phone: '59171111111' } },
      });

      await expect(
        new SupabaseAdminService().releasePhone('auth-1', PHONE),
      ).resolves.toBe(false);
      expect(admin.updateUserById).not.toHaveBeenCalled();
    });

    it('si Supabase falla devuelve false y lo registra', async () => {
      admin.getUserById.mockResolvedValue({
        data: { user: { phone: '59170000000' } },
      });
      admin.updateUserById.mockResolvedValue({ error: new Error('caído') });

      await expect(
        new SupabaseAdminService().releasePhone('auth-1', PHONE),
      ).resolves.toBe(false);
      expect(error).toHaveBeenCalled();
    });
  });

  it.each([
    [{ email: 'a@b.com' }, true],
    [{ email: '' }, false],
    [null, null],
  ])('hasEmailLogin con %j es %s', async (user, expected) => {
    admin.getUserById.mockResolvedValue({ data: { user } });

    await expect(
      new SupabaseAdminService().hasEmailLogin('auth-1'),
    ).resolves.toBe(expected);
  });

  describe('setConfirmedPhone', () => {
    it('confirma el teléfono sin mandar SMS', async () => {
      admin.updateUserById.mockResolvedValue({ error: null });

      await expect(
        new SupabaseAdminService().setConfirmedPhone('auth-1', '+59170000000'),
      ).resolves.toEqual({ ok: true });

      expect(admin.updateUserById).toHaveBeenCalledWith('auth-1', {
        phone: '+59170000000',
        phone_confirm: true,
      });
      expect(error).not.toHaveBeenCalled();
    });

    it('si Supabase falla por otro motivo, lo registra y devuelve "unknown" sin lanzar', async () => {
      admin.updateUserById.mockResolvedValue({
        error: { message: 'boom', status: 502 },
      });

      await expect(
        new SupabaseAdminService().setConfirmedPhone('auth-1', '+59170000000'),
      ).resolves.toEqual({ ok: false, reason: 'unknown' });
      expect(error).toHaveBeenCalled();
    });

    // CLI-143: updateUserById con un teléfono de otra cuenta responde este
    // 500 genérico, sin código (verificado contra Supabase real).
    it('el 500 "Error updating user" de un teléfono repetido es "phone_in_use"', async () => {
      admin.updateUserById.mockResolvedValue({
        error: { message: 'Error updating user', status: 500 },
      });

      await expect(
        new SupabaseAdminService().setConfirmedPhone('auth-1', '+59170000000'),
      ).resolves.toEqual({ ok: false, reason: 'phone_in_use' });
    });

    it('el código phone_exists también es "phone_in_use"', async () => {
      admin.updateUserById.mockResolvedValue({
        error: { message: 'Phone exists', status: 422, code: 'phone_exists' },
      });

      await expect(
        new SupabaseAdminService().setConfirmedPhone('auth-1', '+59170000000'),
      ).resolves.toEqual({ ok: false, reason: 'phone_in_use' });
    });
  });

  describe('createPhoneUser', () => {
    it('crea la cuenta con el teléfono ya confirmado', async () => {
      admin.createUser.mockResolvedValue({
        data: { user: { id: 'auth-nuevo' } },
        error: null,
      });

      await expect(
        new SupabaseAdminService().createPhoneUser('+59170000000', 'clave'),
      ).resolves.toEqual({ authUserId: 'auth-nuevo' });
      expect(admin.createUser).toHaveBeenCalledWith({
        phone: '+59170000000',
        password: 'clave',
        phone_confirm: true,
      });
    });

    it('teléfono ya registrado → 409', async () => {
      admin.createUser.mockResolvedValue({
        data: { user: null },
        error: { code: 'phone_exists' },
      });

      await expect(
        new SupabaseAdminService().createPhoneUser('+59170000000', 'clave'),
      ).rejects.toThrow(ConflictException);
    });

    it('cualquier otro error → 503', async () => {
      admin.createUser.mockResolvedValue({
        data: { user: null },
        error: { code: 'unexpected_failure' },
      });

      await expect(
        new SupabaseAdminService().createPhoneUser('+59170000000', 'clave'),
      ).rejects.toThrow('No se pudo crear la cuenta');
      expect(error).toHaveBeenCalled();
    });
  });

  describe('hasSignedIn', () => {
    const found = (last_sign_in_at: string | null) => ({
      data: { user: { last_sign_in_at } },
      error: null,
    });

    it('dice si la cuenta entró alguna vez', async () => {
      const service = new SupabaseAdminService();
      admin.getUserById.mockResolvedValueOnce(found('2026-12-30'));
      await expect(service.hasSignedIn('auth-1')).resolves.toBe(true);
      admin.getUserById.mockResolvedValueOnce(found(null));
      await expect(service.hasSignedIn('auth-1')).resolves.toBe(false);
    });

    it('una cuenta borrada no entró; un error de Supabase es "no se sabe"', async () => {
      const service = new SupabaseAdminService();
      admin.getUserById.mockResolvedValueOnce({
        data: { user: null },
        error: { status: 404 },
      });
      await expect(service.hasSignedIn('auth-1')).resolves.toBe(false);
      admin.getUserById.mockResolvedValueOnce({
        data: { user: null },
        error: { status: 500 },
      });
      await expect(service.hasSignedIn('auth-1')).resolves.toBeNull();
    });
  });

  describe('findLogin', () => {
    const user = (over: Record<string, unknown>) => ({
      id: 'otro',
      email: 'otro@b.com',
      phone: '',
      last_sign_in_at: null,
      app_metadata: {},
      ...over,
    });
    const page = (users: unknown[]) => ({ data: { users }, error: null });

    it('busca por correo, sin importar mayúsculas, y dice si entra con Google', async () => {
      admin.listUsers.mockResolvedValue(
        page([
          user({}),
          user({
            id: 'auth-1',
            email: 'a@b.com',
            last_sign_in_at: '2026-12-30',
            app_metadata: { providers: ['google'] },
          }),
        ]),
      );

      await expect(
        new SupabaseAdminService().findLogin({ email: 'A@b.com' }),
      ).resolves.toEqual({
        authUserId: 'auth-1',
        hasSignedIn: true,
        usesGoogle: true,
      });
    });

    it('busca por teléfono en todas las páginas', async () => {
      admin.listUsers
        .mockResolvedValueOnce(
          page(Array.from({ length: 1000 }, () => user({}))),
        )
        .mockResolvedValueOnce(
          page([user({ id: 'auth-2', phone: '59170000000' })]),
        );

      await expect(
        new SupabaseAdminService().findLogin({ phone: '+59170000000' }),
      ).resolves.toEqual({
        authUserId: 'auth-2',
        hasSignedIn: false,
        usesGoogle: false,
      });
      expect(admin.listUsers).toHaveBeenLastCalledWith({
        page: 2,
        perPage: 1000,
      });
    });

    it('null si no está o si Supabase falla', async () => {
      const service = new SupabaseAdminService();
      admin.listUsers.mockResolvedValueOnce(page([user({})]));
      await expect(service.findLogin({ email: 'x@b.com' })).resolves.toBeNull();
      admin.listUsers.mockResolvedValueOnce({
        data: { users: [] },
        error: { status: 500 },
      });
      await expect(service.findLogin({ email: 'x@b.com' })).resolves.toBeNull();
      expect(error).toHaveBeenCalled();
    });
  });

  describe('createEmailUser (CLI-242)', () => {
    const create = () =>
      new SupabaseAdminService().createEmailUser('a@b.com', 'secret123');

    it('crea la cuenta sin confirmar y después pide el link: Supabase no manda su correo', async () => {
      admin.createUser.mockResolvedValue({
        data: { user: { id: 'uid-1' } },
        error: null,
      });
      admin.generateLink.mockResolvedValue({
        data: { properties: { hashed_token: 'hash-1' } },
        error: null,
      });

      await expect(create()).resolves.toEqual({
        authUserId: 'uid-1',
        hashedToken: 'hash-1',
      });
      expect(admin.createUser).toHaveBeenCalledWith({
        email: 'a@b.com',
        password: 'secret123',
        email_confirm: false,
      });
      expect(admin.generateLink).toHaveBeenCalledWith({
        type: 'signup',
        email: 'a@b.com',
      });
    });

    it.each([
      ['email_exists', ConflictException],
      ['weak_password', BadRequestException],
      ['unexpected_failure', ServiceUnavailableException],
    ])('%s se traduce a un error que se entiende', async (code, expected) => {
      admin.createUser.mockResolvedValue({
        data: { user: null },
        error: { code },
      });

      await expect(create()).rejects.toThrow(expected);
      expect(admin.generateLink).not.toHaveBeenCalled();
    });

    it('si no se pudo armar el link, no deja la cuenta suelta', async () => {
      admin.createUser.mockResolvedValue({
        data: { user: { id: 'uid-1' } },
        error: null,
      });
      admin.generateLink.mockResolvedValue({
        data: null,
        error: { code: 'unexpected_failure', status: 500 },
      });
      admin.deleteUser.mockResolvedValue({ error: null });

      await expect(create()).rejects.toThrow(ServiceUnavailableException);
      expect(admin.deleteUser).toHaveBeenCalledWith('uid-1');
    });
  });

  describe('createEmailConfirmation (CLI-242)', () => {
    it('genera un token nuevo para una cuenta sin confirmar, sin contraseña', async () => {
      admin.getUserById.mockResolvedValue({
        data: { user: { email: 'a@b.com', email_confirmed_at: null } },
        error: null,
      });
      admin.generateLink.mockResolvedValue({
        data: { properties: { hashed_token: 'hash-2' } },
        error: null,
      });

      await expect(
        new SupabaseAdminService().createEmailConfirmation('uid-1'),
      ).resolves.toEqual({ email: 'a@b.com', hashedToken: 'hash-2' });
      expect(admin.generateLink).toHaveBeenCalledWith({
        type: 'signup',
        email: 'a@b.com',
      });
    });

    it('no hace nada si la cuenta ya está confirmada o no existe', async () => {
      admin.getUserById.mockResolvedValueOnce({
        data: { user: { email: 'a@b.com', email_confirmed_at: '2026-10-07' } },
        error: null,
      });
      admin.getUserById.mockResolvedValueOnce({
        data: { user: null },
        error: { status: 404 },
      });
      const service = new SupabaseAdminService();

      await expect(
        service.createEmailConfirmation('uid-1'),
      ).resolves.toBeNull();
      await expect(
        service.createEmailConfirmation('uid-2'),
      ).resolves.toBeNull();
      expect(admin.generateLink).not.toHaveBeenCalled();
    });
  });

  describe('deleteUser (CLI-242)', () => {
    it('borra la cuenta y nunca lanza aunque Supabase falle', async () => {
      admin.deleteUser.mockResolvedValue({ error: { status: 500 } });

      await expect(
        new SupabaseAdminService().deleteUser('uid-1'),
      ).resolves.toBeUndefined();
      expect(admin.deleteUser).toHaveBeenCalledWith('uid-1');
      expect(error).toHaveBeenCalled();
    });
  });

  describe('createRecoveryLink (CLI-243)', () => {
    it('genera el token de recuperación sin que Supabase mande su correo', async () => {
      admin.generateLink.mockResolvedValue({
        data: { properties: { hashed_token: 'hash-r' } },
        error: null,
      });

      await expect(
        new SupabaseAdminService().createRecoveryLink('a@b.com'),
      ).resolves.toBe('hash-r');
      expect(admin.generateLink).toHaveBeenCalledWith({
        type: 'recovery',
        email: 'a@b.com',
      });
    });

    it('sin cuenta con ese correo devuelve null (verificado: 404 user_not_found)', async () => {
      admin.generateLink.mockResolvedValue({
        data: null,
        error: { code: 'user_not_found', status: 404 },
      });

      await expect(
        new SupabaseAdminService().createRecoveryLink('a@b.com'),
      ).resolves.toBeNull();
    });

    it('otro error da 503', async () => {
      admin.generateLink.mockResolvedValue({
        data: null,
        error: { code: 'unexpected_failure', status: 500 },
      });

      await expect(
        new SupabaseAdminService().createRecoveryLink('a@b.com'),
      ).rejects.toThrow(ServiceUnavailableException);
    });
  });

  describe('setPassword (CLI-244)', () => {
    it('cambia la contraseña de la cuenta por id', async () => {
      admin.updateUserById.mockResolvedValue({ error: null });

      await new SupabaseAdminService().setPassword('auth-1', 'una-clave-nueva');

      expect(admin.updateUserById).toHaveBeenCalledWith('auth-1', {
        password: 'una-clave-nueva',
      });
    });

    it('una contraseña débil da 400 con un mensaje para el paciente', async () => {
      admin.updateUserById.mockResolvedValue({
        error: { code: 'weak_password', status: 422 },
      });

      await expect(
        new SupabaseAdminService().setPassword('auth-1', '12345678'),
      ).rejects.toThrow(BadRequestException);
    });

    it('otro error da 503 y queda en el log', async () => {
      admin.updateUserById.mockResolvedValue({
        error: { code: 'unexpected_failure', status: 500 },
      });

      await expect(
        new SupabaseAdminService().setPassword('auth-1', 'una-clave-nueva'),
      ).rejects.toThrow(ServiceUnavailableException);
      expect(error).toHaveBeenCalled();
    });

    it('sin service role key responde 503', async () => {
      delete process.env['SUPABASE_SERVICE_ROLE_KEY'];

      await expect(
        new SupabaseAdminService().setPassword('auth-1', 'una-clave-nueva'),
      ).rejects.toThrow(ServiceUnavailableException);
    });
  });
});
