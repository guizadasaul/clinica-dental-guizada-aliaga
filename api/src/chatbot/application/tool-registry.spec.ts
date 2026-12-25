import { UserRole } from '../../auth/domain/value-objects/UserRole';
import type { ChatActor } from '../domain/ChatActor';
import type { ChatTool } from '../domain/ChatTool';
import { TOOL_NAMES } from '../domain/toolPermissions';
import type { ToolName } from '../domain/toolPermissions';
import {
  WEB_PUBLIC,
  WEB_SESSION,
  WHATSAPP_LINKED,
  WHATSAPP_PHONE,
} from './testing/tool-contexts';
import { isFeatureEnabled, isToolEnabled } from './tool-features';
import { ToolRegistry } from './tool-registry';

class NoArgs {}

function fakeTool(name: string): ChatTool {
  return {
    name: name as ToolName,
    description: name,
    parameters: { type: 'object', properties: {} },
    argsDto: NoArgs,
    execute: () => Promise.resolve({}),
  };
}

function userActor(role: UserRole): ChatActor {
  return { kind: 'user', userId: 'u1', role, patientId: null };
}

const doctor = userActor(UserRole.ODONTOLOGIST);

const sortedNames = (tools: ChatTool[]) =>
  tools.map((tool) => tool.name).sort((a, b) => a.localeCompare(b));

const proposals = (tools: ChatTool[]) =>
  sortedNames(tools).filter((name) => name.startsWith('propose_'));

