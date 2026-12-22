import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DayBandComponent } from './day-band';
import { buildDayBand } from '../../utils/day-band';
import type { DayBand, DayBandInput } from '../../utils/day-band';
import type {
  AppointmentAgendaItem,
  DoctorScheduleBlock,
  TimeBlock,
} from '../../../appointments/models/appointment.model';

/** Miércoles 23 de diciembre de 2026, el día de la maqueta. */
const DATE = '2026-12-23';

function iso(time: string): string {
  return `${DATE}T${time}:00-04:00`;
}

function at(time: string): number {
  return Date.parse(iso(time));
}

interface ApptOptions extends Partial<AppointmentAgendaItem> {
  minutes?: number;
}

function appt(id: string, time: string, options: ApptOptions = {}): AppointmentAgendaItem {
  const { minutes = 30, ...rest } = options;
  return {
    id,
    appointmentDatetime: iso(time),
    status: 'confirmed',
    patientId: `p-${id}`,
    patientFirstName: 'Ana',
    patientLastNamePaternal: 'Pérez',
    patientPhone: null,
    patientEmail: null,
    guestFirstName: null,
    guestLastNamePaternal: null,
    guestPhone: null,
    doctorId: 'doc-1',
    doctorName: null,
    doctorColor: null,
    durationMinutes: minutes,
    source: 'doctor',
    treatmentId: null,
    treatmentName: null,
    notes: null,
    cancelledAt: null,
    ...rest,
  };
}

function person(patientId: string, first: string, last: string): ApptOptions {
  return { patientId, patientFirstName: first, patientLastNamePaternal: last };
}

/** Las cinco citas de la maqueta C. */
const MOCKUP: AppointmentAgendaItem[] = [
  appt('a1', '09:00', person('p1', 'José Miguel', 'Ramos')),
  appt('a2', '09:30', person('p2', 'Wilson', 'Choque')),
  appt('a3', '10:00', {
    ...person('p3', 'Luis Fernando', 'Villca'),
    treatmentName: 'Limpieza, profilaxis y flúor',
  }),
  appt('a4', '10:30', person('p4', 'Carlos Alberto', 'Mendoza')),
  appt('a5', '11:00', person('p5', 'Valeria', 'Soria')),
];

const BALANCES = [
  { patientId: 'p1', balance: 1170 },
  { patientId: 'p5', balance: 7000 },
];

const BRIEFS = [
  { patientId: 'p1', dentalExamsCount: 2 },
  { patientId: 'p2', dentalExamsCount: 0 },
  { patientId: 'p3', dentalExamsCount: 1 },
  { patientId: 'p4', dentalExamsCount: 1 },
  { patientId: 'p5', dentalExamsCount: 1 },
];

/** Miércoles (3) de 08:30 a 12:30. */
const MORNING: DoctorScheduleBlock[] = [{ weekday: 3, start: '08:30', end: '12:30' }];
const SPLIT: DoctorScheduleBlock[] = [...MORNING, { weekday: 3, start: '15:00', end: '18:00' }];

function band(overrides: Partial<DayBandInput> = {}): DayBand {
  return buildDayBand({
    date: DATE,
    schedule: MORNING,
    appointments: MOCKUP,
    timeBlocks: [],
    now: at('10:10'),
    maxPerRow: 10,
    balances: BALANCES,
    briefs: BRIEFS,
    ...overrides,
  });
}

function setup(model: DayBand | null, selectedId: string | null = null) {
  TestBed.configureTestingModule({
    imports: [DayBandComponent],
    providers: [provideRouter([])],
  });
  const fixture = TestBed.createComponent(DayBandComponent);
  fixture.componentRef.setInput('band', model);
  fixture.componentRef.setInput('selectedId', selectedId);
  const picked: string[] = [];
  const measured: number[] = [];
  fixture.componentInstance.picked.subscribe((id) => picked.push(id));
  fixture.componentInstance.measured.subscribe((width) => measured.push(width));
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const blocks = () => [...root.querySelectorAll<HTMLButtonElement>('button[data-appointment]')];
  const block = (id: string) =>
    root.querySelector<HTMLButtonElement>(`button[data-appointment="${id}"]`)!;
  return { fixture, root, blocks, block, picked, measured };
}

