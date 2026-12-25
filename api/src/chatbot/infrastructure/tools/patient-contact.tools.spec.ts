import type { AppointmentsService } from '../../../appointments/application/appointments.service';
import type { PatientAppointment } from '../../../appointments/domain/PatientAppointment';
import type { UserRepository } from '../../../auth/domain/UserRepository';
import { User } from '../../../auth/domain/User';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { PatientsService } from '../../../patients/application/patients.service';
import type { PatientWithUser } from '../../../patients/domain/PatientWithUser';
import { patientRecord } from '../../application/testing/clinical-fixtures';
import { doctorActor } from '../../application/testing/doctor-fixtures';
import {
  toolContext,
  WEB_SESSION,
  WHATSAPP_PHONE,
} from '../../application/testing/tool-contexts';
import type { ChatActor } from '../../domain/ChatActor';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { isProposalTool, toolFeatures } from '../../domain/toolPermissions';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';
import { ContactMyDoctorTool } from './patient-contact.tools';

const patient: ChatActor = {
  kind: 'user',
  userId: 'u-ana',
  role: UserRole.PATIENT,
  patientId: 'p-ana',
};

// Jueves 24 de diciembre de 2026, 11:00 en La Paz.
const NOW = new Date('2026-12-24T15:00:00Z');
const LUCIA = { name: 'Dra. Lucía Mamani', whatsapp: '+59170000001' };
const ARIEL = { name: 'Dr. Ariel Guizada', whatsapp: '+59170000002' };
const HOW = 'el mensaje ya va escrito, solo envíalo';
const CONTACTS =
  'Dr. Ariel Guizada (+591 674 02602) o Dra. Marylu Aliaga (+591 577 29544)';

function appointment(
  at: string,
  doctor: { name: string | null; whatsapp: string | null } = LUCIA,
): PatientAppointment {
  return {
    id: `a-${at}`,
    appointmentDatetime: new Date(at),
    durationMinutes: 30,
    doctorName: doctor.name,
    doctorWhatsapp: doctor.whatsapp,
    treatmentName: 'Limpieza',
    status: 'confirmed',
  };
}

// Martes 29 a las 10:30 y jueves 31 a las 16:00, hora de Bolivia.
const TUESDAY = '2026-12-29T14:30:00Z';
const THURSDAY = '2026-12-31T20:00:00Z';

function doctorUser(overrides: Partial<User> = {}): User {
  const at = new Date('2026-01-01T12:00:00Z');
  return new User(
    overrides.id ?? 'doctor-1',
    'auth-doctor',
    'doctora@example.com',
    overrides.role ?? UserRole.ODONTOLOGIST,
    overrides.displayName === undefined
      ? 'Dra. Marylu Aliaga'
      : overrides.displayName,
    overrides.phone === undefined ? '70000009' : overrides.phone,
    null,
    overrides.isActive ?? true,
    at,
    at,
  );
}

/** La ficha de Ana Rojas, con o sin doctor asignado. */
function record(assignedDoctorId: string | null = null): PatientWithUser {
  const base = patientRecord();
  return {
    ...base,
    patient: { ...base.patient, assignedDoctorId },
  } as PatientWithUser;
}

