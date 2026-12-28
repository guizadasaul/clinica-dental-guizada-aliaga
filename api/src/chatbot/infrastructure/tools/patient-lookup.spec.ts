import type { PatientsService } from '../../../patients/application/patients.service';
import {
  DOCTOR_ID,
  OTHER_DOCTOR_ID,
  patientRow,
  ROW_WITHOUT_RECORD,
} from '../../application/testing/doctor-fixtures';
import {
  ageOf,
  ambiguousPatients,
  candidateView,
  clinicToday,
  loadPatients,
  patientNotFound,
  resolvePatient,
  scopeFor,
  searchPatients,
} from './patient-lookup';
import type { PatientCandidate } from './patient-lookup';

function candidate(
  patientId: string,
  name: string,
  extra: Partial<PatientCandidate> = {},
): PatientCandidate {
  return {
    patientId,
    name,
    phone: null,
    birthDate: null,
    documentDigits: '',
    mine: true,
    ...extra,
  };
}

const NOW = new Date('2026-12-24T15:00:00Z'); // 11:00 en la clínica

describe('buscador de pacientes del asistente', () => {
  describe('scopeFor', () => {
    it.each([
      ['session', 'clinic'],
      ['linked', 'clinic'],
      ['phone', 'assigned'],
      ['none', 'assigned'],
    ] as const)(
      'con certeza "%s" el doctor alcanza a: %s',
      (assurance, scope) => {
        expect(scopeFor({ assurance })).toBe(scope);
      },
    );
  });

  describe('loadPatients', () => {
    const findAll = jest.fn();
    const service = { findAll } as unknown as PatientsService;

    beforeEach(() => {
      findAll.mockReset().mockResolvedValue([
        patientRow({
          id: 'p-ana',
          firstName: 'Ana',
          lastNamePaternal: 'Rojas',
          lastNameMaternal: 'Vaca',
          phone: '+59170000001',
          birthDate: new Date('1990-05-10T00:00:00Z'),
          dni: '7.654.482-LP',
        }),
        ROW_WITHOUT_RECORD,
        patientRow({
          id: 'p-luis',
          firstName: 'Luis',
          lastNamePaternal: 'Paz',
          assignedDoctorId: OTHER_DOCTOR_ID,
        }),
      ]);
    });

    it('en toda la clínica no filtra por doctor y marca cuáles son suyos', async () => {
      const patients = await loadPatients(service, DOCTOR_ID, 'clinic');

      expect(findAll).toHaveBeenCalledWith(undefined);
      expect(patients).toEqual([
        {
          patientId: 'p-ana',
          name: 'Ana Rojas Vaca',
          phone: '+59170000001',
          birthDate: new Date('1990-05-10T00:00:00Z'),
          documentDigits: '7654482',
          mine: true,
        },
        {
          patientId: 'p-luis',
          name: 'Luis Paz',
          phone: null,
          birthDate: null,
          documentDigits: '',
          mine: false,
        },
      ]);
    });

    it('con alcance "assigned" le pide al servicio solo los asignados a ese doctor', async () => {
      await loadPatients(service, DOCTOR_ID, 'assigned');

      expect(findAll).toHaveBeenCalledWith(DOCTOR_ID);
    });
  });

  describe('searchPatients', () => {
    const list = [
      candidate('1', 'Carla Mendoza', { documentDigits: '7654482' }),
      candidate('2', 'Jorge Mendoza Rojas', { documentDigits: '5550111' }),
      candidate('3', 'Sofía Quispe', { documentDigits: '9000482' }),
      candidate('4', 'Carla Mendoza', { documentDigits: '1234567' }),
    ];

    it.each([
      ['mendoza', ['1', '2', '4']],
      ['MENDOZA ROJAS', ['2']],
      ['sofia', ['3']],
      ['Rodrigo', []],
      ['   ', []],
      // Un número es el final del documento: distingue a dos tocayas.
      ['Carla Mendoza 482', ['1']],
      ['carla 567', ['4']],
      ['482', ['1', '3']],
      // Un solo dígito no alcanza para ser un documento: se busca en el nombre.
      ['carla 4', []],
    ])('"%s" → %j', (query, ids) => {
      expect(searchPatients(list, query).map((p) => p.patientId)).toEqual(ids);
    });
  });

  describe('resolvePatient', () => {
    const list = [
      candidate('1', 'Juan Pérez'),
      candidate('2', 'Juan Pérez Gómez'),
      candidate('3', 'Ana Rojas', { documentDigits: '111482' }),
      candidate('4', 'Ana Rojas', { documentDigits: '222913' }),
    ];

    it('uno solo coincide: es ese', () => {
      expect(resolvePatient(list, 'gomez')).toEqual({
        kind: 'one',
        patient: list[1],
      });
    });

    it('varios contienen las palabras pero uno se llama exactamente así: es ese', () => {
      expect(resolvePatient(list, '  juan   perez ')).toEqual({
        kind: 'one',
        patient: list[0],
      });
    });

    it('dos con el mismo nombre exacto: no se elige, se devuelven los candidatos', () => {
      expect(resolvePatient(list, 'Ana Rojas')).toEqual({
        kind: 'many',
        candidates: [list[2], list[3]],
      });
    });

    it('el final del documento desempata', () => {
      expect(resolvePatient(list, 'Ana Rojas 913')).toEqual({
        kind: 'one',
        patient: list[3],
      });
    });

    it('nadie coincide', () => {
      expect(resolvePatient(list, 'Rodrigo')).toEqual({ kind: 'none' });
    });
  });

  describe('ageOf', () => {
    it.each([
      ['1990-12-24', 36],
      ['1990-12-25', 35],
      ['2026-12-24', 0],
    ])('nacido el %s tiene %i años', (born, age) => {
      expect(ageOf(new Date(`${born}T00:00:00Z`), NOW)).toBe(age);
    });

    it('sin fecha de nacimiento, o con una futura, no inventa una edad', () => {
      expect(ageOf(null, NOW)).toBeNull();
      expect(ageOf(new Date('2030-01-01T00:00:00Z'), NOW)).toBeNull();
    });

    it('usa el día de la clínica, no el de UTC', () => {
      // 02:00 UTC del 25 todavía es 24 en la clínica: aún no cumplió.
      const lateNight = new Date('2026-12-25T02:00:00Z');

      expect(ageOf(new Date('2000-12-25T00:00:00Z'), lateNight)).toBe(25);
    });
  });

  describe('lo que ve el modelo de un candidato', () => {
    it('nombre, edad, final del documento y si es suyo: nunca el id ni el documento entero', () => {
      const view = candidateView(
        candidate('p-ana', 'Ana Rojas', {
          birthDate: new Date('1990-05-10T00:00:00Z'),
          documentDigits: '7654482',
          mine: false,
          phone: '+59170000001',
        }),
        NOW,
      );

      expect(view).toEqual({
        name: 'Ana Rojas',
        age: 36,
        documentEnding: '482',
        assignedToThisDoctor: false,
      });
      expect(JSON.stringify(view)).not.toContain('p-ana');
      expect(JSON.stringify(view)).not.toContain('7654');
    });

    it('sin fecha de nacimiento ni documento suficiente, esos datos no van', () => {
      expect(
        candidateView(
          candidate('p', 'Luis Paz', { documentDigits: '12' }),
          NOW,
        ),
      ).toEqual({ name: 'Luis Paz', assignedToThisDoctor: true });
    });

    it('con muchos candidatos muestra 8 y dice cuántos hay', () => {
      const many = Array.from({ length: 11 }, (_, i) =>
        candidate(`p${i}`, `Ana Rojas ${i}`),
      );

      const output = ambiguousPatients(many, NOW);

      expect(output).toMatchObject({ ambiguous: true, total: 11 });
      expect(output.candidates).toHaveLength(8);
      expect(output.note).toContain('documentEnding');
    });
  });

  describe('patientNotFound', () => {
    it('con solo los asignados, lo aclara: puede existir en la clínica', () => {
      expect(patientNotFound('assigned')).toEqual({
        error: 'patient_not_found',
        note: expect.stringContaining('asignado') as unknown,
      });
    });

    it('en toda la clínica, sugiere revisar el nombre o darle hora desde la Agenda', () => {
      expect(patientNotFound('clinic').note).toContain('Agenda del panel');
    });
  });

  it('clinicToday es el día de la clínica, con días de más o de menos', () => {
    const lateNight = new Date('2026-12-25T02:00:00Z');

    expect(clinicToday(lateNight)).toBe('2026-12-24');
    expect(clinicToday(lateNight, 8)).toBe('2027-01-01');
    expect(clinicToday(lateNight, -1)).toBe('2026-12-23');
  });
});
