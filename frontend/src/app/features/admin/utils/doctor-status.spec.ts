import { doctorSummary } from '../testing/admin-doctor.fixtures';
import { doctorOptionLabel, doctorStatus } from './doctor-status';

describe('doctorStatus', () => {
  it.each([
    [{}, 'active'],
    [{ isBookable: false }, 'hidden'],
    [{ registrationStatus: 'pending' as const, isBookable: false }, 'pending'],
    [{ registrationStatus: 'pending' as const, isActive: false }, 'inactive'],
  ])('%o → %s', (extra, status) => {
    expect(doctorStatus(doctorSummary(extra))).toBe(status);
  });
});

describe('doctorOptionLabel', () => {
  it('suma el estado solo si el doctor no atiende', () => {
    expect(doctorOptionLabel(doctorSummary())).toBe('Dr. Juan Pérez');
    expect(doctorOptionLabel(doctorSummary({ isBookable: false }))).toBe('Dr. Juan Pérez');
    expect(doctorOptionLabel(doctorSummary({ isActive: false }))).toBe('Dr. Juan Pérez (dado de baja)');
    expect(doctorOptionLabel(doctorSummary({ displayName: null, registrationStatus: 'pending' }))).toBe(
      'Sin nombre (pendiente de registro)',
    );
  });
});