function whatsappLink(number: string, message: string): string {
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

describe('contact_my_doctor: el paciente le escribe a su doctor', () => {
  const appointmentsService = { getPatientAppointments: jest.fn() };
  const patientsService = { findOneWithUser: jest.fn() };
  const userRepo = { findById: jest.fn() };
  const tool = () =>
    new ContactMyDoctorTool(
      appointmentsService as unknown as AppointmentsService,
      patientsService as unknown as PatientsService,
      userRepo as unknown as UserRepository,
    );

  function given(data: {
    upcoming?: PatientAppointment[];
    past?: PatientAppointment[];
    assigned?: User | null;
    file?: PatientWithUser;
  }): void {
    patientsService.findOneWithUser.mockResolvedValue(
      data.file ?? record(data.assigned === undefined ? null : 'doctor-1'),
    );
    userRepo.findById.mockResolvedValue(data.assigned ?? null);
    appointmentsService.getPatientAppointments.mockImplementation(
      (_id: string, scope: string) =>
        Promise.resolve(
          scope === 'upcoming' ? (data.upcoming ?? []) : (data.past ?? []),
        ),
    );
  }

  const run = (
    args: {
      intent: 'change' | 'cancel' | 'request';
      date?: string;
      time?: string;
    },
    context = WEB_SESSION,
    actor: ChatActor = patient,
  ): Promise<ToolOutputWithLinks> =>
    tool().execute(actor, args, context) as Promise<ToolOutputWithLinks>;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(NOW);
  });

  afterEach(() => jest.useRealTimers());

  describe('cambiar o cancelar una cita', () => {
    it('con una sola cita deja el botón al WhatsApp del doctor de esa cita, con el mensaje ya escrito', async () => {
      given({ upcoming: [appointment(TUESDAY)] });

      const result = await run({ intent: 'change' });

      expect(result).toBeInstanceOf(ToolOutputWithLinks);
      expect(result.finalReply).toBe(
        `Tu cita del martes, 29 de diciembre a las 10:30 es con Dra. Lucía Mamani. Para cambiarla, escríbele por WhatsApp con el link de abajo: ${HOW}.`,
      );
      expect(result.links).toEqual([
        {
          label: 'Escribirle a Dra. Lucía Mamani',
          url: whatsappLink(
            '59170000001',
            'Hola, soy Ana Rojas. Quiero cambiar mi cita del martes, 29 de diciembre a las 10:30.',
          ),
        },
      ]);
      expect(result.attachments).toEqual([]);
      // Sus citas se buscan con el paciente del actor, nunca con un dato del texto.
      expect(appointmentsService.getPatientAppointments).toHaveBeenCalledWith(
        'p-ana',
        'upcoming',
        10,
        NOW,
      );
      expect(patientsService.findOneWithUser).toHaveBeenCalledWith('p-ana');
    });

    it('al modelo no le llega el número del doctor ni nada para reescribir: la respuesta ya está dada', async () => {
      given({ upcoming: [appointment(TUESDAY)] });

      const result = await run({ intent: 'change' });

      expect(result.data).toEqual({ answered: true });
      expect(JSON.stringify(result.data)).not.toContain('5917');
    });

    it('si pidió cancelar, el texto y el mensaje dicen cancelar', async () => {
      given({ upcoming: [appointment(TUESDAY)] });

      const result = await run({ intent: 'cancel' });

      expect(result.finalReply).toContain('Para cancelarla, escríbele');
      expect(result.links[0].url).toBe(
        whatsappLink(
          '59170000001',
          'Hola, soy Ana Rojas. Quiero cancelar mi cita del martes, 29 de diciembre a las 10:30.',
        ),
      );
    });

    it('con varias citas y sin día deja un botón por cita, cada uno al doctor de ESA cita', async () => {
      given({
        upcoming: [appointment(TUESDAY, LUCIA), appointment(THURSDAY, ARIEL)],
      });

      const result = await run({ intent: 'change' });

      expect(result.finalReply).toBe(
        `Tienes 2 citas programadas. Para cambiar una, escríbele a tu doctor por WhatsApp con el link de esa cita: ${HOW}.`,
      );
      expect(result.links).toEqual([
        {
          label: 'mar, 29 dic, 10:30 · Dra. Lucía Mamani',
          url: whatsappLink(
            '59170000001',
            'Hola, soy Ana Rojas. Quiero cambiar mi cita del martes, 29 de diciembre a las 10:30.',
          ),
        },
        {
          label: 'jue, 31 dic, 16:00 · Dr. Ariel Guizada',
          url: whatsappLink(
            '59170000002',
            'Hola, soy Ana Rojas. Quiero cambiar mi cita del jueves, 31 de diciembre a las 16:00.',
          ),
        },
      ]);
    });

    it('si dijo el día, deja solo la cita de ese día', async () => {
      given({
        upcoming: [appointment(TUESDAY, LUCIA), appointment(THURSDAY, ARIEL)],
      });

      const result = await run({ intent: 'cancel', date: '2026-12-31' });

      expect(result.finalReply).toBe(
        `Tu cita del jueves, 31 de diciembre a las 16:00 es con Dr. Ariel Guizada. Para cancelarla, escríbele por WhatsApp con el link de abajo: ${HOW}.`,
      );
      expect(result.links).toHaveLength(1);
      expect(result.links[0].label).toBe('Escribirle a Dr. Ariel Guizada');
      expect(result.links[0].url).toContain('https://wa.me/59170000002?');
    });

    it('el día es el de la clínica: una cita a las 22:00 de Bolivia es de ese día, no del siguiente', async () => {
      // 02:00 UTC del 30 todavía es el 29 a las 22:00 en La Paz.
      given({
        upcoming: [
          appointment('2026-12-30T02:00:00Z', LUCIA),
          appointment(THURSDAY, ARIEL),
        ],
      });

      const result = await run({ intent: 'change', date: '2026-12-29' });

      expect(result.links).toHaveLength(1);
      expect(result.finalReply).toContain(
        'martes, 29 de diciembre a las 22:00',
      );
    });

    it('si ese día no tiene ninguna, le muestra las que sí tiene', async () => {
      given({
        upcoming: [appointment(TUESDAY, LUCIA), appointment(THURSDAY, ARIEL)],
      });

      const result = await run({ intent: 'change', date: '2026-12-30' });

      expect(result.links).toHaveLength(2);
      expect(result.finalReply).toContain('Tienes 2 citas programadas.');
    });

    it('con más de tres citas deja las tres más próximas y dice cuántas son', async () => {
      given({
        upcoming: [
          appointment('2026-12-28T14:00:00Z'),
          appointment(TUESDAY),
          appointment('2026-12-30T14:00:00Z'),
          appointment(THURSDAY),
          appointment('2027-01-04T14:00:00Z'),
        ],
      });

      const result = await run({ intent: 'change' });

      expect(result.links).toHaveLength(3);
      expect(result.links.map((link) => link.label)).toEqual([
        'lun, 28 dic, 10:00 · Dra. Lucía Mamani',
        'mar, 29 dic, 10:30 · Dra. Lucía Mamani',
        'mié, 30 dic, 10:00 · Dra. Lucía Mamani',
      ]);
      expect(result.finalReply).toBe(
        `Tienes 5 citas programadas. Para cambiar una, escríbele a tu doctor por WhatsApp con el link de esa cita: ${HOW}. Te muestro las 3 más próximas.`,
      );
    });

    it('si el doctor de la cita no tiene un número que sirva, da los contactos de la clínica y ningún botón', async () => {
      given({
        upcoming: [appointment(TUESDAY, { ...LUCIA, whatsapp: null })],
      });

      const result = await run({ intent: 'change' });

      expect(result.links).toEqual([]);
      expect(result.finalReply).toBe(
        `Para cambiar tu cita del martes, 29 de diciembre a las 10:30, escribe o llama a ${CONTACTS}.`,
      );
    });

    it('con varias citas, si ningún doctor tiene número, da los contactos de la clínica', async () => {
      given({
        upcoming: [
          appointment(TUESDAY, { ...LUCIA, whatsapp: null }),
          appointment(THURSDAY, { ...ARIEL, whatsapp: null }),
        ],
      });

      const result = await run({ intent: 'cancel' });

      expect(result.links).toEqual([]);
      expect(result.finalReply).toBe(
        `Para cancelar una cita, escribe o llama a ${CONTACTS}.`,
      );
    });

    it('si solo algunos doctores tienen número, deja esos botones y los contactos para las demás', async () => {
      given({
        upcoming: [
          appointment(TUESDAY, LUCIA),
          appointment(THURSDAY, { ...ARIEL, whatsapp: null }),
        ],
      });

      const result = await run({ intent: 'change' });

      expect(result.links).toHaveLength(1);
      expect(result.links[0].url).toContain('https://wa.me/59170000001?');
      expect(result.finalReply).toBe(
        `Tienes 2 citas programadas. Para cambiar una, escríbele a tu doctor por WhatsApp con el link de esa cita: ${HOW}. Si tu cita es con otro doctor, escribe o llama a ${CONTACTS}.`,
      );
    });

    it('una cita sin nombre de doctor igual lleva al número de esa cita', async () => {
      given({
        upcoming: [
          appointment(TUESDAY, { name: null, whatsapp: '+59170000001' }),
        ],
      });

      const result = await run({ intent: 'change' });

      expect(result.links[0].label).toBe('Escribirle a tu doctor');
      expect(result.finalReply).toContain('es con tu doctor.');
    });

    it('sin citas se lo dice y, si tiene doctor, deja el botón para pedir una', async () => {
      given({ upcoming: [], past: [appointment('2026-11-03T14:00:00Z')] });

      const result = await run({ intent: 'cancel' });

      expect(result.finalReply).toBe(
        `No tienes citas programadas. Si quieres pedir una, escríbele a Dra. Lucía Mamani por WhatsApp con el link de abajo: ${HOW}.`,
      );
      expect(result.links).toEqual([
        {
          label: 'Escribirle a Dra. Lucía Mamani',
          url: whatsappLink(
            '59170000001',
            'Hola, soy Ana Rojas. Quiero pedir una cita.',
          ),
        },
      ]);
    });

    it('sin citas y sin ningún doctor, solo dice que no tiene citas', async () => {
      given({});

      const result = await run({ intent: 'change' });

      expect(result.finalReply).toBe('No tienes citas programadas.');
      expect(result.links).toEqual([]);
    });
  });

  describe('pedir una cita', () => {
    it('va a su doctor asignado, aunque su próxima cita sea con otro', async () => {
      given({
        assigned: doctorUser(),
        upcoming: [appointment(TUESDAY, LUCIA)],
      });

      const result = await run({ intent: 'request' });

      expect(userRepo.findById).toHaveBeenCalledWith('doctor-1');
      expect(result.finalReply).toBe(
        `Las citas las coordinas con tu doctor. Escríbele a Dra. Marylu Aliaga por WhatsApp con el link de abajo: ${HOW}.`,
      );
      expect(result.links).toEqual([
        {
          label: 'Escribirle a Dra. Marylu Aliaga',
          // El número guardado sin código de país sale como boliviano.
          url: whatsappLink(
            '59170000009',
            'Hola, soy Ana Rojas. Quiero pedir una cita.',
          ),
        },
      ]);
      // Con el asignado alcanza: no hace falta mirar sus visitas.
      expect(appointmentsService.getPatientAppointments).toHaveBeenCalledTimes(
        1,
      );
    });

    it('con el día y la hora que eligió, el mensaje ya los lleva', async () => {
      given({ assigned: doctorUser() });

      const result = await run({
        intent: 'request',
        date: '2026-12-31',
        time: '16:00',
      });

      expect(result.links[0].url).toBe(
        whatsappLink(
          '59170000009',
          'Hola, soy Ana Rojas. Quiero pedir una cita para el jueves, 31 de diciembre a las 16:00.',
        ),
      );
    });

    it('con solo el día, el mensaje lleva el día', async () => {
      given({ assigned: doctorUser() });

      const result = await run({ intent: 'request', date: '2026-12-31' });

      expect(result.links[0].url).toBe(
        whatsappLink(
          '59170000009',
          'Hola, soy Ana Rojas. Quiero pedir una cita para el jueves, 31 de diciembre.',
        ),
      );
    });

    it.each([
      ['un día que ya pasó', { date: '2026-12-01', time: '10:00' }],
      ['un día que no existe', { date: '2026-02-31' }],
      ['un mes que no existe', { date: '2027-13-01' }],
      ['una hora sin día', { time: '10:00' }],
    ])('ignora %s y pide la cita sin fecha', async (_case, when) => {
      given({ assigned: doctorUser() });

      const result = await run({ intent: 'request', ...when });

      expect(result.links[0].url).toBe(
        whatsappLink(
          '59170000009',
          'Hola, soy Ana Rojas. Quiero pedir una cita.',
        ),
      );
    });

    it.each([
      ['está dado de baja', doctorUser({ isActive: false })],
      ['ya no es doctor', doctorUser({ role: UserRole.PATIENT })],
      ['no tiene número', doctorUser({ phone: null })],
      ['tiene un número que no sirve', doctorUser({ phone: '123' })],
    ])(
      'si su doctor asignado %s, va al de su próxima cita',
      async (_case, assigned) => {
        given({ assigned, upcoming: [appointment(TUESDAY, LUCIA)] });

        const result = await run({ intent: 'request' });

        expect(result.links[0].label).toBe('Escribirle a Dra. Lucía Mamani');
        expect(result.links[0].url).toContain('https://wa.me/59170000001?');
      },
    );

    it('sin asignado ni citas próximas, va al doctor de su última visita', async () => {
      given({ past: [appointment('2026-11-03T14:00:00Z', ARIEL)] });

      const result = await run({ intent: 'request' });

      expect(appointmentsService.getPatientAppointments).toHaveBeenCalledWith(
        'p-ana',
        'past',
        1,
        NOW,
      );
      expect(userRepo.findById).not.toHaveBeenCalled();
      expect(result.links[0].label).toBe('Escribirle a Dr. Ariel Guizada');
      expect(result.links[0].url).toContain('https://wa.me/59170000002?');
    });

    it('si tiene doctor pero ninguno con un número que sirva, da los contactos de la clínica', async () => {
      given({
        assigned: doctorUser({ phone: null }),
        upcoming: [appointment(TUESDAY, { ...LUCIA, whatsapp: null })],
        past: [
          appointment('2026-11-03T14:00:00Z', { ...ARIEL, whatsapp: null }),
        ],
      });

      const result = await run({ intent: 'request' });

      expect(result.links).toEqual([]);
      expect(result.finalReply).toBe(
        `Para pedir una cita, escribe o llama a ${CONTACTS}.`,
      );
    });

    it('si todavía no lo atendió nadie, no cierra el turno: el modelo le ofrece los horarios y la reserva', async () => {
      given({});

      const result = await tool().execute(
        patient,
        { intent: 'request' },
        WEB_SESSION,
      );

      expect(result).not.toBeInstanceOf(ToolOutputWithLinks);
      expect(result).toEqual({
        noDoctor: true,
        note: expect.stringContaining('get_booking_link') as string,
      });
    });
  });

  describe('quién es el paciente', () => {
    it.each<[string, ChatActor]>([
      ['un paciente sin ficha', { ...patient, patientId: null }],
      ['un visitante', { kind: 'anonymous' }],
      ['un doctor', doctorActor],
      [
        'el administrador',
        { kind: 'user', userId: 'a-1', role: UserRole.ADMIN, patientId: null },
      ],
    ])(
      '%s no obtiene ningún botón ni se consulta nada',
      async (_who, actor) => {
        const result = await tool().execute(
          actor,
          { intent: 'change' },
          WEB_SESSION,
        );

        expect(result).toEqual({
          error: 'no_patient_profile',
          note: expect.stringContaining('get_booking_link') as string,
        });
        expect(patientsService.findOneWithUser).not.toHaveBeenCalled();
        expect(
          appointmentsService.getPatientAppointments,
        ).not.toHaveBeenCalled();
        expect(userRepo.findById).not.toHaveBeenCalled();
      },
    );

    it('firma con el nombre de su ficha; si no lo hay, con el de su cuenta, y si no, sin nombre', async () => {
      const base = patientRecord();
      const withoutFileName = {
        ...base,
        patient: { ...base.patient, firstName: '', lastNamePaternal: '' },
      } as PatientWithUser;
      given({ upcoming: [appointment(TUESDAY)], file: withoutFileName });

      expect((await run({ intent: 'change' })).links[0].url).toContain(
        encodeURIComponent('Hola, soy Ana Rojas. Quiero cambiar'),
      );

      given({
        upcoming: [appointment(TUESDAY)],
        file: { ...withoutFileName, displayName: null },
      });

      expect((await run({ intent: 'change' })).links[0].url).toContain(
        encodeURIComponent('Hola. Quiero cambiar mi cita'),
      );
    });

    it('funciona igual por WhatsApp con el número de su ficha: no muestra nada suyo que no viera ya', async () => {
      given({ upcoming: [appointment(TUESDAY)] });

      const result = await run({ intent: 'change' }, WHATSAPP_PHONE);

      expect(result.links).toHaveLength(1);
      expect(result.finalReply).toContain('Para cambiarla');
    });
  });

  describe('en inglés y en portugués', () => {
    it('la respuesta va en el idioma de la interfaz y el mensaje al doctor, siempre en español', async () => {
      given({ upcoming: [appointment(TUESDAY)] });

      const english = await run(
        { intent: 'cancel' },
        toolContext({ locale: 'en' }),
      );
      const portuguese = await run(
        { intent: 'change' },
        toolContext({ locale: 'pt' }),
      );

      expect(english.finalReply).toBe(
        'Your appointment on Tuesday 29 December at 10:30 is with Dra. Lucía Mamani. To cancel it, message them on WhatsApp with the link below: the message is already written, just send it.',
      );
      expect(english.links[0].label).toBe('Message Dra. Lucía Mamani');
      expect(portuguese.finalReply).toBe(
        'Sua consulta de terça-feira, 29 de dezembro às 10:30 é com Dra. Lucía Mamani. Para alterá-la, escreva pelo WhatsApp com o link abaixo: a mensagem já vai escrita, é só enviar.',
      );
      expect(portuguese.links[0].label).toBe('Escrever para Dra. Lucía Mamani');
      for (const result of [english, portuguese]) {
        expect(result.links[0].url).toContain(
          encodeURIComponent('Hola, soy Ana Rojas. Quiero'),
        );
      }
    });

    it('varias citas, sin citas, pedir una y los contactos también tienen sus tres idiomas', async () => {
      const en = toolContext({ locale: 'en' });
      const pt = toolContext({ locale: 'pt' });
      given({
        upcoming: [
          appointment(TUESDAY, LUCIA),
          appointment(THURSDAY, { ...ARIEL, whatsapp: null }),
        ],
      });
      expect((await run({ intent: 'change' }, en)).finalReply).toBe(
        'You have 2 upcoming appointments. To change one, message your doctor on WhatsApp with the link for that appointment: the message is already written, just send it. If your appointment is with another doctor, message or call Dr. Ariel Guizada (+591 674 02602) or Dra. Marylu Aliaga (+591 577 29544).',
      );
      expect((await run({ intent: 'cancel' }, pt)).finalReply).toBe(
        'Você tem 2 consultas marcadas. Para cancelar uma, escreva para o seu doutor pelo WhatsApp com o link dessa consulta: a mensagem já vai escrita, é só enviar. Se a sua consulta é com outro doutor, escreva ou ligue para Dr. Ariel Guizada (+591 674 02602) ou Dra. Marylu Aliaga (+591 577 29544).',
      );

      given({ upcoming: [], past: [appointment('2026-11-03T14:00:00Z')] });
      expect((await run({ intent: 'change' }, en)).finalReply).toBe(
        'You have no upcoming appointments. If you want to ask for one, message Dra. Lucía Mamani on WhatsApp with the link below: the message is already written, just send it.',
      );
      expect((await run({ intent: 'request' }, pt)).finalReply).toBe(
        'As consultas você combina com o seu doutor. Escreva para Dra. Lucía Mamani pelo WhatsApp com o link abaixo: a mensagem já vai escrita, é só enviar.',
      );

      given({
        upcoming: [appointment(TUESDAY, { ...LUCIA, whatsapp: null })],
      });
      expect((await run({ intent: 'cancel' }, en)).finalReply).toBe(
        'To cancel your appointment on Tuesday 29 December at 10:30, message or call Dr. Ariel Guizada (+591 674 02602) or Dra. Marylu Aliaga (+591 577 29544).',
      );
      expect((await run({ intent: 'request' }, pt)).finalReply).toBe(
        'Para pedir uma consulta, escreva ou ligue para Dr. Ariel Guizada (+591 674 02602) ou Dra. Marylu Aliaga (+591 577 29544).',
      );
    });
  });

  describe('la herramienta y sus argumentos', () => {
    const validator = new ClassValidatorToolArgsValidator();
    const dto = () => tool().argsDto;

    it('no es una propuesta ni depende de un interruptor: no guarda nada', () => {
      expect(isProposalTool('contact_my_doctor')).toBe(false);
      expect(toolFeatures('contact_my_doctor')).toEqual([]);
    });

    it('acepta qué quiere hacer, con el día y la hora bien escritos', async () => {
      for (const intent of ['change', 'cancel', 'request']) {
        await expect(
          validator.validate(dto(), { intent }),
        ).resolves.toMatchObject({ ok: true });
      }
      await expect(
        validator.validate(dto(), {
          intent: 'request',
          date: '2026-12-31',
          time: '16:00',
        }),
      ).resolves.toMatchObject({ ok: true });
      await expect(validator.validate(dto(), {})).resolves.toEqual({
        ok: false,
        fields: ['intent'],
      });
      await expect(
        validator.validate(dto(), {
          intent: 'reschedule',
          date: 'mañana',
          time: '4 pm',
        }),
      ).resolves.toEqual({ ok: false, fields: ['intent', 'date', 'time'] });
    });

    it.each(['patientId', 'doctorId', 'userId', 'phone', 'message', 'doctor'])(
      'no acepta %s: a quién se le escribe y qué se le dice lo decide el servidor',
      async (field) => {
        await expect(
          validator.validate(dto(), { intent: 'change', [field]: 'otro' }),
        ).resolves.toEqual({ ok: false, fields: [field] });
      },
    );
  });
});
