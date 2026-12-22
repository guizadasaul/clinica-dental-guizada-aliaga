import { patientFullName, recordName, recordPhone } from './patient-name';
import type { PatientWithUser } from './patient.model';

describe('patient-name', () => {
  it('une nombre y apellidos, sin el materno si falta', () => {
    expect(patientFullName({ firstName: 'Ana', lastNamePaternal: 'Pérez', lastNameMaternal: 'Rojas' })).toBe(
      'Ana Pérez Rojas',
    );
    expect(patientFullName({ firstName: 'Ana', lastNamePaternal: 'Pérez', lastNameMaternal: null })).toBe('Ana Pérez');
  });

  it('sin ficha usa el nombre y el teléfono de la cuenta', () => {
    const record = { displayName: 'Luis', phone: '+59170000000', patient: null } as PatientWithUser;
    expect(recordName(record)).toBe('Luis');
    expect(recordPhone(record)).toBe('+59170000000');
    expect(recordName({ ...record, displayName: null })).toBe('Sin nombre');
  });
});
