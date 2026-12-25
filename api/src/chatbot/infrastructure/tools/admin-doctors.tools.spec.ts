import { NotFoundException } from '@nestjs/common';
import type { AdminDoctorsService } from '../../../admin/application/admin-doctors.service';
import type {
  AdminDoctorDetail,
  AdminDoctorSummary,
} from '../../../admin/domain/AdminDoctor';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import {
  toolContext,
  WEB_SESSION,
  WHATSAPP_LINKED,
} from '../../application/testing/tool-contexts';
import type { AssistantAdminAccessService } from '../../application/assistant-admin-access.service';
import type { WhatsappAccessService } from '../../application/whatsapp-access.service';
import type { ChatActor } from '../../domain/ChatActor';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { isProposalTool, toolFeatures } from '../../domain/toolPermissions';
import {
  ADMIN_DOCTOR_TOOLS,
  GetClinicDoctorsTool,
} from './admin-doctors.tools';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';

const admin: ChatActor = {
  kind: 'user',
  userId: 'admin-1',
  role: UserRole.ADMIN,
  patientId: null,
};
/** Un doctor al que el administrador le dio su permiso en el asistente. */
const delegate: ChatActor = {
  kind: 'user',
  userId: 'doctor-1',
  role: UserRole.ODONTOLOGIST,
  patientId: null,
  adminAccess: true,
};
const LUCIA_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const PEDRO_ID = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
const RITA_ID = '6fa459ea-ee8a-4ca4-894e-db77e160355e';

function summary(overrides: Partial<AdminDoctorSummary>): AdminDoctorSummary {
  return {
    id: LUCIA_ID,
    displayName: 'Dra. Lucía Mamani',
    firstName: 'Lucía',
    lastNamePaternal: 'Mamani',
    lastNameMaternal: null,
    registrationStatus: 'active',
    email: 'lucia@correo.test',
    phone: '+59170011122',
    specialty: 'Ortodoncia',
    photoUrl: 'https://fotos.test/lucia.jpg',
    displayOrder: 0,
    isBookable: true,
    isActive: true,
    color: '#2563eb',
    ...overrides,
  };
}

const LUCIA = summary({});
const PEDRO = summary({
  id: PEDRO_ID,
  displayName: null,
  firstName: 'Pedro',
  lastNamePaternal: 'Rojas',
  registrationStatus: 'pending',
  email: 'pedro@correo.test',
  phone: null,
  specialty: null,
  isBookable: false,
});
const RITA = summary({
  id: RITA_ID,
  displayName: 'Dra. Rita Flores',
  email: 'rita@correo.test',
  isActive: false,
  isBookable: false,
});

