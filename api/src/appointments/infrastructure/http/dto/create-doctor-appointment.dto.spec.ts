import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateDoctorAppointmentDto } from './create-doctor-appointment.dto';

const PATIENT_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

async function invalidFields(body: Record<string, unknown>): Promise<string[]> {
  const errors = await validate(
    plainToInstance(CreateDoctorAppointmentDto, body),
    { whitelist: true, forbidNonWhitelisted: true },
  );
  return errors.map((e) => e.property).sort();
}

describe('CreateDoctorAppointmentDto (CLI-148)', () => {
  it('acepta paciente y horario, con tratamiento, duración y notas opcionales', async () => {
    await expect(
      invalidFields({
        patientId: PATIENT_ID,
        appointmentDatetime: '2026-10-05T09:00:00-04:00',
        treatmentId: PATIENT_ID,
        durationMinutes: 90,
        notes: 'control de brackets',
      }),
    ).resolves.toEqual([]);
  });

  it('exige paciente UUID y horario ISO', async () => {
    await expect(
      invalidFields({ patientId: 'x', appointmentDatetime: 'mañana' }),
    ).resolves.toEqual(['appointmentDatetime', 'patientId']);
  });

  describe('para alguien que todavía no tiene ficha', () => {
    const guest = {
      firstName: 'Lucía',
      lastNamePaternal: 'Vargas',
      phone: '+59170012345',
    };
    const appointmentDatetime = '2026-10-05T09:00:00-04:00';

    it('acepta nombre, apellido y teléfono en vez del paciente', async () => {
      await expect(
        invalidFields({ guest, appointmentDatetime }),
      ).resolves.toEqual([]);
    });

    it.each([undefined, null, ''])(
      'el teléfono es opcional: acepta %p',
      async (phone) => {
        await expect(
          invalidFields({ guest: { ...guest, phone }, appointmentDatetime }),
        ).resolves.toEqual([]);
      },
    );

    it.each([
      ['con un teléfono que no existe', { ...guest, phone: '70012345' }],
      ['sin apellido', { ...guest, lastNamePaternal: undefined }],
      ['con números en el nombre', { ...guest, firstName: 'Lucía 2' }],
      ['con otros campos', { ...guest, email: 'a@b.com' }],
      ['una lista', []],
      ['un texto', 'Lucía Vargas'],
    ])('rechaza a la persona %s', async (_, value) => {
      await expect(
        invalidFields({ guest: value, appointmentDatetime }),
      ).resolves.toEqual(['guest']);
    });

    it('tiene que venir uno de los dos, nunca ambos', async () => {
      await expect(invalidFields({ appointmentDatetime })).resolves.toEqual([
        'patientId',
      ]);
      await expect(
        invalidFields({ guest: null, appointmentDatetime }),
      ).resolves.toEqual(['patientId']);
      await expect(
        invalidFields({ guest, patientId: PATIENT_ID, appointmentDatetime }),
      ).resolves.toEqual(['guest']);
    });
  });

  // CLI-194: duración libre, de 5 en 5, de 5 minutos a 8 horas.
  it.each([5, 15, 45, 75, 90, 270, 480])(
    'acepta una duración de %i minutos',
    async (durationMinutes) => {
      await expect(
        invalidFields({
          patientId: PATIENT_ID,
          appointmentDatetime: '2026-10-05T09:00:00-04:00',
          durationMinutes,
        }),
      ).resolves.toEqual([]);
    },
  );

  it.each([0, 3, 12, 481, 485, -30, 45.5])(
    'rechaza una duración de %s minutos (no es múltiplo de 5 o está fuera de 5 min a 8 h)',
    async (durationMinutes) => {
      await expect(
        invalidFields({
          patientId: PATIENT_ID,
          appointmentDatetime: '2026-10-05T09:00:00-04:00',
          durationMinutes,
        }),
      ).resolves.toEqual(['durationMinutes']);
    },
  );

  it('rechaza un doctorId en el body: el doctor sale siempre del token', async () => {
    await expect(
      invalidFields({
        patientId: PATIENT_ID,
        appointmentDatetime: '2026-10-05T09:00:00-04:00',
        doctorId: PATIENT_ID,
      }),
    ).resolves.toEqual(['doctorId']);
  });

  it('limita el largo de las notas', async () => {
    await expect(
      invalidFields({
        patientId: PATIENT_ID,
        appointmentDatetime: '2026-10-05T09:00:00-04:00',
        notes: 'a'.repeat(501),
      }),
    ).resolves.toEqual(['notes']);
  });
});
