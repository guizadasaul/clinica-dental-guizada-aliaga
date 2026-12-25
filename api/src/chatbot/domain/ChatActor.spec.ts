import { UserRole } from '../../auth/domain/value-objects/UserRole';
import {
  actorRole,
  ANONYMOUS_ROLE,
  isAdminDelegate,
  seesClinic,
} from './ChatActor';
import type { ChatActor } from './ChatActor';
import { ChatChannel } from './ChatChannel';

describe('actorRole', () => {
  it('returns anonymous for an anonymous actor', () => {
    expect(actorRole({ kind: 'anonymous' })).toBe(ANONYMOUS_ROLE);
  });

  it.each([UserRole.PATIENT, UserRole.ODONTOLOGIST, UserRole.ADMIN])(
    'returns the app role %s for a user actor',
    (role) => {
      expect(
        actorRole({ kind: 'user', userId: 'u1', role, patientId: null }),
      ).toBe(role);
    },
  );
});

describe('el permiso de administrador en el asistente', () => {
  const user = (role: UserRole, adminAccess?: boolean): ChatActor => ({
    kind: 'user',
    userId: 'u1',
    role,
    patientId: null,
    ...(adminAccess === undefined ? {} : { adminAccess }),
  });

  it('lo tiene un doctor con la marca', () => {
    expect(isAdminDelegate(user(UserRole.ODONTOLOGIST, true))).toBe(true);
  });

  it.each<[string, ChatActor]>([
    ['un doctor sin la marca', user(UserRole.ODONTOLOGIST)],
    ['un doctor con la marca en false', user(UserRole.ODONTOLOGIST, false)],
    ['un paciente con la marca', user(UserRole.PATIENT, true)],
    ['el administrador con la marca', user(UserRole.ADMIN, true)],
    ['un visitante', { kind: 'anonymous' }],
  ])('no lo tiene %s', (_who, actor) => {
    expect(isAdminDelegate(actor)).toBe(false);
  });

  it('ven la clínica entera el administrador y el doctor con el permiso', () => {
    expect(seesClinic(user(UserRole.ADMIN))).toBe(true);
    expect(seesClinic(user(UserRole.ODONTOLOGIST, true))).toBe(true);
  });

  it.each<[string, ChatActor]>([
    ['un doctor sin el permiso', user(UserRole.ODONTOLOGIST)],
    ['un paciente con la marca', user(UserRole.PATIENT, true)],
    ['un visitante', { kind: 'anonymous' }],
  ])('no la ve %s', (_who, actor) => {
    expect(seesClinic(actor)).toBe(false);
  });
});

describe('ChatChannel', () => {
  it('has the web and whatsapp channels', () => {
    expect(Object.values(ChatChannel)).toEqual(['web', 'whatsapp']);
  });
});
