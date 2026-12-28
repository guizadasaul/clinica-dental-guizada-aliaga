import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DayPatientPanelComponent } from './day-patient-panel';
import type { PanelLoadState } from './day-patient-panel';
import { dayAppointments, patientFacts, toBandAppointment } from '../../utils/day-band';
import type { AppointmentAgendaItem } from '../../../appointments/models/appointment.model';
import type { PatientBrief } from '../../../patients/models/patient-brief.model';

/** Miércoles 23 de diciembre de 2026, a las 10:10 en Bolivia. */
const DATE = '2026-12-23';
const NOW = Date.parse(`${DATE}T10:10:00-04:00`);

function appt(time: string, overrides: Partial<AppointmentAgendaItem> = {}): AppointmentAgendaItem {
  return {
    id: 'cita-1',
    appointmentDatetime: `${DATE}T${time}:00-04:00`,
    status: 'confirmed',
    patientId: 'p1',
    patientFirstName: 'Luis Fernando',
    patientLastNamePaternal: 'Villca',
    patientPhone: '+59170000000',
    patientEmail: null,
    guestFirstName: null,
    guestLastNamePaternal: null,
    guestPhone: null,
    doctorId: 'doc-1',
    doctorName: null,
    doctorColor: null,
    durationMinutes: 30,
    source: 'doctor',
    treatmentId: null,
    treatmentName: 'Limpieza, profilaxis y flúor',
    notes: null,
    cancelledAt: null,
    ...overrides,
  };
}

/** Las horas que dejan la cita en cada estado, con el reloj en las 10:10. */
const ATTENDED = '09:00';
const CURRENT = '10:00';
const NEXT = '10:30';
/** "Después" necesita otra cita antes, que es la que sigue. */
const LATER = '11:00';

function brief(overrides: Partial<PatientBrief> = {}): PatientBrief {
  return {
    patientId: 'p1',
    hasMedicalHistory: true,
    conditions: ['Asma'],
    otherDiseases: null,
    anesthesiaReactions: false,
    medications: [],
    pregnant: false,
    dentalExamsCount: 1,
    lastVisit: { date: '2026-10-06T14:00:00.000Z', treatmentName: 'Limpieza' },
    ...overrides,
  };
}

interface SetupOptions {
  time?: string;
  item?: Partial<AppointmentAgendaItem>;
  brief?: PatientBrief | null;
  briefState?: PanelLoadState;
  briefsBusy?: boolean;
  owed?: number | null;
  treatedToday?: boolean | null;
  balanceState?: PanelLoadState;
}

function setup(options: SetupOptions = {}) {
  const time = options.time ?? CURRENT;
  const item = appt(time, options.item);
  // "Después" solo existe si hay otra cita que sigue antes.
  const filler = appt(NEXT, { id: 'otra', patientId: 'p-otra' });
  const day = dayAppointments(time === LATER ? [filler, item] : [item], DATE, NOW);
  const found = day.find((a) => a.id === item.id)!;
  const view = toBandAppointment(found, patientFacts({}));

  TestBed.configureTestingModule({
    imports: [DayPatientPanelComponent],
    providers: [provideRouter([])],
  });
  const fixture = TestBed.createComponent(DayPatientPanelComponent);
  fixture.componentRef.setInput('appointment', view);
  fixture.componentRef.setInput('item', item);
  fixture.componentRef.setInput('brief', options.brief === undefined ? brief() : options.brief);
  fixture.componentRef.setInput('briefState', options.briefState ?? 'ready');
  fixture.componentRef.setInput('briefsBusy', options.briefsBusy ?? false);
  fixture.componentRef.setInput('owed', options.owed === undefined ? 0 : options.owed);
  fixture.componentRef.setInput(
    'treatedToday',
    options.treatedToday === undefined ? false : options.treatedToday,
  );
  fixture.componentRef.setInput('balanceState', options.balanceState ?? 'ready');
  const retried: number[] = [];
  const opened: string[] = [];
  fixture.componentInstance.retryBriefs.subscribe(() => retried.push(1));
  fixture.componentInstance.moreOptions.subscribe((id) => opened.push(id));
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, retried, opened, view };
}