describe('ToolRegistry', () => {
  const originalEnv = process.env;
  const registry = new ToolRegistry(TOOL_NAMES.map(fakeTool));

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env['CHAT_ACTIONS_ENABLED'];
    delete process.env['CHAT_CLINICAL_ENABLED'];
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('a un anónimo solo le da las tools públicas y el link de reserva', () => {
    expect(
      sortedNames(registry.forActor({ kind: 'anonymous' }, WEB_PUBLIC)),
    ).toEqual([
      'get_available_slots',
      'get_booking_link',
      'get_clinic_info',
      'get_faq',
      'list_doctors',
      'list_services',
    ]);
  });

  it('a cada rol le da exactamente lo que dice la matriz', () => {
    const patientTools = sortedNames(
      registry.forActor(userActor(UserRole.PATIENT), WEB_SESSION),
    );
    const doctorTools = sortedNames(registry.forActor(doctor, WEB_SESSION));
    const adminTools = sortedNames(
      registry.forActor(userActor(UserRole.ADMIN), WEB_SESSION),
    );

    expect(patientTools).toContain('get_my_balance');
    expect(patientTools).not.toContain('get_my_agenda');
    expect(doctorTools).toContain('get_my_agenda');
    expect(doctorTools).not.toContain('get_clinic_financial_report');
    expect(adminTools).toContain('get_clinic_financial_report');
    expect(adminTools).not.toContain('get_my_balance');
  });

  it('solo ofrece tools registradas (una tool de la matriz sin implementar no aparece)', () => {
    const partial = new ToolRegistry([fakeTool('get_clinic_info')]);

    expect(
      sortedNames(partial.forActor(userActor(UserRole.ADMIN), WEB_SESSION)),
    ).toEqual(['get_clinic_info']);
  });

  it('find devuelve la tool por nombre, o undefined', () => {
    expect(registry.find('get_faq')?.name).toBe('get_faq');
    expect(registry.find('query_database')).toBeUndefined();
  });

  it('no arranca con una tool que no está en la matriz de permisos', () => {
    expect(() => new ToolRegistry([fakeTool('query_database')])).toThrow(
      /no está en la matriz/,
    );
  });

  it('no arranca con una tool registrada dos veces', () => {
    expect(
      () => new ToolRegistry([fakeTool('get_faq'), fakeTool('get_faq')]),
    ).toThrow(/dos veces/);
  });

  describe('herramientas que proponen cambios', () => {
    it('no las ofrece con el interruptor apagado, ni siquiera al doctor en su panel', () => {
      expect(proposals(registry.forActor(doctor, WEB_SESSION))).toEqual([]);
      expect(isFeatureEnabled('actions')).toBe(false);
      expect(isToolEnabled('propose_appointment', WEB_SESSION)).toBe(false);
    });

    it.each(['1', 'TRUE', 'yes', ''])(
      'el interruptor solo se enciende con "true" exacto (%p no alcanza)',
      (value) => {
        process.env['CHAT_ACTIONS_ENABLED'] = value;

        expect(proposals(registry.forActor(doctor, WEB_SESSION))).toEqual([]);
      },
    );

    it('con el interruptor encendido se las da al doctor en su panel', () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      expect(proposals(registry.forActor(doctor, WEB_SESSION))).toEqual([
        'propose_appointment',
        'propose_appointment_change',
        'propose_qr_charge',
        'propose_quote_change',
        'propose_time_block',
        'propose_treatment_record',
      ]);
      expect(isToolEnabled('propose_time_block', WEB_SESSION)).toBe(true);
    });

    it('nunca por WhatsApp, aunque el interruptor esté encendido', () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      expect(proposals(registry.forActor(doctor, WHATSAPP_LINKED))).toEqual([]);
      expect(proposals(registry.forActor(doctor, WHATSAPP_PHONE))).toEqual([]);
    });

    it('nunca a otro rol, aunque el interruptor esté encendido', () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      for (const actor of [
        { kind: 'anonymous' } as ChatActor,
        userActor(UserRole.PATIENT),
        userActor(UserRole.ADMIN),
      ]) {
        expect(proposals(registry.forActor(actor, WEB_SESSION))).toEqual([]);
      }
    });

    it('las consultas no dependen del interruptor', () => {
      expect(isToolEnabled('get_my_agenda', WEB_SESSION)).toBe(true);
      expect(isToolEnabled('get_patient_payments', WEB_SESSION)).toBe(true);
    });
  });

  describe('la historia clínica', () => {
    const READ = 'get_patient_clinical_record';
    const CHANGES = [
      'propose_diagnosis_update',
      'propose_medical_history_update',
      'propose_patient_invite',
      'propose_patient_update',
    ];
    const names = (actor: ChatActor, context: typeof WEB_SESSION) =>
      sortedNames(registry.forActor(actor, context));

    it('con su interruptor apagado nadie la tiene, aunque las acciones estén encendidas', () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      const offered = names(doctor, WEB_SESSION);
      expect(offered).not.toContain(READ);
      for (const name of CHANGES) {
        expect(offered).not.toContain(name);
      }
    });

    it('encendida, el doctor la lee en el panel y con el número vinculado, nunca con el del perfil', () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      expect(names(doctor, WEB_SESSION)).toContain(READ);
      expect(names(doctor, WHATSAPP_LINKED)).toContain(READ);
      expect(names(doctor, WHATSAPP_PHONE)).not.toContain(READ);
      expect(proposals(registry.forActor(doctor, WEB_SESSION))).toEqual([]);
    });

    it('con los dos interruptores la cambia solo desde el panel, nunca por WhatsApp', () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      const inPanel = proposals(registry.forActor(doctor, WEB_SESSION));
      for (const name of CHANGES) {
        expect(inPanel).toContain(name);
      }
      expect(proposals(registry.forActor(doctor, WHATSAPP_LINKED))).toEqual([]);
      expect(proposals(registry.forActor(doctor, WHATSAPP_PHONE))).toEqual([]);
    });

    it('nunca a otro rol, con los dos interruptores encendidos', () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      for (const actor of [
        { kind: 'anonymous' } as ChatActor,
        userActor(UserRole.PATIENT),
        userActor(UserRole.ADMIN),
      ]) {
        const offered = names(actor, WEB_SESSION);
        expect(offered).not.toContain(READ);
        for (const name of CHANGES) {
          expect(offered).not.toContain(name);
        }
      }
    });
  });

  describe('el link a la agenda, en lugar de las propuestas', () => {
    const STAND_IN = 'agenda_change_link';
    const offered = (actor: ChatActor, context: typeof WEB_SESSION) =>
      registry.forActor(actor, context).map((tool) => tool.name);

    it('con el interruptor apagado el doctor lo tiene en su panel y por WhatsApp', () => {
      for (const context of [WEB_SESSION, WHATSAPP_LINKED, WHATSAPP_PHONE]) {
        expect(offered(doctor, context)).toContain(STAND_IN);
      }
    });

    it('con las propuestas encendidas no está en el panel (ahí propone) y sí por WhatsApp', () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      expect(offered(doctor, WEB_SESSION)).not.toContain(STAND_IN);
      expect(offered(doctor, WHATSAPP_LINKED)).toContain(STAND_IN);
      expect(offered(doctor, WHATSAPP_PHONE)).toContain(STAND_IN);
    });

    it('nunca a otro rol', () => {
      for (const actor of [
        { kind: 'anonymous' } as ChatActor,
        userActor(UserRole.PATIENT),
        userActor(UserRole.ADMIN),
      ]) {
        expect(offered(actor, WEB_SESSION)).not.toContain(STAND_IN);
      }
    });
  });

  it('por WhatsApp con el número del perfil, el doctor no ve los datos que piden un número vinculado', () => {
    const names = sortedNames(registry.forActor(doctor, WHATSAPP_PHONE));

    expect(names).toContain('get_my_agenda');
    expect(names).not.toContain('get_patient_payments');
    expect(names).not.toContain('get_patient_treatments');
    expect(names).not.toContain('get_payments_received');
    expect(sortedNames(registry.forActor(doctor, WHATSAPP_LINKED))).toContain(
      'get_patient_payments',
    );
  });
});