function press(element: HTMLElement, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  return event;
}

describe('DayBandComponent', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('los bloques', () => {
    it('la franja es una sección con el nombre de la jornada', () => {
      const { root } = setup(band());

      expect(root.querySelector('section.band')?.getAttribute('aria-label')).toBe(
        'Tu jornada de hoy, de 08:30 a 12:30: 5 citas',
      );
    });

    it('cada cita es un botón con su nombre completo y el elegido queda presionado', () => {
      const { blocks } = setup(band(), 'a3');

      expect(blocks().map((b) => b.getAttribute('type'))).toEqual(Array(5).fill('button'));
      expect(blocks().map((b) => b.getAttribute('aria-label'))).toEqual([
        '09:00 a 09:30, José Miguel Ramos, consulta odontológica. Atendida.',
        '09:30 a 10:00, Wilson Choque, consulta odontológica. Atendida, sin diagnóstico.',
        '10:00 a 10:30, Luis Fernando Villca, limpieza, profilaxis y flúor. Ahora.',
        '10:30 a 11:00, Carlos Alberto Mendoza, consulta odontológica. Sigue.',
        '11:00 a 11:30, Valeria Soria, consulta odontológica. Debe Bs. 7,000.00.',
      ]);
      expect(blocks().map((b) => b.getAttribute('aria-pressed'))).toEqual([
        'false',
        'false',
        'true',
        'false',
        'false',
      ]);
    });

    it('lo que se ve del bloque queda fuera del lector de pantalla: el nombre va en el aria-label', () => {
      const { block } = setup(band());

      expect(block('a3').querySelector('.slot__in')?.getAttribute('aria-hidden')).toBe('true');
    });

    it('lleva la hora, las iniciales, el primer nombre, el nombre completo y la marca', () => {
      const { block } = setup(band());
      const now = block('a3');

      expect(now.querySelector('.slot__time')?.textContent?.trim()).toBe('10:00');
      expect(now.querySelector('.slot__short')?.textContent?.trim()).toBe('LV');
      expect(now.querySelector('.slot__first')?.textContent?.trim()).toBe('Luis');
      expect(now.querySelector('.slot__name')?.textContent?.trim()).toBe('Luis Fernando Villca');
      expect(now.querySelector('.slot__mark')?.textContent?.trim()).toBe('Ahora');
    });

    it('pinta de naranja solo el de ahora y apaga los atendidos', () => {
      const { blocks } = setup(band());

      expect(blocks().map((b) => b.classList.contains('slot--now'))).toEqual([
        false,
        false,
        true,
        false,
        false,
      ]);
      expect(blocks().map((b) => b.classList.contains('slot--done'))).toEqual([
        true,
        true,
        false,
        false,
        false,
      ]);
    });

    it('"sin diagnóstico" y "debe" llevan cada uno su signo, no solo un color', () => {
      const { block } = setup(band());
      const undiagnosed = block('a2');
      const owes = block('a5');

      expect(undiagnosed.querySelector('.slot__mark')?.textContent).toContain('Sin diagnóstico');
      expect(undiagnosed.querySelector('.slot__sign .material-symbols-outlined')?.textContent).toBe(
        'error',
      );
      expect(owes.querySelector('.slot__mark-long')?.textContent).toBe('Debe Bs. 7,000.00');
      expect(owes.querySelector('.slot__mark-short')?.textContent).toBe('Debe');
      expect(owes.querySelector('.slot__sign')?.textContent?.trim()).toBe('Bs');
      expect(owes.querySelector('.slot__sign .material-symbols-outlined')).toBeNull();
    });

    it('la que sigue no lleva signo en el bloque angosto', () => {
      const { block } = setup(band());

      expect(block('a4').querySelector('.slot__sign')?.textContent?.trim()).toBe('');
    });

    it('una cita que no dura 30 minutos lo dice junto a la hora', () => {
      const { block } = setup(band({ appointments: [appt('largo', '10:30', { minutes: 60 })] }));

      expect(
        block('largo').querySelector('.slot__time')?.textContent?.replace(/\s+/g, ' ').trim(),
      ).toBe('10:30 · 1 h');
      expect(block('largo').parentElement?.style.gridColumn).toBe('5 / span 2');
    });

    it('sin nombre dibuja un ícono de persona en lugar de las iniciales', () => {
      const { block } = setup(
        band({
          appointments: [
            appt('x', '10:30', {
              patientId: null,
              patientFirstName: null,
              patientLastNamePaternal: null,
            }),
          ],
        }),
      );

      expect(block('x').querySelector('.slot__short .material-symbols-outlined')?.textContent).toBe(
        'person',
      );
      expect(block('x').querySelector('.slot__first')?.textContent?.trim()).toBe(
        'Paciente sin datos',
      );
    });

    it('avisa cuál se eligió al tocarlo', () => {
      const { block, picked } = setup(band(), 'a3');

      block('a5').click();

      expect(picked).toEqual(['a5']);
    });
  });

  describe('libres y bloqueados', () => {
    it('lo bloqueado y lo libre que ya pasó son texto sin foco, con su horario para el lector de pantalla', () => {
      const blocked: TimeBlock[] = [
        {
          id: 'tb',
          doctorId: 'doc-1',
          startsAt: iso('11:30'),
          endsAt: iso('12:00'),
          reason: 'Curso',
        },
      ];
      const { root } = setup(band({ timeBlocks: blocked }));
      const free = [...root.querySelectorAll<HTMLElement>('.free')];
      const busy = root.querySelector<HTMLElement>('.blocked')!;

      expect(free.map((f) => f.querySelector('.free__label')?.textContent)).toEqual([
        'Libre · 30 min',
        'Libre · 30 min',
      ]);
      expect(free.map((f) => f.querySelector('.visually-hidden')?.textContent)).toEqual([
        'Libre, de 08:30 a 09:00',
        'Libre, de 12:00 a 12:30',
      ]);
      expect(busy.querySelector('.blocked__label')?.textContent).toBe('Curso');
      expect(busy.querySelector('.visually-hidden')?.textContent).toBe(
        'Horario bloqueado: Curso, de 11:30 a 12:00',
      );
      // A las 10:10 el libre de las 08:30 ya pasó; el de las 12:00 todavía se puede agendar.
      for (const element of [free[0], busy]) {
        expect(element.tagName).toBe('DIV');
        expect(element.hasAttribute('tabindex')).toBe(false);
        expect(element.querySelector('a, button')).toBeNull();
      }
      expect(free[0].classList).not.toContain('free--open');
      expect(free[1].classList).toContain('free--open');
      expect(free[1].querySelector('a.free__book')).not.toBeNull();
    });

    it('cada celda ocupa las columnas de su horario', () => {
      const { root } = setup(band());
      const row = root.querySelector<HTMLElement>('.band__row')!;
      const free = [...root.querySelectorAll<HTMLElement>('.free')];

      expect(row.style.getPropertyValue('--cols')).toBe('8');
      expect(free.map((f) => f.style.gridColumn)).toEqual(['1 / span 1', '7 / span 2']);
    });

    it('un día sin citas con horario ofrece agendar en la primera media hora que no empezó', () => {
      const { root, blocks } = setup(band({ appointments: [], now: at('08:00') }));
      const book = root.querySelector<HTMLAnchorElement>('.free__book');

      expect(blocks()).toHaveLength(0);
      expect(root.querySelector('.free')?.classList).toContain('free--open');
      expect(root.querySelector('.free__label')?.textContent).toBe('Libre · 4 h');
      expect(book?.querySelector('.free__book-text')?.textContent).toBe('Agendar una cita');
      expect(book?.querySelector('.free__book-short')?.textContent).toBe('Libre · 4 h');
      expect(book?.getAttribute('aria-label')).toBe('Agendar una cita a las 08:30');
      expect(book?.getAttribute('href')).toBe('/dashboard/agenda?dia=2026-12-23&hora=08:30');
    });

    it('en un libre angosto el acceso queda en el signo, y en el celular dice cuánto dura', () => {
      // jsdom no evalúa container queries: se revisa la regla compilada del componente.
      const def = (DayBandComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp;
      const css = def.styles.join('\n').replaceAll(/\s+/g, ' ');

      expect(css).toMatch(
        /@container \(max-width: ?140px\) ?\{ ?\.free__book-text[^{]*\{ ?display: ?none/,
      );
      expect(css).toMatch(
        /@media \(max-width: ?767px\) ?\{ ?\.free__book-short[^{]*\{ ?display: ?inline/,
      );
      expect(css).not.toContain('repeating-linear-gradient');
    });

    it('pasado el horario ya no ofrece agendar', () => {
      const { root } = setup(band({ appointments: [], now: at('13:00') }));

      expect(root.querySelector('.free__book')).toBeNull();
    });

    it('con citas, el libre que todavía no empezó lleva el acceso con su hora', () => {
      const { root } = setup(band());
      const links = [...root.querySelectorAll<HTMLAnchorElement>('.free__book')];

      expect(links.map((a) => a.getAttribute('href'))).toEqual([
        '/dashboard/agenda?dia=2026-12-23&hora=11:30',
      ]);
    });
  });

  describe('teclado', () => {
    it('las flechas pasan de un bloque a otro', () => {
      const { block } = setup(band(), 'a3');
      block('a3').focus();

      const right = press(block('a3'), 'ArrowRight');
      expect(document.activeElement).toBe(block('a4'));
      expect(right.defaultPrevented).toBe(true);

      press(block('a4'), 'ArrowLeft');
      press(block('a3'), 'ArrowLeft');
      expect(document.activeElement).toBe(block('a2'));
    });

    it('Inicio y Fin van al primero y al último', () => {
      const { block } = setup(band(), 'a3');
      block('a3').focus();

      press(block('a3'), 'End');
      expect(document.activeElement).toBe(block('a5'));

      press(block('a5'), 'Home');
      expect(document.activeElement).toBe(block('a1'));
    });

    it('en un extremo la flecha no saca el foco de la franja', () => {
      const { block } = setup(band());
      block('a1').focus();

      press(block('a1'), 'ArrowLeft');
      expect(document.activeElement).toBe(block('a1'));

      block('a5').focus();
      press(block('a5'), 'ArrowRight');
      expect(document.activeElement).toBe(block('a5'));
    });

    it('las flechas mueven el foco sin elegir; las demás teclas siguen su curso', () => {
      const { block, picked } = setup(band(), 'a3');
      block('a3').focus();

      press(block('a3'), 'ArrowRight');
      const tab = press(block('a4'), 'Tab');
      const enter = press(block('a4'), 'Enter');

      expect(picked).toEqual([]);
      expect(tab.defaultPrevented).toBe(false);
      expect(enter.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(block('a4'));
    });

    it('las flechas también recorren las fichas de fuera del horario, en orden', () => {
      const { block } = setup(
        band({
          schedule: SPLIT,
          appointments: [appt('m', '12:00'), appt('fuera', '13:00'), appt('t', '15:00')],
        }),
      );
      block('m').focus();

      press(block('m'), 'ArrowRight');
      expect(document.activeElement).toBe(block('fuera'));

      press(block('fuera'), 'ArrowRight');
      expect(document.activeElement).toBe(block('t'));
    });
  });

  describe('la marca de la hora', () => {
    it('se dibuja en su fila, en la posición de la hora, oculta al lector de pantalla', () => {
      const { root } = setup(band());
      const needle = root.querySelector<HTMLElement>('.needle')!;

      // 10:10 son 100 de los 240 minutos de la fila.
      expect(Number.parseFloat(needle.style.left)).toBeCloseTo(41.667, 2);
      expect(needle.getAttribute('aria-hidden')).toBe('true');
      expect(needle.querySelector('.needle__label')?.textContent).toBe('10:10');
      expect(needle.classList.contains('needle--start')).toBe(false);
      expect(needle.classList.contains('needle--end')).toBe(false);
      expect(root.querySelector('.band__row--marked')).not.toBeNull();
    });

    it('cerca de un canto la etiqueta se corre hacia adentro', () => {
      const start = setup(band({ now: at('08:35') }));
      expect(start.root.querySelector('.needle')?.classList.contains('needle--start')).toBe(true);

      TestBed.resetTestingModule();
      const end = setup(band({ now: at('12:25') }));
      expect(end.root.querySelector('.needle')?.classList.contains('needle--end')).toBe(true);
    });

    it('esconde el rótulo de la columna que quedaría debajo de la etiqueta', () => {
      const { root } = setup(band({ now: at('10:02') }));
      const hours = [...root.querySelectorAll<HTMLElement>('.band__hour')];

      expect(hours.map((h) => h.textContent)).toEqual([
        '08:30',
        '09:00',
        '09:30',
        '10:00',
        '10:30',
        '11:00',
        '11:30',
        '12:00',
      ]);
      expect(
        hours.filter((h) => h.classList.contains('band__hour--covered')).map((h) => h.textContent),
      ).toEqual(['10:00']);
    });

    it('lejos de un rótulo no esconde ninguno', () => {
      const { root } = setup(band({ now: at('10:15') }));

      expect(root.querySelector('.band__hour--covered')).toBeNull();
    });

    it('fuera del horario no hay marca', () => {
      const { root } = setup(band({ now: at('13:00') }));

      expect(root.querySelector('.needle')).toBeNull();
      expect(root.querySelector('.band__row--marked')).toBeNull();
    });
  });

  describe('filas', () => {
    it('con horario partido hay una fila por bloque y la pausa va escrita entre las dos', () => {
      const { root } = setup(band({ schedule: SPLIT }));
      const rows = [...root.querySelectorAll<HTMLElement>('.band__row')];

      expect(rows.map((r) => r.querySelector('.band__range')?.textContent)).toEqual([
        '08:30 a 12:30',
        '15:00 a 18:00',
      ]);
      expect(rows.map((r) => r.style.getPropertyValue('--cols'))).toEqual(['8', '6']);
      expect([...root.querySelectorAll('.band__pause')].map((p) => p.textContent)).toEqual([
        'Pausa · 12:30 a 15:00',
      ]);
      // La marca de las 10:10 va solo en la fila de la mañana.
      expect(rows[0].querySelector('.needle')).not.toBeNull();
      expect(rows[1].querySelector('.needle')).toBeNull();
    });

    it('la cita que empieza fuera del horario es una ficha con hora y nombre, y se elige igual', () => {
      const { root, block, picked } = setup(
        band({
          schedule: SPLIT,
          appointments: [
            ...MOCKUP,
            appt('fuera', '13:00', person('p9', 'Wilson Andrés', 'Choque')),
          ],
        }),
        'fuera',
      );
      const chip = block('fuera');

      expect(root.querySelector('.band__off-label')?.textContent).toBe('Fuera de tu horario');
      expect(chip.classList.contains('chip')).toBe(true);
      expect(chip.getAttribute('aria-pressed')).toBe('true');
      expect(chip.getAttribute('aria-label')).toBe(
        '13:00 a 13:30, Wilson Andrés Choque, consulta odontológica. Fuera de tu horario.',
      );
      expect(chip.querySelector('.chip__time')?.textContent).toBe('13:00');
      expect(chip.querySelector('.chip__name')?.textContent).toBe('Wilson Andrés Choque');
      expect(chip.querySelector('.chip__first')?.textContent).toBe('Wilson');

      chip.click();
      expect(picked).toEqual(['fuera']);
    });

    it('la ficha de fuera del horario lleva su marca y se pinta si está en curso', () => {
      const { block } = setup(
        band({ schedule: SPLIT, appointments: [appt('fuera', '13:00')], now: at('13:10') }),
      );
      const chip = block('fuera');

      expect(chip.classList.contains('chip--now')).toBe(true);
      expect(chip.querySelector('.chip__mark')?.textContent).toBe('Ahora');
    });

    it('con tres filas o más la franja es compacta', () => {
      // 14:00 a 20:00 son 12 medias horas: con 6 por fila quedan dos; sumada la mañana, tres.
      const schedule: DoctorScheduleBlock[] = [
        ...MORNING,
        { weekday: 3, start: '14:00', end: '20:00' },
      ];
      const three = setup(band({ schedule, maxPerRow: 8 }));
      expect(three.root.querySelectorAll('.band__row')).toHaveLength(3);
      expect(three.root.querySelector('.band')?.classList.contains('band--compact')).toBe(true);

      TestBed.resetTestingModule();
      const one = setup(band());
      expect(one.root.querySelector('.band')?.classList.contains('band--compact')).toBe(false);
    });
  });

  describe('citas a la misma hora', () => {
    it('dos se apilan en la misma celda', () => {
      const { root, blocks } = setup(
        band({ appointments: [appt('uno', '10:00'), appt('dos', '10:00', { status: 'no_show' })] }),
      );
      const cell = root.querySelector<HTMLElement>('.cell')!;

      expect(cell.classList.contains('cell--stacked')).toBe(true);
      expect(cell.classList.contains('cell--deep')).toBe(false);
      expect(blocks().map((b) => b.dataset['appointment'])).toEqual(['uno', 'dos']);
      expect(root.querySelector<HTMLElement>('.band__row')?.style.getPropertyValue('--stack')).toBe(
        '2',
      );
    });

    it('con más de tres se ven dos y un enlace a la agenda del día', () => {
      const { root, blocks } = setup(
        band({
          appointments: [
            appt('a', '10:00'),
            appt('b', '10:00'),
            appt('c', '10:00'),
            appt('d', '10:00'),
          ],
        }),
      );
      const more = root.querySelector<HTMLAnchorElement>('.cell__more')!;

      expect(blocks()).toHaveLength(2);
      expect(root.querySelector('.cell')?.classList.contains('cell--deep')).toBe(true);
      expect(more.textContent?.trim()).toBe('+2 más');
      expect(more.getAttribute('aria-label')).toBe('+2 más a esta hora. Abrir la agenda del día');
      expect(more.getAttribute('href')).toBe('/dashboard/agenda?dia=2026-12-23');
    });

    it('una sola cita no se marca como apilada', () => {
      const { root } = setup(band());

      expect(root.querySelector('.cell--stacked')).toBeNull();
      expect(root.querySelector('.cell__more')).toBeNull();
    });
  });

  describe('mientras carga', () => {
    it('muestra una fila de ocho celdas grises y ningún bloque', () => {
      const { root, blocks } = setup(null);
      const section = root.querySelector('section.band--loading');

      expect(section?.getAttribute('aria-busy')).toBe('true');
      expect(section?.getAttribute('aria-label')).toBe('Cargando tu jornada de hoy');
      expect(root.querySelectorAll('.band__skeleton')).toHaveLength(8);
      expect(blocks()).toHaveLength(0);
    });
  });

  describe('medida del ancho', () => {
    it('sin ResizeObserver no falla ni avisa ningún ancho', () => {
      const { measured, blocks } = setup(band());

      expect(measured).toEqual([]);
      expect(blocks()).toHaveLength(5);
    });

    it('con ResizeObserver avisa el ancho de la franja cada vez que cambia', async () => {
      const observers: FakeResizeObserver[] = [];
      class FakeResizeObserver {
        readonly observe = vi.fn();
        readonly disconnect = vi.fn();
        constructor(readonly callback: (entries: { contentRect: { width: number } }[]) => void) {
          observers.push(this);
        }
      }
      vi.stubGlobal('ResizeObserver', FakeResizeObserver);
      const { fixture, measured } = setup(band());
      await fixture.whenStable();
      const [observer] = observers;

      expect(observer.observe).toHaveBeenCalledWith(fixture.nativeElement);

      observer.callback([{ contentRect: { width: 373.6 } }]);
      observer.callback([{ contentRect: { width: 374.2 } }]);
      observer.callback([{ contentRect: { width: 0 } }]);
      observer.callback([]);
      observer.callback([{ contentRect: { width: 1056 } }]);

      expect(measured).toEqual([374, 1056]);

      fixture.destroy();
      expect(observer.disconnect).toHaveBeenCalled();
    });
  });
});