type Root = HTMLElement;

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

function primary(root: Root): HTMLAnchorElement | null {
  return root.querySelector<HTMLAnchorElement>('a.act--primary');
}

function secondary(root: Root): HTMLAnchorElement[] {
  return [...root.querySelectorAll<HTMLAnchorElement>('a.act:not(.act--primary)')];
}

function labels(links: HTMLAnchorElement[]): string[] {
  return links.map((a) => clean(a.textContent).replace(/^[a-z_]+ /, ''));
}

/** Los datos del panel como pares "Etiqueta: valor". */
function facts(root: Root): Record<string, string> {
  const pairs: Record<string, string> = {};
  for (const row of root.querySelectorAll('.fact')) {
    pairs[clean(row.querySelector('dt')?.textContent)] = clean(
      row.querySelector('dd')?.textContent,
    );
  }
  return pairs;
}

describe('DayPatientPanelComponent', () => {
  describe('cabecera', () => {
    it('dice el estado, el horario, el nombre y el tratamiento', () => {
      const { root } = setup();

      expect(clean(root.querySelector('.tag')?.textContent)).toBe('Ahora');
      expect(root.querySelector('.tag')?.classList.contains('tag--now')).toBe(true);
      expect(clean(root.querySelector('.panel__hours')?.textContent)).toBe('10:00 a 10:30');
      expect(clean(root.querySelector('h2')?.textContent)).toBe('Luis Fernando Villca');
      expect(clean(root.querySelector('.panel__what')?.textContent)).toBe(
        'Limpieza, profilaxis y flúor',
      );
    });

    it('es una región titulada con el nombre del paciente, no una región viva', () => {
      const { root } = setup();
      const section = root.querySelector('section.panel')!;
      const title = root.querySelector('h2')!;

      expect(section.getAttribute('aria-labelledby')).toBe(title.id);
      expect(section.hasAttribute('aria-live')).toBe(false);
    });

    it('sin tratamiento elegido dice "Consulta odontológica"', () => {
      const { root } = setup({ item: { treatmentName: null } });

      expect(clean(root.querySelector('.panel__what')?.textContent)).toBe('Consulta odontológica');
    });

    it.each([
      [ATTENDED, 'Atendida'],
      [NEXT, 'Sigue'],
      [LATER, 'Después'],
    ])('la cita de las %s lleva la etiqueta "%s"', (time, label) => {
      const { root } = setup({ time });

      expect(clean(root.querySelector('.tag')?.textContent)).toBe(label);
    });
  });

  describe('ahora y sigue', () => {
    it('con diagnóstico, la principal es registrar el tratamiento', () => {
      const { root } = setup();

      expect(clean(primary(root)?.textContent)).toContain('Registrar tratamiento');
      expect(primary(root)?.getAttribute('href')).toBe('/dashboard/pacientes/p1/tratamiento');
      expect(labels(secondary(root))).toEqual(['Ver ficha', 'Llamar', 'WhatsApp']);
    });

    it('sin diagnóstico, la principal es registrarlo', () => {
      const { root } = setup({ time: NEXT, brief: brief({ dentalExamsCount: 0 }) });

      expect(clean(primary(root)?.textContent)).toContain('Registrar diagnóstico');
      expect(primary(root)?.getAttribute('href')).toBe(
        '/dashboard/pacientes/p1/diagnostico?modo=registrar',
      );
    });

    it('muestra antecedentes, última visita, saldo, teléfono y notas', () => {
      const { root } = setup({ item: { notes: 'Viene con su mamá' } });

      expect(facts(root)).toEqual({
        Antecedentes: 'Asma',
        'Última visita': '06/10/2026',
        Saldo: 'Al día',
        Teléfono: '+59170000000',
        Notas: 'Viene con su mamá',
      });
    });

    it('si debe, lo dice en rojo con la palabra y suma "Cobrar" a las secundarias', () => {
      const { root } = setup({ owed: 1170 });
      const debt = root.querySelector('.fact__value--owed');

      expect(clean(debt?.textContent)).toBe('Debe Bs. 1,170.00');
      expect(labels(secondary(root))).toEqual(['Ver ficha', 'Llamar', 'WhatsApp', 'Cobrar']);
      expect(secondary(root)[3].getAttribute('href')).toBe('/dashboard/finanzas?paciente=p1');
      // Con cuatro secundarias, en el celular van dos filas de dos.
      expect(
        root.querySelector<HTMLElement>('.panel__actions')?.style.getPropertyValue('--per-row'),
      ).toBe('2');
    });

    it('los enlaces de contacto llaman y abren WhatsApp con el saludo y la hora, sin emoji', () => {
      const { root } = setup();
      const [file, call, whatsapp] = secondary(root);

      expect(file.getAttribute('href')).toBe('/dashboard/pacientes/p1');
      expect(call.getAttribute('href')).toBe('tel:+59170000000');
      expect(decodeURIComponent(whatsapp.href)).toBe(
        'https://wa.me/59170000000?text=Hola Luis, te escribimos de la Clínica Guizada Aliaga por tu cita de hoy a las 10:00.',
      );
      expect(whatsapp.target).toBe('_blank');
      expect(whatsapp.rel).toBe('noopener noreferrer');
      expect(
        root.querySelector<HTMLElement>('.panel__actions')?.style.getPropertyValue('--per-row'),
      ).toBe('3');
    });

    it('sin un teléfono usable no ofrece llamar ni WhatsApp, ni muestra el dato', () => {
      const { root } = setup({ item: { patientPhone: null } });

      expect(labels(secondary(root))).toEqual(['Ver ficha']);
      expect(facts(root)).not.toHaveProperty('Teléfono');
    });
  });

  describe('antecedentes y última visita', () => {
    it('lista hasta tres, con la reacción a la anestesia primero, y el resto lleva a la ficha', () => {
      const { root } = setup({
        brief: brief({
          anesthesiaReactions: true,
          conditions: ['Asma', 'Diabetes', 'Hipertensión'],
          otherDiseases: ' Gastritis ',
        }),
      });
      const more = root.querySelector<HTMLAnchorElement>('.fact__more')!;

      expect(facts(root)['Antecedentes']).toBe('Reacción a la anestesia, Asma, Diabetes +2 más');
      expect(more.getAttribute('href')).toBe('/dashboard/pacientes/p1');
      expect(more.getAttribute('aria-label')).toBe('+2 más. Ver los antecedentes en la ficha');
    });

    it('con registro y sin condiciones dice "Ninguno registrado"', () => {
      const { root } = setup({ brief: brief({ conditions: [] }) });

      expect(facts(root)['Antecedentes']).toBe('Ninguno registrado');
      expect(facts(root)).not.toHaveProperty('Medicamentos');
      expect(root.querySelector('.fact__more')).toBeNull();
    });

    it('el embarazo va después de la reacción a la anestesia', () => {
      const { root } = setup({
        brief: brief({ anesthesiaReactions: true, pregnant: true, conditions: ['Asma', 'Diabetes'] }),
      });

      expect(facts(root)['Antecedentes']).toBe('Reacción a la anestesia, Embarazo, Asma +1 más');
    });

    it('con solo el embarazo no dice "Ninguno registrado"', () => {
      const { root } = setup({ brief: brief({ conditions: [], pregnant: true }) });

      expect(facts(root)['Antecedentes']).toBe('Embarazo');
    });

    it('los medicamentos van en su fila, después de los antecedentes', () => {
      const { root } = setup({ brief: brief({ medications: ['Warfarina 5 mg', 'Losartán'] }) });
      const labelsInOrder = [...root.querySelectorAll('.fact dt')].map((dt) => clean(dt.textContent));

      expect(facts(root)['Medicamentos']).toBe('Warfarina 5 mg, Losartán');
      expect(labelsInOrder.slice(0, 3)).toEqual(['Antecedentes', 'Medicamentos', 'Última visita']);
    });

    it('lista hasta tres medicamentos y el resto lleva a la ficha', () => {
      const { root } = setup({
        brief: brief({ medications: ['Warfarina', ' ', 'Losartán', 'Metformina', 'Aspirina', 'Omeprazol'] }),
      });
      const more = root.querySelectorAll<HTMLAnchorElement>('.fact__more');

      // Un nombre en blanco no cuenta.
      expect(facts(root)['Medicamentos']).toBe('Warfarina, Losartán, Metformina +2 más');
      expect(more).toHaveLength(1);
      expect(more[0].getAttribute('href')).toBe('/dashboard/pacientes/p1');
      expect(more[0].getAttribute('aria-label')).toBe('+2 más. Ver los medicamentos en la ficha');
    });

    it('con solo medicamentos no dice "Ninguno registrado": va solo su fila', () => {
      const { root } = setup({ brief: brief({ conditions: [], medications: ['Warfarina 5 mg'] }) });

      expect(facts(root)).not.toHaveProperty('Antecedentes');
      expect(facts(root)['Medicamentos']).toBe('Warfarina 5 mg');
      expect(root.textContent).not.toContain('Ninguno registrado');
    });

    it('sin registro dice "Todavía no registrados", que no es lo mismo', () => {
      const { root } = setup({ brief: brief({ hasMedicalHistory: false, conditions: [] }) });

      expect(facts(root)['Antecedentes']).toBe('Todavía no registrados');
    });

    it('sin visitas anteriores dice "Primera visita"', () => {
      const { root } = setup({ brief: brief({ lastVisit: null }) });

      expect(facts(root)['Última visita']).toBe('Primera visita');
    });

    it('la fecha de la última visita es la del día en Bolivia', () => {
      // 01:30 UTC del 7 de octubre son las 21:30 del 6 en Bolivia.
      const { root } = setup({
        brief: brief({ lastVisit: { date: '2026-10-07T01:30:00.000Z', treatmentName: null } }),
      });

      expect(facts(root)['Última visita']).toBe('06/10/2026');
    });

    it('mientras cargan son barras grises; el resto del panel no espera', () => {
      const { root } = setup({ brief: null, briefState: 'loading' });

      expect(facts(root)).toEqual({
        Antecedentes: 'Cargando',
        'Última visita': 'Cargando',
        Saldo: 'Al día',
        Teléfono: '+59170000000',
      });
      expect(root.querySelectorAll('.fact__bar')).toHaveLength(2);
      expect(clean(root.querySelector('h2')?.textContent)).toBe('Luis Fernando Villca');
      expect(labels(secondary(root))).toEqual(['Ver ficha', 'Llamar', 'WhatsApp']);
    });

    it('mientras no se sabe si tiene diagnóstico, la principal es una barra, no un botón equivocado', () => {
      const { root } = setup({ brief: null, briefState: 'loading' });

      expect(primary(root)).toBeNull();
      expect(clean(root.querySelector('.act--pending')?.textContent)).toBe(
        'Cargando la acción principal',
      );
    });

    it('si fallan lo dice y ofrece reintentar; nunca "Ninguno registrado"', () => {
      const { root, retried } = setup({ brief: null, briefState: 'error' });

      expect(facts(root)['Antecedentes']).toBe('No se pudieron cargar. Reintentar');
      expect(facts(root)['Última visita']).toBe('No se pudo cargar.');
      expect(root.textContent).not.toContain('Ninguno registrado');
      expect(root.textContent).not.toContain('Todavía no registrados');

      root.querySelector<HTMLButtonElement>('.fact .panel__retry')!.click();
      expect(retried).toHaveLength(1);
    });

    it('mientras reintenta, el mismo botón dice "Reintentando…" y otro toque no vuelve a pedir', () => {
      const { fixture, root, retried } = setup({ brief: null, briefState: 'error' });
      const retry = root.querySelector<HTMLButtonElement>('.fact .panel__retry')!;
      expect(retry.getAttribute('aria-disabled')).toBe('false');

      fixture.componentRef.setInput('briefsBusy', true);
      fixture.detectChanges();

      expect(root.querySelector('.fact .panel__retry')).toBe(retry);
      expect(clean(retry.textContent)).toBe('Reintentando…');
      expect(retry.getAttribute('aria-disabled')).toBe('true');
      expect(facts(root)['Antecedentes']).toBe('No se pudieron cargar. Reintentando…');

      retry.click();
      expect(retried).toHaveLength(0);
    });

    it('si no se pudo revisar el diagnóstico lo avisa y la principal pasa a "Ver ficha"', () => {
      const { root } = setup({ brief: null, briefState: 'error' });

      expect(clean(root.querySelector('.panel__note')?.textContent)).toBe(
        'No pudimos revisar si tiene diagnóstico.',
      );
      expect(clean(primary(root)?.textContent)).toContain('Ver ficha');
      expect(labels(secondary(root))).toEqual(['Llamar', 'WhatsApp']);
      // Un solo "Reintentar": el que va junto a los antecedentes.
      expect(root.querySelectorAll('.panel__retry')).toHaveLength(1);
    });

    it('una respuesta que no trae a este paciente se trata como no cargada', () => {
      const { root } = setup({ brief: null, briefState: 'ready' });

      expect(facts(root)['Antecedentes']).toBe('No se pudieron cargar. Reintentar');
      expect(clean(primary(root)?.textContent)).toContain('Ver ficha');
    });
  });

  describe('ficha que ya no está', () => {
    const missing = { brief: null, briefState: 'missing' as const };

    it('lo dice en Antecedentes, sin "Reintentar" y sin las acciones de la ficha', () => {
      const { root } = setup(missing);
      const text = root.textContent ?? '';

      expect(facts(root)).toEqual({
        Antecedentes: 'La ficha ya no está disponible.',
        Teléfono: '+59170000000',
      });
      expect(root.querySelector('.panel__retry')).toBeNull();
      expect(root.querySelector('.panel__note')).toBeNull();
      expect(primary(root)).toBeNull();
      expect(root.querySelector('.act--pending')).toBeNull();
      expect(labels(secondary(root))).toEqual(['Llamar', 'WhatsApp']);
      for (const absent of ['Ver ficha', 'Registrar tratamiento', 'Registrar diagnóstico']) {
        expect(text).not.toContain(absent);
      }
      // La cita sigue existiendo: sus opciones también.
      expect(clean(root.querySelector('button.panel__quiet-action')?.textContent)).toBe(
        'Más opciones de la cita',
      );
    });

    it.each<[string, string, AppointmentAgendaItem['status']]>([
      ['atendida', ATTENDED, 'confirmed'],
      ['después', LATER, 'confirmed'],
      ['no asistió', ATTENDED, 'no_show'],
    ])('en una cita %s tampoco ofrece la ficha, cobrar ni agendar otra', (_, time, status) => {
      const { root } = setup({ ...missing, time, item: { status }, owed: 500 });
      const text = root.textContent ?? '';

      expect(facts(root)).toEqual({
        Antecedentes: 'La ficha ya no está disponible.',
        Teléfono: '+59170000000',
      });
      expect(primary(root)).toBeNull();
      expect(labels(secondary(root))).toEqual(['Llamar', 'WhatsApp']);
      expect(root.querySelector('a.panel__quiet-action')).toBeNull();
      for (const absent of ['Ver ficha', 'Cobrar', 'Agendar otra cita']) {
        expect(text).not.toContain(absent);
      }
    });

    it('un invitado sin ficha sigue igual: lo suyo es registrarla', () => {
      const { root } = setup({
        ...missing,
        time: NEXT,
        item: { patientId: null, guestFirstName: 'Marta', guestPhone: '70012345' },
      });

      expect(clean(primary(root)?.textContent)).toContain('Registrar ficha');
      expect(root.textContent).not.toContain('La ficha ya no está disponible.');
    });
  });

  describe('después', () => {
    it('si debe, la principal es cobrar', () => {
      const { root } = setup({ time: LATER, owed: 7000 });

      expect(clean(primary(root)?.textContent)).toContain('Cobrar');
      expect(primary(root)?.getAttribute('href')).toBe('/dashboard/finanzas?paciente=p1');
      expect(labels(secondary(root))).toEqual(['Ver ficha', 'Llamar', 'WhatsApp']);
    });

    it('al día, la principal es ver la ficha', () => {
      const { root } = setup({ time: LATER });

      expect(clean(primary(root)?.textContent)).toContain('Ver ficha');
      expect(labels(secondary(root))).toEqual(['Llamar', 'WhatsApp']);
      expect(
        root.querySelector<HTMLElement>('.panel__actions')?.style.getPropertyValue('--per-row'),
      ).toBe('2');
    });

    it('no depende del diagnóstico: aunque falte, no lo pide ni lo avisa', () => {
      const { root } = setup({ time: LATER, brief: null, briefState: 'error' });

      expect(clean(primary(root)?.textContent)).toContain('Ver ficha');
      expect(root.querySelector('.panel__note')).toBeNull();
    });

    it('mientras cargan los saldos, el saldo y la principal son barras', () => {
      const { root } = setup({ time: LATER, owed: null, balanceState: 'loading' });

      expect(facts(root)['Saldo']).toBe('Cargando');
      expect(primary(root)).toBeNull();
      expect(root.querySelector('.act--pending')).not.toBeNull();
    });

    it('si los saldos fallan dice que no se pudo consultar y "Cobrar" no es la principal', () => {
      const { root } = setup({ time: LATER, owed: null, balanceState: 'error' });

      expect(facts(root)['Saldo']).toBe('No se pudo consultar');
      expect(clean(primary(root)?.textContent)).toContain('Ver ficha');
      expect(root.textContent).not.toContain('Al día');
      expect(root.textContent).not.toContain('Cobrar');
    });
  });

  describe('atendida', () => {
    it('sin diagnóstico: lo dice y la principal es registrarlo', () => {
      const { root } = setup({ time: ATTENDED, brief: brief({ dentalExamsCount: 0 }) });

      expect(facts(root)).toEqual({
        Hoy: 'Todavía no registraste nada',
        Diagnóstico: 'Todavía no está registrado',
        Saldo: 'Al día',
      });
      expect(clean(primary(root)?.textContent)).toContain('Registrar diagnóstico');
    });

    it('con diagnóstico y sin nada registrado hoy, la principal es registrar el tratamiento', () => {
      const { root } = setup({ time: ATTENDED });

      expect(facts(root)).toEqual({ Hoy: 'Todavía no registraste nada', Saldo: 'Al día' });
      expect(clean(primary(root)?.textContent)).toContain('Registrar tratamiento');
      // Atendida: ya no se ofrece llamar.
      expect(labels(secondary(root))).toEqual(['Ver ficha', 'WhatsApp']);
    });

    it('con el tratamiento de hoy registrado y saldo, la principal es cobrar', () => {
      const { root } = setup({ time: ATTENDED, treatedToday: true, owed: 1170 });

      expect(facts(root)).toEqual({ Hoy: 'Tratamiento registrado', Saldo: 'Debe Bs. 1,170.00' });
      expect(clean(primary(root)?.textContent)).toContain('Cobrar');
      expect(labels(secondary(root))).toEqual(['Ver ficha', 'WhatsApp']);
    });

    it('con el tratamiento de hoy registrado y al día, la principal es ver la ficha', () => {
      const { root } = setup({ time: ATTENDED, treatedToday: true });

      expect(clean(primary(root)?.textContent)).toContain('Ver ficha');
      expect(labels(secondary(root))).toEqual(['WhatsApp']);
      expect(root.textContent).not.toContain('Ver lo registrado');
    });

    it('si debe y falta registrar, "Cobrar" queda entre las secundarias', () => {
      const { root } = setup({ time: ATTENDED, owed: 500 });

      expect(clean(primary(root)?.textContent)).toContain('Registrar tratamiento');
      expect(labels(secondary(root))).toEqual(['Ver ficha', 'Cobrar', 'WhatsApp']);
    });

    it('ofrece agendar otra cita, discreto, con el paciente ya elegido', () => {
      const { root } = setup({ time: ATTENDED });
      const book = root.querySelector<HTMLAnchorElement>('a.panel__quiet-action')!;

      expect(clean(book.textContent)).toBe('Agendar otra cita');
      expect(book.getAttribute('href')).toBe('/dashboard/agenda?agendar=p1');
    });

    it('si no se pudo revisar el diagnóstico, el aviso lleva su "Reintentar"', () => {
      const { root, retried } = setup({ time: ATTENDED, brief: null, briefState: 'error' });
      const note = root.querySelector('.panel__note')!;

      expect(clean(note.textContent)).toBe('No pudimos revisar si tiene diagnóstico. Reintentar');
      expect(clean(primary(root)?.textContent)).toContain('Ver ficha');

      note.querySelector<HTMLButtonElement>('.panel__retry')!.click();
      expect(retried).toHaveLength(1);
    });

    it('mientras reintenta, el "Reintentar" del aviso dice "Reintentando…"', () => {
      const { root, retried } = setup({
        time: ATTENDED,
        brief: null,
        briefState: 'error',
        briefsBusy: true,
      });
      const retry = root.querySelector<HTMLButtonElement>('.panel__note .panel__retry')!;

      expect(clean(retry.textContent)).toBe('Reintentando…');
      expect(retry.getAttribute('aria-disabled')).toBe('true');
      retry.click();
      expect(retried).toHaveLength(0);
    });

    it('mientras cargan los saldos no se sabe si registró algo hoy: barras', () => {
      const { root } = setup({
        time: ATTENDED,
        owed: null,
        treatedToday: null,
        balanceState: 'loading',
      });

      expect(facts(root)).toEqual({ Hoy: 'Cargando', Saldo: 'Cargando' });
      expect(primary(root)).toBeNull();
      expect(root.querySelector('.act--pending')).not.toBeNull();
    });

    it('si los saldos fallan, lo dice y la principal sigue siendo registrar el tratamiento', () => {
      const { root } = setup({
        time: ATTENDED,
        owed: null,
        treatedToday: null,
        balanceState: 'error',
      });

      expect(facts(root)).toEqual({ Hoy: 'No se pudo consultar', Saldo: 'No se pudo consultar' });
      expect(clean(primary(root)?.textContent)).toContain('Registrar tratamiento');
    });
  });

  describe('no asistió', () => {
    it('la principal es agendar otra cita; después, contactar y ver la ficha', () => {
      const { root } = setup({ time: ATTENDED, item: { status: 'no_show' } });

      expect(clean(root.querySelector('.tag')?.textContent)).toBe('No asistió');
      expect(clean(primary(root)?.textContent)).toContain('Agendar otra cita');
      expect(primary(root)?.getAttribute('href')).toBe('/dashboard/agenda?agendar=p1');
      expect(labels(secondary(root))).toEqual(['Llamar', 'WhatsApp', 'Ver ficha']);
      expect(facts(root)).toEqual({ Saldo: 'Al día', Teléfono: '+59170000000' });
      // "Agendar otra cita" ya es la principal: no se repite abajo.
      expect(root.querySelector('a.panel__quiet-action')).toBeNull();
    });
  });

  describe('invitado sin ficha', () => {
    const guest: Partial<AppointmentAgendaItem> = {
      patientId: null,
      patientFirstName: null,
      patientLastNamePaternal: null,
      patientPhone: null,
      guestFirstName: 'Marta',
      guestLastNamePaternal: 'Rojas',
      guestPhone: '70012345',
      source: 'public_web',
    };

    it('lleva "Sin ficha", su teléfono y su origen, y la principal es registrar la ficha', () => {
      const { root } = setup({ time: NEXT, item: guest, brief: null });

      expect([...root.querySelectorAll('.tag')].map((t) => clean(t.textContent))).toEqual([
        'Sigue',
        'Sin ficha',
      ]);
      expect(facts(root)).toEqual({
        Teléfono: '70012345',
        Origen: 'Consulta reservada por la web',
      });
      expect(clean(root.querySelector('.panel__note')?.textContent)).toBe(
        'Todavía no tiene ficha en la clínica.',
      );
      expect(clean(primary(root)?.textContent)).toContain('Registrar ficha');
      expect(primary(root)?.getAttribute('href')).toBe('/dashboard/pacientes/nuevo?cita=cita-1');
      expect(labels(secondary(root))).toEqual(['Llamar', 'WhatsApp']);
      // Un número de 8 dígitos sin código de país es de Bolivia.
      expect(secondary(root)[0].getAttribute('href')).toBe('tel:+59170012345');
    });

    it('no ofrece ficha, tratamiento, cobro ni antecedentes', () => {
      const { root } = setup({ time: ATTENDED, item: guest, brief: null });
      const text = root.textContent ?? '';

      for (const absent of [
        'Ver ficha',
        'Registrar tratamiento',
        'Cobrar',
        'Antecedentes',
        'Saldo',
      ]) {
        expect(text).not.toContain(absent);
      }
      expect(text).not.toContain('No pudimos revisar si tiene diagnóstico');
      expect(root.querySelector('a.panel__quiet-action')).toBeNull();
    });

    it('sin teléfono queda solo la principal', () => {
      const { root } = setup({ time: NEXT, item: { ...guest, guestPhone: null }, brief: null });

      expect(labels(secondary(root))).toEqual([]);
      expect(facts(root)).toEqual({ Origen: 'Consulta reservada por la web' });
    });

    it.each([
      ['whatsapp', 'Reservada por WhatsApp'],
      ['doctor', 'Agendada por el doctor'],
      ['otro', 'Reserva'],
    ])('el origen "%s" se lee "%s"', (source, label) => {
      const { root } = setup({ time: NEXT, item: { ...guest, source }, brief: null });

      expect(facts(root)['Origen']).toBe(label);
    });

    it('sin ningún nombre saluda sin él en WhatsApp', () => {
      const { root } = setup({
        time: NEXT,
        item: { ...guest, guestFirstName: null, guestLastNamePaternal: null },
        brief: null,
      });

      expect(clean(root.querySelector('h2')?.textContent)).toBe('Paciente sin datos');
      expect(decodeURIComponent(secondary(root)[1].href)).toContain(
        'text=Hola, te escribimos de la Clínica Guizada Aliaga por tu cita de hoy a las 10:30.',
      );
    });
  });

  describe('más opciones de la cita', () => {
    it('es un botón discreto que pide abrir la hoja de esa cita', () => {
      const { root, opened } = setup();
      const more = root.querySelector<HTMLButtonElement>('button.panel__quiet-action')!;

      expect(clean(more.textContent)).toBe('Más opciones de la cita');
      expect(more.getAttribute('type')).toBe('button');

      more.click();
      expect(opened).toEqual(['cita-1']);
    });

    it('no reimplementa "No asistió", "Reprogramar" ni "Cancelar cita"', () => {
      const { root } = setup();
      const text = root.textContent ?? '';

      for (const absent of ['No asistió', 'Reprogramar', 'Cancelar cita']) {
        expect(text).not.toContain(absent);
      }
    });
  });

  describe('mientras carga la jornada', () => {
    it('muestra la forma del panel en gris', () => {
      TestBed.configureTestingModule({
        imports: [DayPatientPanelComponent],
        providers: [provideRouter([])],
      });
      const fixture = TestBed.createComponent(DayPatientPanelComponent);
      fixture.componentRef.setInput('appointment', null);
      fixture.componentRef.setInput('item', null);
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      const section = root.querySelector('section.panel--loading');

      expect(section?.getAttribute('aria-busy')).toBe('true');
      expect(section?.getAttribute('aria-label')).toBe('Cargando al paciente de tu jornada');
      expect(root.querySelectorAll('.panel__skeleton--button')).toHaveLength(3);
      expect(root.querySelector('a, button')).toBeNull();
    });
  });
});