describe('get_clinic_doctors: los doctores como los ve el administrador', () => {
  const doctorsService = {
    findAll: jest.fn(),
    findById: jest.fn(),
    countAssignedPatients: jest.fn(),
  };
  const whatsappAccess = { statusOfDoctor: jest.fn() };
  const adminAccess = { statusOfDoctor: jest.fn() };
  const tool = () =>
    new GetClinicDoctorsTool(
      doctorsService as unknown as AdminDoctorsService,
      whatsappAccess as unknown as WhatsappAccessService,
      adminAccess as unknown as AssistantAdminAccessService,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    doctorsService.findAll.mockResolvedValue([LUCIA, PEDRO, RITA]);
    doctorsService.countAssignedPatients.mockResolvedValue({ [LUCIA_ID]: 12 });
    whatsappAccess.statusOfDoctor.mockImplementation((id: string) =>
      Promise.resolve({
        enabled: true,
        link: id === LUCIA_ID ? { channel: 'whatsapp' } : null,
        clinicalRecord: false,
      }),
    );
    adminAccess.statusOfDoctor.mockImplementation((id: string) =>
      Promise.resolve({ enabled: id === LUCIA_ID }),
    );
  });

  it('exporta la herramienta', () => {
    expect(ADMIN_DOCTOR_TOOLS).toEqual([GetClinicDoctorsTool]);
  });

  it.each<ChatActor>([
    { kind: 'anonymous' },
    {
      kind: 'user',
      userId: 'd1',
      role: UserRole.ODONTOLOGIST,
      patientId: null,
    },
    { kind: 'user', userId: 'p1', role: UserRole.PATIENT, patientId: 'p1' },
    // La marca del permiso solo vale en un doctor.
    {
      kind: 'user',
      userId: 'p2',
      role: UserRole.PATIENT,
      patientId: 'p2',
      adminAccess: true,
    },
  ])(
    'no consulta nada para quien no es el administrador (%p), además de la matriz',
    async (actor) => {
      await expect(tool().execute(actor, {})).resolves.toEqual({
        error: 'not_admin',
      });
      await expect(
        tool().execute(actor, { doctorId: LUCIA_ID }),
      ).resolves.toEqual({ error: 'not_admin' });
      expect(doctorsService.findAll).not.toHaveBeenCalled();
      expect(doctorsService.findById).not.toHaveBeenCalled();
      expect(whatsappAccess.statusOfDoctor).not.toHaveBeenCalled();
      expect(adminAccess.statusOfDoctor).not.toHaveBeenCalled();
    },
  );

  it('lista a cada doctor con su estado, sus pacientes y su WhatsApp', async () => {
    const result = await tool().execute(admin, {}, WHATSAPP_LINKED);

    expect(result).toEqual({
      total: 3,
      doctors: [
        {
          doctorId: LUCIA_ID,
          name: 'Dra. Lucía Mamani',
          specialty: 'Ortodoncia',
          status: 'activo',
          bookableOnWeb: true,
          patients: 12,
          phone: '+59170011122',
          whatsappAssistant: 'vinculado',
          adminPermission: true,
        },
        {
          doctorId: PEDRO_ID,
          name: 'Pedro Rojas',
          specialty: null,
          status: 'invitación sin aceptar: todavía no creó su cuenta',
          bookableOnWeb: false,
          patients: 0,
          phone: null,
          whatsappAssistant: 'sin vincular',
          adminPermission: false,
        },
        {
          doctorId: RITA_ID,
          name: 'Dra. Rita Flores',
          specialty: 'Ortodoncia',
          status: 'dado de baja',
          bookableOnWeb: false,
          patients: 0,
          phone: '+59170011122',
          whatsappAssistant: 'sin acceso: está dado de baja',
          adminPermission: false,
        },
      ],
      note: expect.stringContaining('nunca lo muestres') as string,
    });
  });

  it('nunca le pasa al modelo el correo ni la foto de un doctor', async () => {
    const seen = JSON.stringify(await tool().execute(admin, {}));

    expect(seen).not.toContain('correo.test');
    expect(seen).not.toContain('fotos.test');
    expect(seen).not.toContain('#2563eb');
  });

  it('a un doctor dado de baja no le busca el WhatsApp ni el permiso', async () => {
    await tool().execute(admin, {});

    expect(whatsappAccess.statusOfDoctor).toHaveBeenCalledTimes(2);
    expect(whatsappAccess.statusOfDoctor).not.toHaveBeenCalledWith(RITA_ID);
    expect(adminAccess.statusOfDoctor).toHaveBeenCalledTimes(2);
    expect(adminAccess.statusOfDoctor).not.toHaveBeenCalledWith(RITA_ID);
  });

  describe('el permiso de administrador en el asistente', () => {
    it('si la cuenta ya no figura como doctor, cuenta como que no lo tiene', async () => {
      adminAccess.statusOfDoctor.mockRejectedValue(
        new NotFoundException('Doctor no encontrado'),
      );

      const result = (await tool().execute(admin, {})) as {
        doctors: { adminPermission: boolean }[];
      };

      expect(result.doctors.map((doctor) => doctor.adminPermission)).toEqual([
        false,
        false,
        false,
      ]);
    });

    it('un error que no es «no existe» no se esconde', async () => {
      adminAccess.statusOfDoctor.mockRejectedValue(new Error('sin conexión'));

      await expect(tool().execute(admin, {})).rejects.toThrow('sin conexión');
    });

    it('un doctor que lo tiene recibe la misma lista que el administrador', async () => {
      const asAdmin = await tool().execute(admin, {}, WHATSAPP_LINKED);

      await expect(
        tool().execute(delegate, {}, WHATSAPP_LINKED),
      ).resolves.toEqual(asAdmin);
    });

    it('en la web no le deja botones: «Doctores» es del panel del administrador', async () => {
      doctorsService.findById.mockResolvedValue({
        ...LUCIA,
        bio: null,
        scheduleBlocks: [],
      });

      const list = await tool().execute(delegate, {}, WEB_SESSION);
      const one = await tool().execute(
        delegate,
        { doctorId: LUCIA_ID },
        WEB_SESSION,
      );

      expect(list).not.toBeInstanceOf(ToolOutputWithLinks);
      expect(one).not.toBeInstanceOf(ToolOutputWithLinks);
      expect(JSON.stringify([list, one])).not.toContain('/dashboard/');
      expect(list).toMatchObject({ total: 3 });
    });
  });

  it('dice cuando el administrador le desactivó el asistente por WhatsApp', async () => {
    whatsappAccess.statusOfDoctor.mockResolvedValue({
      enabled: false,
      link: { channel: 'whatsapp' },
      clinicalRecord: false,
    });

    const result = (await tool().execute(admin, {})) as {
      doctors: { whatsappAssistant: string }[];
    };

    expect(result.doctors[0].whatsappAssistant).toBe(
      'desactivado por el administrador',
    );
  });

  it('un doctor sin nombre cargado igual aparece', async () => {
    doctorsService.findAll.mockResolvedValue([
      summary({ displayName: null, firstName: null, lastNamePaternal: null }),
    ]);

    const result = (await tool().execute(admin, {})) as {
      doctors: { name: string }[];
    };

    expect(result.doctors[0].name).toBe('Doctor sin nombre');
  });

  it('si la cuenta de un doctor ya no figura como doctor, lo deja sin vincular', async () => {
    whatsappAccess.statusOfDoctor.mockRejectedValue(
      new NotFoundException('Doctor no encontrado'),
    );

    const result = (await tool().execute(admin, {})) as {
      doctors: { whatsappAssistant: string }[];
    };

    expect(result.doctors[0].whatsappAssistant).toBe('sin vincular');
  });

  it('un error que no es «no existe» no se esconde', async () => {
    whatsappAccess.statusOfDoctor.mockRejectedValue(new Error('sin conexión'));

    await expect(tool().execute(admin, {})).rejects.toThrow('sin conexión');
  });

  it('sin doctores cargados devuelve la lista vacía', async () => {
    doctorsService.findAll.mockResolvedValue([]);
    doctorsService.countAssignedPatients.mockResolvedValue({});

    await expect(tool().execute(admin, {})).resolves.toMatchObject({
      total: 0,
      doctors: [],
    });
  });

  describe('con doctorId', () => {
    const DETAIL: AdminDoctorDetail = {
      ...LUCIA,
      bio: 'Ortodoncista desde 2010.',
      scheduleBlocks: [
        { weekday: 1, start: '09:00', end: '12:30' },
        { weekday: 1, start: '15:00', end: '19:00' },
        { weekday: 6, start: '09:00', end: '13:00' },
        { weekday: 9, start: '09:00', end: '10:00' },
      ],
    };

    beforeEach(() => doctorsService.findById.mockResolvedValue(DETAIL));

    it('devuelve ese doctor con su horario, día por día', async () => {
      const result = await tool().execute(admin, { doctorId: LUCIA_ID });

      expect(doctorsService.findById).toHaveBeenCalledWith(LUCIA_ID);
      expect(doctorsService.findAll).not.toHaveBeenCalled();
      expect(result).toEqual({
        doctor: {
          doctorId: LUCIA_ID,
          name: 'Dra. Lucía Mamani',
          specialty: 'Ortodoncia',
          status: 'activo',
          bookableOnWeb: true,
          patients: 12,
          phone: '+59170011122',
          whatsappAssistant: 'vinculado',
          adminPermission: true,
          schedule: [
            { day: 'lunes', from: '09:00', to: '12:30' },
            { day: 'lunes', from: '15:00', to: '19:00' },
            { day: 'sábado', from: '09:00', to: '13:00' },
            { day: '9', from: '09:00', to: '10:00' },
          ],
        },
        note: expect.any(String) as string,
      });
      expect(JSON.stringify(result)).not.toContain('correo.test');
      expect(JSON.stringify(result)).not.toContain('Ortodoncista desde');
    });

    it('un doctorId que no existe se dice, sin romper el turno', async () => {
      doctorsService.findById.mockRejectedValue(
        new NotFoundException('Doctor no encontrado'),
      );

      await expect(
        tool().execute(admin, { doctorId: PEDRO_ID }),
      ).resolves.toEqual({
        error: 'doctor_not_found',
        note: expect.stringContaining('pide la lista sin doctorId') as string,
      });
    });

    it('otro error al buscarlo no se esconde', async () => {
      doctorsService.findById.mockRejectedValue(new Error('sin conexión'));

      await expect(
        tool().execute(admin, { doctorId: LUCIA_ID }),
      ).rejects.toThrow('sin conexión');
    });
  });

  describe('botones', () => {
    it('en la web la lista lleva el botón a «Doctores»', async () => {
      const result = (await tool().execute(
        admin,
        {},
        WEB_SESSION,
      )) as ToolOutputWithLinks;

      expect(result).toBeInstanceOf(ToolOutputWithLinks);
      expect(result.links).toEqual([
        {
          label: 'Ver doctores',
          url: 'http://localhost:4200/dashboard/doctores',
        },
      ]);
      expect(result.finalReply).toBeNull();
      expect(result.data).toMatchObject({
        total: 3,
        buttons: ['Ver doctores'],
      });
    });

    it('en la web, un doctor lleva el botón a su ficha', async () => {
      doctorsService.findById.mockResolvedValue({
        ...LUCIA,
        bio: null,
        scheduleBlocks: [],
      });

      const result = (await tool().execute(
        admin,
        { doctorId: LUCIA_ID },
        toolContext({ locale: 'en' }),
      )) as ToolOutputWithLinks;

      expect(result.links).toEqual([
        {
          label: 'Open their file',
          url: `http://localhost:4200/dashboard/doctores?vista=editar&doctor=${LUCIA_ID}`,
        },
      ]);
    });

    it('por WhatsApp van los datos solos, sin links', async () => {
      const result = await tool().execute(admin, {}, WHATSAPP_LINKED);

      expect(result).not.toBeInstanceOf(ToolOutputWithLinks);
      expect(result).not.toHaveProperty('buttons');
    });
  });

  it('solo lee: no propone nada ni depende de un interruptor', () => {
    expect(isProposalTool('get_clinic_doctors')).toBe(false);
    expect(toolFeatures('get_clinic_doctors')).toEqual([]);
  });

  describe('argumentos', () => {
    const validator = new ClassValidatorToolArgsValidator();

    it('acepta la lista sin argumentos y un doctorId que sea un uuid', async () => {
      await expect(
        validator.validate(tool().argsDto, {}),
      ).resolves.toMatchObject({ ok: true });
      await expect(
        validator.validate(tool().argsDto, { doctorId: LUCIA_ID }),
      ).resolves.toMatchObject({ ok: true });
      await expect(
        validator.validate(tool().argsDto, { doctorId: 'lucia' }),
      ).resolves.toEqual({ ok: false, fields: ['doctorId'] });
    });

    // Con el modelo real: a «¿qué doctores no aceptaron su invitación?»
    // mandaba doctorId: null y el proveedor rechazaba la llamada entera.
    it('un doctorId null es «todos»: el esquema lo admite y se trata como si no viniera', async () => {
      expect(tool().parameters).toMatchObject({
        properties: { doctorId: { type: ['string', 'null'], format: 'uuid' } },
      });

      const validation = await validator.validate(tool().argsDto, {
        doctorId: null,
      });

      expect(validation).toMatchObject({ ok: true });
      expect(
        (validation as { value: { doctorId?: unknown } }).value.doctorId,
      ).toBeUndefined();
    });

    it.each(['userId', 'patientId', 'role', 'email'])(
      'no acepta %s',
      async (field) => {
        await expect(
          validator.validate(tool().argsDto, { [field]: 'otro' }),
        ).resolves.toEqual({ ok: false, fields: [field] });
      },
    );
  });
});
