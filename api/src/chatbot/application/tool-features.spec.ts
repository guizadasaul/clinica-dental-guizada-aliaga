import { isFeatureEnabled, isToolEnabled } from './tool-features';

describe('interruptores de las herramientas', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env['CHAT_ACTIONS_ENABLED'];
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
    expect(isToolEnabled('propose_appointment')).toBe(false);
    expect(isToolEnabled('propose_appointment_change')).toBe(false);
    expect(isToolEnabled('propose_time_block')).toBe(false);
    expect(isToolEnabled('get_my_agenda')).toBe(true);
    expect(isToolEnabled('get_clinic_info')).toBe(true);

    process.env['CHAT_ACTIONS_ENABLED'] = 'true';

    expect(isToolEnabled('propose_appointment')).toBe(true);
  });
});
