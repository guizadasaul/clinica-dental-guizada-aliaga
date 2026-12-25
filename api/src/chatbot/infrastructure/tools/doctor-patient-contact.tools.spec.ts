import { Logger } from '@nestjs/common';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { PatientsService } from '../../../patients/application/patients.service';
import { ChatActionsService } from '../../application/chat-actions.service';
import { ChatAuditLogger } from '../../application/chat-audit.logger';
import { patientRecord } from '../../application/testing/clinical-fixtures';
import {
  doctorActor,
  patientRow,
} from '../../application/testing/doctor-fixtures';
import { InMemoryChatActionRepository } from '../../application/testing/in-memory-chat-action.repository';
import {
  WEB_SESSION,
  WHATSAPP_LINKED,
} from '../../application/testing/tool-contexts';
import { CHAT_ACTION_KINDS } from '../../domain/ChatAction';
import type { ChatActionHandler } from '../../domain/ChatActionHandler';
import type { ChatActor } from '../../domain/ChatActor';
import type { ActionProposalAttachment } from '../../domain/ChatAttachment';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { isProposalTool, toolFeatures } from '../../domain/toolPermissions';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';
import {
  ProposePatientInviteTool,
  ProposePatientUpdateTool,
} from './doctor-patient-contact.tools';

const NOT_DOCTORS: [string, ChatActor][] = [
  ['un visitante', { kind: 'anonymous' }],
  [
    'un paciente',
    { kind: 'user', userId: 'u-1', role: UserRole.PATIENT, patientId: 'p-1' },
  ],
  [
    'el administrador',
    { kind: 'user', userId: 'a-1', role: UserRole.ADMIN, patientId: null },
  ],
];

