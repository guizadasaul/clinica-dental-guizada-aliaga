import {
  WEB_PUBLIC,
  WEB_SESSION,
  WHATSAPP_LINKED,
  WHATSAPP_PHONE,
} from './testing/tool-contexts';
import {
  canProposeFrom,
  isFeatureEnabled,
  isToolEnabled,
} from './tool-features';

describe('interruptores de las herramientas', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env['CHAT_ACTIONS_ENABLED'];
    delete process.env['CHAT_CLINICAL_ENABLED'];
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('las acciones están apagadas si la variable no existe', () => {
    expect(isFeatureEnabled('actions')).toBe(false);
  });

  it.each(['false', '1', 'TRUE', 'yes', ' true', ''])(
    'con el valor "%s" siguen apagadas: solo "true" exacto las enciende',
    (value) => {
      process.env['CHAT_ACTIONS_ENABLED'] = value;

      expect(isFeatureEnabled('actions')).toBe(false);
    },
  );

  it('con "true" se encienden', () => {
    process.env['CHAT_ACTIONS_ENABLED'] = 'true';

    expect(isFeatureEnabled('actions')).toBe(true);
  });

  it('una herramienta de propuesta depende del interruptor; una consulta, no', () => {
    expect(isToolEnabled('propose_appointment', WEB_SESSION)).toBe(false);
    expect(isToolEnabled('propose_appointment_change', WEB_SESSION)).toBe(
      false,
    );
    expect(isToolEnabled('propose_time_block', WEB_SESSION)).toBe(false);
    expect(isToolEnabled('get_my_agenda', WEB_SESSION)).toBe(true);
    expect(isToolEnabled('get_clinic_info', WEB_SESSION)).toBe(true);

    process.env['CHAT_ACTIONS_ENABLED'] = 'true';

    expect(isToolEnabled('propose_appointment', WEB_SESSION)).toBe(true);
  });

  describe('la historia clínica, con su propio interruptor', () => {
    const READ = 'get_patient_clinical_record';
    const CHANGES = [
      'propose_medical_history_update',
      'propose_diagnosis_update',
      'propose_patient_update',
      'propose_patient_invite',
    ] as const;

    it('apagada si la variable no existe: ni leerla ni cambiarla', () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      expect(isFeatureEnabled('clinical')).toBe(false);
      expect(isToolEnabled(READ, WEB_SESSION)).toBe(false);
      for (const name of CHANGES) {
        expect(isToolEnabled(name, WEB_SESSION)).toBe(false);
      }
    });

    it('encendida sola deja leerla, y cambiarla pide además el de las acciones', () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      expect(isToolEnabled(READ, WEB_SESSION)).toBe(true);
      for (const name of CHANGES) {
        expect(isToolEnabled(name, WEB_SESSION)).toBe(false);
      }

      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      for (const name of CHANGES) {
        expect(isToolEnabled(name, WEB_SESSION)).toBe(true);
      }
    });

    it('no enciende ninguna otra herramienta', () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      expect(isToolEnabled('propose_appointment', WEB_SESSION)).toBe(false);
      expect(isToolEnabled('get_my_agenda', WEB_SESSION)).toBe(true);
    });
  });

  describe('desde dónde se puede proponer', () => {
    it('con el interruptor apagado, desde ningún lado', () => {
      for (const context of [WEB_SESSION, WHATSAPP_LINKED]) {
        expect(canProposeFrom('actions', context)).toBe(false);
      }
    });

    it('con el interruptor encendido, solo desde el panel con sesión', () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      expect(canProposeFrom('actions', WEB_SESSION)).toBe(true);
      for (const context of [WEB_PUBLIC, WHATSAPP_LINKED, WHATSAPP_PHONE]) {
        expect(canProposeFrom('actions', context)).toBe(false);
      }
    });
  });

  describe('la herramienta que ocupa el lugar de las propuestas', () => {
    it('existe donde no se puede proponer: con el interruptor apagado, en todos lados', () => {
      for (const context of [WEB_SESSION, WHATSAPP_LINKED, WHATSAPP_PHONE]) {
        expect(isToolEnabled('agenda_change_link', context)).toBe(true);
      }
    });

    it('con el interruptor encendido desaparece del panel y sigue en WhatsApp', () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      expect(isToolEnabled('agenda_change_link', WEB_SESSION)).toBe(false);
      expect(isToolEnabled('agenda_change_link', WHATSAPP_LINKED)).toBe(true);
      expect(isToolEnabled('agenda_change_link', WHATSAPP_PHONE)).toBe(true);
    });
  });
});
