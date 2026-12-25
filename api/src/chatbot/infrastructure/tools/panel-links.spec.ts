import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { adminPanelLinks, panelLinks, withButtons } from './panel-links';

describe('panelLinks', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env['FRONTEND_URL'];
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it.each([
    [
      'la agenda',
      panelLinks.agenda('es'),
      'Abrir la agenda',
      '/dashboard/agenda',
    ],
    [
      'la agenda en un día',
      panelLinks.agenda('es', '2026-12-29'),
      'Abrir la agenda',
      '/dashboard/agenda?dia=2026-12-29',
    ],
    [
      'una cita abierta',
      panelLinks.agenda('es', '2026-12-29', 'appointment-1'),
      'Ver en la agenda',
      '/dashboard/agenda?dia=2026-12-29&cita=appointment-1',
    ],
    [
      'los pacientes',
      panelLinks.patients('es'),
      'Ver los pacientes',
      '/dashboard/pacientes',
    ],
    [
      'paciente nuevo',
      panelLinks.newPatient('es'),
      'Registrar paciente nuevo',
      '/dashboard/pacientes/nuevo',
    ],
    [
      'la ficha',
      panelLinks.patientFile('es', 'p-ana'),
      'Abrir la ficha',
      '/dashboard/pacientes/p-ana',
    ],
    [
      'registrar un tratamiento',
      panelLinks.registerTreatment('es', 'p-ana'),
      'Registrar un tratamiento',
      '/dashboard/pacientes/p-ana/tratamiento',
    ],
    [
      'el presupuesto',
      panelLinks.patientQuote('es', 'p-ana'),
      'Ver su presupuesto',
      '/dashboard/pacientes/p-ana/presupuesto',
    ],
    [
      'el diagnóstico',
      panelLinks.diagnosis('es', 'p-ana'),
      'Abrir su diagnóstico',
      '/dashboard/pacientes/p-ana/diagnostico',
    ],
    [
      'enviar su registro',
      panelLinks.invite('es', 'p-ana'),
      'Enviar su registro',
      '/dashboard/pacientes/p-ana/registro',
    ],
    [
      'sus pagos',
      panelLinks.patientFinances('es', 'p-ana'),
      'Ver sus pagos',
      '/dashboard/finanzas?paciente=p-ana',
    ],
    [
      'finanzas',
      panelLinks.finances('es'),
      'Abrir Finanzas',
      '/dashboard/finanzas',
    ],
    [
      'los recibos de un rango',
      panelLinks.receipts('es', '2026-12-01', '2026-12-24'),
      'Ver los recibos',
      '/dashboard/finanzas/recibos?desde=2026-12-01&hasta=2026-12-24',
    ],
    [
      'todos los recibos',
      panelLinks.receipts('es'),
      'Ver los recibos',
      '/dashboard/finanzas/recibos',
    ],
    [
      'el perfil',
      panelLinks.profile('es'),
      'Abrir mi perfil',
      '/dashboard/perfil',
    ],
  ])('%s', (_name, link, label, path) => {
    expect(link).toEqual({ label, url: `http://localhost:4200${path}` });
  });

  it('usa FRONTEND_URL y traduce la etiqueta', () => {
    process.env['FRONTEND_URL'] = 'https://guizadaaliaga.com';

    expect(panelLinks.patientFile('en', 'p-ana')).toEqual({
      label: 'Open the record',
      url: 'https://guizadaaliaga.com/dashboard/pacientes/p-ana',
    });
    expect(panelLinks.agenda('pt', '2026-12-29', 'a1').label).toBe(
      'Ver na agenda',
    );
  });

  it('un id raro no puede sacar el enlace del panel', () => {
    const { url } = panelLinks.patientFinances('es', 'x&admin=1#/../..');

    expect(new URL(url).pathname).toBe('/dashboard/finanzas');
    expect(new URL(url).searchParams.get('paciente')).toBe('x&admin=1#/../..');
    expect(new URL(url).searchParams.has('admin')).toBe(false);
  });
});