describe('datos de contacto e invitación desde el asistente del doctor', () => {
  const originalEnv = process.env;
  const patientsService = {
    findAll: jest.fn(),
    findOneWithUser: jest.fn(),
    updatePatient: jest.fn(),
  };
  let repo: InMemoryChatActionRepository;
  let update: ProposePatientUpdateTool;
  let invite: ProposePatientInviteTool;

  function cardOf(output: unknown): ActionProposalAttachment {
    expect(output).toBeInstanceOf(ToolOutputWithLinks);
    return (output as ToolOutputWithLinks)
      .attachments[0] as ActionProposalAttachment;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      CHAT_ACTIONS_ENABLED: 'true',
      CHAT_CLINICAL_ENABLED: 'true',
    };
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    repo = new InMemoryChatActionRepository();
    const handlers: ChatActionHandler[] = CHAT_ACTION_KINDS.map((kind) => ({
      kind,
      execute: jest.fn(),
      manualLink: jest.fn(),
    }));
    const actions = new ChatActionsService(
      repo,
      handlers,
      new ChatAuditLogger(),
    );
    const service = patientsService as unknown as PatientsService;
    update = new ProposePatientUpdateTool(service, actions);
    invite = new ProposePatientInviteTool(service, actions);
    patientsService.findAll.mockResolvedValue([
      patientRow({ id: 'p-ana', firstName: 'Ana', lastNamePaternal: 'Rojas' }),
    ]);
    patientsService.findOneWithUser.mockResolvedValue(patientRecord());
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it('las dos son propuestas y piden, además, la historia clínica encendida', () => {
    for (const tool of [update, invite]) {
      expect(isProposalTool(tool.name)).toBe(true);
      expect(toolFeatures(tool.name)).toEqual(['actions', 'clinical']);
    }
  });

  describe.each(NOT_DOCTORS)('%s', (_who, actor) => {
    it('no propone ni lee nada, aunque las herramientas se ejecuten', async () => {
      await expect(
        update.execute(
          actor,
          { patient: 'Ana', ciudad: 'La Paz' },
          WEB_SESSION,
        ),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      await expect(
        invite.execute(
          actor,
          { patient: 'Ana', channel: 'email' } as never,
          WEB_SESSION,
        ),
      ).resolves.toEqual({ error: 'not_a_doctor' });

      expect(patientsService.findAll).not.toHaveBeenCalled();
      expect(patientsService.findOneWithUser).not.toHaveBeenCalled();
      expect(repo.actions).toHaveLength(0);
    });
  });

  describe('cambiar datos de contacto', () => {
    const propose = (args: Record<string, unknown>, context = WEB_SESSION) =>
      update.execute(doctorActor, { patient: 'Ana Rojas', ...args }, context);

    it('muestra antes y después de lo que cambia, y no guarda nada', async () => {
      patientsService.findOneWithUser.mockResolvedValue(
        patientRecord({ ciudad: 'Cochabamba' }),
      );

      const card = cardOf(
        await propose({ phone: '+59171234567', ciudad: 'La Paz' }),
      );

      expect(card.title).toBe('Cambio en los datos del paciente');
      expect(card.lines).toEqual([
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Teléfono', value: '+59170012345 → +59171234567' },
        { label: 'Ciudad', value: 'Cochabamba → La Paz' },
      ]);
      expect(card.confirmLabel).toBe('Guardar datos');
      expect(card.note).toBe('Lo demás queda igual.');
      expect(patientsService.updatePatient).not.toHaveBeenCalled();
    });

    it('guarda solo lo que cambia y lo que había, para comprobarlo al confirmar', async () => {
      await propose({ phone: '+59171234567', zona: 'Sopocachi' });

      expect(repo.actions[0]).toMatchObject({
        kind: 'patient_contact_update',
        patientId: 'p-ana',
        payload: {
          patientId: 'p-ana',
          changes: { phone: '+59171234567', zona: 'Sopocachi' },
          previous: { phone: '+59170012345', zona: null },
        },
      });
      expect(repo.actions[0].summary.doneMessage).toBe(
        'Datos actualizados: Ana Rojas',
      );
    });

    it('un dato que estaba vacío se muestra sin flecha', async () => {
      const card = cardOf(await propose({ address: 'Av. Blanco Galindo 123' }));

      expect(card.lines[1]).toEqual({
        label: 'Dirección',
        value: 'Av. Blanco Galindo 123',
      });
    });

    it('si ya tiene cuenta, avisa que pasará a entrar con el teléfono nuevo', async () => {
      patientsService.findOneWithUser.mockResolvedValue(
        patientRecord({ hasAccount: true }),
      );

      const card = cardOf(await propose({ phone: '+59171234567' }));

      expect(card.note).toBe(
        'Ya tiene cuenta: pasará a entrar con este teléfono. Lo demás queda igual.',
      );
    });

    it('con cuenta pero sin tocar el teléfono, no avisa nada del ingreso', async () => {
      patientsService.findOneWithUser.mockResolvedValue(
        patientRecord({ hasAccount: true }),
      );

      const card = cardOf(await propose({ ciudad: 'La Paz' }));

      expect(card.note).toBe('Lo demás queda igual.');
    });

    it('el nombre y el apellido del contacto de emergencia van en una sola fila', async () => {
      patientsService.findOneWithUser.mockResolvedValue(
        patientRecord({
          emergencyFirstName: 'Luis',
          emergencyLastName: 'Rojas',
        }),
      );

      const card = cardOf(
        await propose({
          emergencyFirstName: 'Marta',
          emergencyPhone: '+59170099999',
          emergencyRelationship: 'Madre',
        }),
      );

      expect(card.lines).toEqual([
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Teléfono de emergencia', value: '+59170099999' },
        { label: 'Parentesco', value: 'Madre' },
        { label: 'Contacto de emergencia', value: 'Luis Rojas → Marta Rojas' },
      ]);
      expect(repo.actions[0].payload).toMatchObject({
        changes: {
          emergencyContactFirstName: 'Marta',
          emergencyContactPhone: '+59170099999',
          emergencyContactRelationship: 'Madre',
        },
        previous: {
          emergencyContactFirstName: 'Luis',
          emergencyContactPhone: null,
          emergencyContactRelationship: null,
        },
      });
    });

    it.each<[string, Record<string, unknown>]>([
      ['el mismo teléfono', { phone: '+59170012345' }],
      ['el mismo correo con otras mayúsculas', { email: 'ANA@example.com' }],
      ['ningún dato', {}],
    ])(
      'con %s no hay nada que cambiar: no deja tarjeta',
      async (_what, args) => {
        await expect(propose(args)).resolves.toEqual({
          error: 'nothing_to_change',
          note: expect.stringContaining('no hay nada que guardar') as unknown,
        });
        expect(repo.actions).toHaveLength(0);
      },
    );

    it('de varios datos, lo que ya estaba igual no entra en la tarjeta', async () => {
      patientsService.findOneWithUser.mockResolvedValue(
        patientRecord({ ciudad: 'Cochabamba' }),
      );

      await propose({ ciudad: 'cochabamba', zona: 'Cala Cala' });

      expect(repo.actions[0].payload).toMatchObject({
        changes: { zona: 'Cala Cala' },
        previous: { zona: null },
      });
    });

    it('por WhatsApp no deja ninguna propuesta', async () => {
      const output = await propose({ ciudad: 'La Paz' }, WHATSAPP_LINKED);

      expect(output).not.toBeInstanceOf(ToolOutputWithLinks);
      expect(repo.actions).toHaveLength(0);
    });

    describe('los argumentos que acepta', () => {
      const validator = new ClassValidatorToolArgsValidator();
      const validate = (args: Record<string, unknown>) =>
        validator.validate(update.argsDto, args);

      it('un teléfono dictado sin código de país queda en formato internacional', async () => {
        await expect(
          validate({ patient: 'Ana', phone: '700 12345' }),
        ).resolves.toMatchObject({
          ok: true,
          value: { phone: '+59170012345' },
        });
      });

      it('un correo queda en minúsculas y sin espacios', async () => {
        await expect(
          validate({ patient: 'Ana', email: '  Ana@Example.COM ' }),
        ).resolves.toMatchObject({
          ok: true,
          value: { email: 'ana@example.com' },
        });
      });

      it.each<[string, Record<string, unknown>, string]>([
        [
          'un id de paciente',
          { patient: 'Ana', patientId: 'p-ana' },
          'patientId',
        ],
        [
          'un teléfono que no existe',
          { patient: 'Ana', phone: '123' },
          'phone',
        ],
        ['un correo mal escrito', { patient: 'Ana', email: 'ana@' }, 'email'],
        [
          'HTML en la dirección',
          { patient: 'Ana', address: '<script>alert(1)</script>' },
          'address',
        ],
        [
          'un nombre de contacto con símbolos',
          { patient: 'Ana', emergencyFirstName: 'Luis <b>' },
          'emergencyFirstName',
        ],
        [
          'cambiar el nombre',
          { patient: 'Ana', firstName: 'Anita' },
          'firstName',
        ],
        ['cambiar el documento', { patient: 'Ana', dni: '123' }, 'dni'],
        [
          'cambiar la fecha de nacimiento',
          { patient: 'Ana', birthDate: '1990-01-01' },
          'birthDate',
        ],
        [
          'reasignar el doctor',
          { patient: 'Ana', assignedDoctorId: 'doctor-2' },
          'assignedDoctorId',
        ],
      ])('rechaza %s', async (_what, args, field) => {
        await expect(validate(args)).resolves.toEqual({
          ok: false,
          fields: [field],
        });
      });
    });
  });

  describe('invitar a crear la cuenta', () => {
    const propose = (channel: 'email' | 'whatsapp', context = WEB_SESSION) =>
      invite.execute(doctorActor, { patient: 'Ana Rojas', channel }, context);

    it('por correo: dice a dónde va y que el link anterior deja de servir', async () => {
      const card = cardOf(await propose('email'));

      expect(card.title).toBe('Invitación para crear su cuenta');
      expect(card.lines).toEqual([
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Se envía por', value: 'Correo' },
        { label: 'A', value: 'ana@example.com' },
      ]);
      expect(card.confirmLabel).toBe('Crear invitación');
      expect(card.note).toBe(
        'El link sirve una sola vez y vence en 1 hora. Si tenía una invitación anterior, deja de servir.',
      );
      expect(repo.actions[0]).toMatchObject({
        kind: 'patient_invite_send',
        patientId: 'p-ana',
        payload: {
          patientId: 'p-ana',
          channel: 'email',
          destination: 'ana@example.com',
        },
      });
      expect(repo.actions[0].summary.doneMessage).toBe(
        'Invitación creada: enviada por correo a ana@example.com',
      );
    });

    it('por WhatsApp: avisa que la envía él con el botón', async () => {
      const card = cardOf(await propose('whatsapp'));

      expect(card.lines).toEqual([
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Se envía por', value: 'WhatsApp' },
        { label: 'A', value: '+59170012345' },
      ]);
      expect(card.note).toContain('lo envías tú');
      expect(repo.actions[0].summary.doneMessage).toBe(
        'Invitación creada: toca «Abrir WhatsApp» para enviársela a Ana Rojas',
      );
    });

    it('si ya tiene cuenta no propone nada', async () => {
      patientsService.findOneWithUser.mockResolvedValue(
        patientRecord({ hasAccount: true }),
      );

      await expect(propose('email')).resolves.toEqual({
        error: 'already_registered',
        note: expect.stringContaining('no necesita invitación') as unknown,
      });
      expect(repo.actions).toHaveLength(0);
    });

    it.each([
      ['email', { email: null }, 'no_email', true],
      ['email', { email: null, phone: null }, 'no_email', false],
      ['whatsapp', { phone: null }, 'no_phone', true],
    ] as const)(
      'por %s sin ese dato cargado no propone: dice qué falta y deja el botón a su registro',
      async (channel, record, error, otherChannelAvailable) => {
        patientsService.findOneWithUser.mockResolvedValue(
          patientRecord(record),
        );

        const output = (await propose(channel)) as ToolOutputWithLinks;

        expect(output.data).toMatchObject({ error, otherChannelAvailable });
        expect(output.links.map((link) => link.url)).toEqual([
          expect.stringContaining('/dashboard/pacientes/p-ana/registro'),
        ]);
        expect(output.attachments).toEqual([]);
        expect(repo.actions).toHaveLength(0);
      },
    );

    it('por WhatsApp no deja ninguna propuesta', async () => {
      const output = await propose('email', WHATSAPP_LINKED);

      expect(output).not.toBeInstanceOf(ToolOutputWithLinks);
      expect(repo.actions).toHaveLength(0);
    });

    describe('los argumentos que acepta', () => {
      const validator = new ClassValidatorToolArgsValidator();
      const validate = (args: Record<string, unknown>) =>
        validator.validate(invite.argsDto, args);

      it('el paciente por nombre y por dónde se envía', async () => {
        await expect(
          validate({ patient: 'Ana Rojas', channel: 'whatsapp' }),
        ).resolves.toMatchObject({ ok: true });
      });

      it.each<[string, Record<string, unknown>, string]>([
        ['sin decir por dónde', { patient: 'Ana' }, 'channel'],
        ['otro medio', { patient: 'Ana', channel: 'sms' }, 'channel'],
        [
          'un destino dictado',
          { patient: 'Ana', channel: 'email', email: 'otro@example.com' },
          'email',
        ],
        [
          'un id de paciente',
          { patient: 'Ana', channel: 'email', patientId: 'p-ana' },
          'patientId',
        ],
      ])('rechaza %s', async (_what, args, field) => {
        await expect(validate(args)).resolves.toEqual({
          ok: false,
          fields: [field],
        });
      });
    });
  });
});