describe('adminPanelLinks', () => {
  const DOCTOR_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env['FRONTEND_URL'];
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it.each([
    [
      'los reportes',
      adminPanelLinks.reports('es'),
      'Ver reportes',
      '/dashboard',
    ],
    [
      'la agenda',
      adminPanelLinks.agenda('es'),
      'Abrir la agenda',
      '/dashboard/agenda',
    ],
    [
      'la agenda en un día',
      adminPanelLinks.agenda('es', '2026-12-29'),
      'Abrir la agenda',
      '/dashboard/agenda?dia=2026-12-29',
    ],
    [
      'la agenda de un doctor en un día',
      adminPanelLinks.agenda('es', '2026-12-29', DOCTOR_ID),
      'Abrir la agenda',
      `/dashboard/agenda?dia=2026-12-29&doctor=${DOCTOR_ID}`,
    ],
    [
      'los doctores',
      adminPanelLinks.doctors('es'),
      'Ver doctores',
      '/dashboard/doctores',
    ],
    [
      'la ficha de un doctor',
      adminPanelLinks.doctorFile('es', DOCTOR_ID),
      'Abrir su ficha',
      `/dashboard/doctores?vista=editar&doctor=${DOCTOR_ID}`,
    ],
    [
      'los precios',
      adminPanelLinks.prices('es'),
      'Cambiar precios',
      '/dashboard/precios',
    ],
    [
      'los comentarios',
      adminPanelLinks.comments('es'),
      'Revisar comentarios',
      '/dashboard/comentarios',
    ],
    [
      'la numeración de recibos',
      adminPanelLinks.receipts('es'),
      'Abrir Recibos',
      '/dashboard/recibos',
    ],
    [
      'su perfil',
      adminPanelLinks.profile('es'),
      'Abrir mi perfil',
      '/dashboard/perfil',
    ],
  ])('%s', (_name, link, label, path) => {
    expect(link).toEqual({ label, url: `http://localhost:4200${path}` });
  });

  it('usa FRONTEND_URL y traduce la etiqueta', () => {
    process.env['FRONTEND_URL'] = 'https://guizadaaliaga.com';

    expect(adminPanelLinks.prices('en')).toEqual({
      label: 'Change prices',
      url: 'https://guizadaaliaga.com/dashboard/precios',
    });
    expect(adminPanelLinks.doctors('pt').label).toBe('Ver doutores');
  });

  it('un id raro no puede sacar el enlace de la pantalla de doctores', () => {
    const { url } = adminPanelLinks.doctorFile('es', 'x&vista=nuevo#/../..');

    expect(new URL(url).pathname).toBe('/dashboard/doctores');
    expect(new URL(url).searchParams.get('vista')).toBe('editar');
    expect(new URL(url).searchParams.get('doctor')).toBe(
      'x&vista=nuevo#/../..',
    );
  });
});

describe('withButtons', () => {
  const links = [
    panelLinks.patientFile('es', 'p-ana'),
    panelLinks.patientFinances('es', 'p-ana'),
  ];

  it('los botones van aparte: el modelo solo sabe cómo se llaman', () => {
    const output = withButtons({ name: 'Ana Rojas', balanceBob: 120 }, links);

    expect(output).toBeInstanceOf(ToolOutputWithLinks);
    expect(output.links).toEqual(links);
    expect(output.attachments).toEqual([]);
    expect(output.data).toEqual({
      name: 'Ana Rojas',
      balanceBob: 120,
      buttons: ['Abrir la ficha', 'Ver sus pagos'],
      buttonsNote: expect.stringContaining('debajo de este mensaje') as unknown,
    });
    // Ni la dirección ni el id del paciente pasan por el modelo.
    const seen = JSON.stringify(output.data);
    expect(seen).not.toContain('p-ana');
    expect(seen).not.toContain('dashboard');
    expect(seen).not.toContain('http');
  });

  // Lo que el modelo hacía en los evals sin esta nota: ofrecer «¿te envío el
  // enlace?» con el botón ya puesto, o decir que había abierto la pantalla.
  it('le dice al modelo que no ofrezca enviarlos ni diga que abrió algo', () => {
    const { buttonsNote } = withButtons({}, links).data as {
      buttonsNote: string;
    };

    expect(buttonsNote).toContain('no ofrezcas enviarlos');
    expect(buttonsNote).toContain('ni escribas direcciones');
    expect(buttonsNote).toContain('Tú no abres pantallas ni registras nada');
  });

  it('no cambia los datos que recibió', () => {
    const data = { name: 'Ana Rojas' };

    withButtons(data, links);

    expect(data).toEqual({ name: 'Ana Rojas' });
  });
});
