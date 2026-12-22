import type {
  AppointmentAgendaItem,
  DoctorScheduleBlock,
  TimeBlock,
} from '../../appointments/models/appointment.model';
import { buildDayBand } from './day-band';
import {
  buildDayHeadline,
  buildNextDayLine,
  buildReceivable,
  buildResolveList,
  buildWeek,
  defaultSelectedId,
  RESOLVE_EMPTY_TEXT,
  WEEK_ARIA_LABEL,
} from './day-summary';
import type { DayPatientsInput, DaySummaryInput } from './day-summary';

/** Miércoles 23 de diciembre de 2026, el día de la maqueta. */
const DATE = '2026-12-23';
const THURSDAY = '2026-12-24';
const MONDAY = '2026-12-28';

function iso(time: string, date = DATE): string {
  return `${date}T${time}:00-04:00`;
}

function at(time: string, date = DATE): number {
  return Date.parse(iso(time, date));
}

interface ApptOptions extends Partial<AppointmentAgendaItem> {
  minutes?: number;
  date?: string;
}

function appt(id: string, time: string, options: ApptOptions = {}): AppointmentAgendaItem {
  const { minutes = 30, date = DATE, ...rest } = options;
  return {
    id,
    appointmentDatetime: iso(time, date),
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
    doctorName: 'Dra. Lucía',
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

const NAMELESS: ApptOptions = {
  patientId: null,
  patientFirstName: null,
  patientLastNamePaternal: null,
};

/** Las cinco citas de la maqueta C. */
const MOCKUP: AppointmentAgendaItem[] = [
  appt('a1', '09:00', person('p1', 'José Miguel', 'Ramos')),
  appt('a2', '09:30', person('p2', 'Wilson', 'Choque')),
  appt('a3', '10:00', person('p3', 'Luis Fernando', 'Villca')),
  appt('a4', '10:30', person('p4', 'Carlos Alberto', 'Mendoza')),
  appt('a5', '11:00', person('p5', 'Valeria', 'Soria')),
];

const BALANCES = [
  { patientId: 'p1', balance: 1170 },
  { patientId: 'p3', balance: 0 },
  { patientId: 'p4', balance: 1170 },
  { patientId: 'p5', balance: 7000 },
];

const BRIEFS = [
  { patientId: 'p1', dentalExamsCount: 2 },
  { patientId: 'p2', dentalExamsCount: 0 },
  { patientId: 'p3', dentalExamsCount: 1 },
  { patientId: 'p4', dentalExamsCount: 1 },
  { patientId: 'p5', dentalExamsCount: 3 },
];

function onDays(days: number[], start: string, end: string): DoctorScheduleBlock[] {
  return days.map((weekday) => ({ weekday, start, end }));
}

/** Horas apartadas con inicio y fin ISO (pueden ser de otros días). */
function timeBlock(id: string, startsAt: string, endsAt: string): TimeBlock {
  return { id, doctorId: 'doc-1', startsAt, endsAt, reason: null };
}

const MORNING = onDays([1, 2, 3, 4, 5], '08:30', '12:30');
const SPLIT = [...MORNING, { weekday: 3, start: '15:00', end: '18:00' }];

/** `count` citas seguidas de 30 minutos desde `from`. */
function run(count: number, from: string, date = DATE, prefix = 'r'): AppointmentAgendaItem[] {
  const [hours, minutes] = from.split(':').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const total = hours * 60 + minutes + i * 30;
    const time = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    return appt(`${prefix}${String(i + 1).padStart(2, '0')}`, time, { date });
  });
}

function summary(over: Partial<DaySummaryInput> = {}): DaySummaryInput {
  return { date: DATE, schedule: MORNING, appointments: MOCKUP, now: at('10:10'), ...over };
}

function patients(over: Partial<DayPatientsInput> = {}): DayPatientsInput {
  return {
    date: DATE,
    appointments: MOCKUP,
    now: at('10:10'),
    balances: BALANCES,
    briefs: BRIEFS,
    ...over,
  };
}

function headlineText(over: Partial<DaySummaryInput> = {}): string {
  return buildDayHeadline(summary(over)).text;
}

describe('buildDayHeadline: antes de la primera cita', () => {
  it('dice cuántas citas hay y con quién empieza', () => {
    const headline = buildDayHeadline(summary({ now: at('08:00') }));
    expect(headline.kind).toBe('before');
    expect(headline.lead).toBe('Hoy tienes cinco citas.');
    expect(headline.rest).toBe('Empiezas a las 09:00 con José Miguel Ramos.');
    expect(headline.text).toBe(
      'Hoy tienes cinco citas. Empiezas a las 09:00 con José Miguel Ramos.',
    );
    expect(headline.action).toBeNull();
  });

  it('con una sola cita', () => {
    expect(headlineText({ appointments: [MOCKUP[0]], now: at('08:00') })).toBe(
      'Hoy tienes una cita. Es a las 09:00, con José Miguel Ramos.',
    );
  });

  it('sin nombre no lo inventa', () => {
    const nameless = [appt('n1', '09:00', NAMELESS), appt('n2', '09:30')];
    expect(headlineText({ appointments: nameless, now: at('08:00') })).toBe(
      'Hoy tienes dos citas. Empiezas a las 09:00.',
    );
    expect(headlineText({ appointments: [nameless[0]], now: at('08:00') })).toBe(
      'Hoy tienes una cita. Es a las 09:00.',
    );
  });

  it('desde 11 escribe la cantidad en cifras', () => {
    expect(headlineText({ appointments: run(12, '08:00'), now: at('07:00') })).toBe(
      'Hoy tienes 12 citas. Empiezas a las 08:00 con Ana Pérez.',
    );
    expect(headlineText({ appointments: run(10, '08:00'), now: at('07:00') })).toBe(
      'Hoy tienes diez citas. Empiezas a las 08:00 con Ana Pérez.',
    );
  });
});

describe('buildDayHeadline: en curso', () => {
  it('dice en cuál va y a qué hora termina', () => {
    const headline = buildDayHeadline(summary());
    expect(headline.kind).toBe('ongoing');
    expect(headline.lead).toBe('Vas en la tercera de cinco.');
    expect(headline.rest).toBe('Terminas a las 11:30.');
  });

  it('en la última', () => {
    expect(headlineText({ now: at('11:10') })).toBe(
      'Vas en la última de cinco. Terminas a las 11:30.',
    );
  });

  it('con una sola cita', () => {
    expect(headlineText({ appointments: [MOCKUP[0]], now: at('09:10') })).toBe(
      'Estás con tu única cita de hoy. Terminas a las 09:30.',
    );
  });

  it('desde la 11 usa cifras: "la cita 11 de 14"', () => {
    const many = run(14, '08:00');
    expect(headlineText({ appointments: many, now: at('13:10') })).toBe(
      'Vas en la cita 11 de 14. Terminas a las 15:00.',
    );
    expect(headlineText({ appointments: many, now: at('09:10') })).toBe(
      'Vas en la tercera de 14. Terminas a las 15:00.',
    );
    expect(headlineText({ appointments: many, now: at('12:40') })).toBe(
      'Vas en la décima de 14. Terminas a las 15:00.',
    );
  });

  it('cuenta también las "No asistió"', () => {
    const list = [appt('n', '09:00', { status: 'no_show' }), ...MOCKUP.slice(1)];
    expect(headlineText({ appointments: list })).toBe(
      'Vas en la tercera de cinco. Terminas a las 11:30.',
    );
  });

  it('con dos a la vez va en la que empezó última', () => {
    const list = [appt('x1', '09:00', { minutes: 90 }), appt('x2', '10:00'), appt('x3', '11:00')];
    expect(headlineText({ appointments: list })).toBe(
      'Vas en la segunda de tres. Terminas a las 11:30.',
    );
  });
});

describe('buildDayHeadline: entre dos citas', () => {
  it('dice cuántas lleva y quién sigue', () => {
    const list = [MOCKUP[0], { ...MOCKUP[1], durationMinutes: 20 }, ...MOCKUP.slice(2)];
    const headline = buildDayHeadline(summary({ appointments: list, now: at('09:55') }));
    expect(headline.kind).toBe('between');
    expect(headline.text).toBe('Llevas dos de cinco. Sigue Luis Fernando Villca a las 10:00.');
  });

  it('sin nombre: "Sigue tu cita de las 10:00."', () => {
    const list = [appt('x1', '09:00'), appt('x2', '10:00', NAMELESS)];
    expect(headlineText({ appointments: list, now: at('09:40') })).toBe(
      'Llevas una de dos. Sigue tu cita de las 10:00.',
    );
  });

  it('la pausa del mediodía es este mismo caso', () => {
    const list = [...MOCKUP, appt('t1', '15:00', person('p6', 'Rosa', 'Mamani'))];
    expect(headlineText({ schedule: SPLIT, appointments: list, now: at('13:00') })).toBe(
      'Llevas cinco de seis. Sigue Rosa Mamani a las 15:00.',
    );
  });
});

describe('buildDayHeadline: jornada terminada', () => {
  function withNoShows(ids: string[]): AppointmentAgendaItem[] {
    return MOCKUP.map((a) => (ids.includes(a.id) ? { ...a, status: 'no_show' } : a));
  }

  it('cuenta a los pacientes atendidos', () => {
    const headline = buildDayHeadline(summary({ now: at('12:00') }));
    expect(headline.kind).toBe('done');
    expect(headline.lead).toBe('Terminaste por hoy.');
    expect(headline.rest).toBe('Atendiste a cinco pacientes.');
  });

  it('uno no asistió', () => {
    expect(headlineText({ appointments: withNoShows(['a2']), now: at('12:00') })).toBe(
      'Terminaste por hoy. Atendiste a cuatro pacientes y uno no asistió.',
    );
  });

  it('varios no asistieron', () => {
    expect(headlineText({ appointments: withNoShows(['a2', 'a4']), now: at('12:00') })).toBe(
      'Terminaste por hoy. Atendiste a tres pacientes y dos no asistieron.',
    );
  });

  it('un solo paciente', () => {
    expect(headlineText({ appointments: [MOCKUP[0]], now: at('12:00') })).toBe(
      'Terminaste por hoy. Atendiste a un paciente.',
    );
    expect(headlineText({ appointments: withNoShows(['a2']).slice(0, 2), now: at('12:00') })).toBe(
      'Terminaste por hoy. Atendiste a un paciente y uno no asistió.',
    );
  });

  it('ninguno asistió', () => {
    expect(
      headlineText({ appointments: withNoShows(['a1', 'a2']).slice(0, 2), now: at('12:00') }),
    ).toBe('Terminaste por hoy. Ninguno de tus dos pacientes asistió.');
    expect(headlineText({ appointments: withNoShows(['a1']).slice(0, 1), now: at('12:00') })).toBe(
      'Terminaste por hoy. Tu paciente de hoy no asistió.',
    );
  });

  it('desde 11 pacientes, en cifras', () => {
    expect(headlineText({ appointments: run(12, '08:00'), now: at('15:00') })).toBe(
      'Terminaste por hoy. Atendiste a 12 pacientes.',
    );
  });

  it('una "No asistió" que todavía no terminó no deja el día abierto', () => {
    const list = [appt('x1', '09:00'), appt('x2', '10:00', { status: 'no_show' })];
    expect(headlineText({ appointments: list, now: at('10:05') })).toBe(
      'Terminaste por hoy. Atendiste a un paciente y uno no asistió.',
    );
  });
});

describe('buildDayHeadline: día sin citas', () => {
  it('con horario dice de qué hora a qué hora atiende', () => {
    const headline = buildDayHeadline(summary({ appointments: [] }));
    expect(headline.kind).toBe('free');
    expect(headline.text).toBe('Hoy no tienes citas. Atiendes de 08:30 a 12:30.');
  });

  it('con horario partido nombra los dos tramos', () => {
    expect(headlineText({ schedule: SPLIT, appointments: [] })).toBe(
      'Hoy no tienes citas. Atiendes de 08:30 a 12:30 y de 15:00 a 18:00.',
    );
  });

  it('no cuenta las citas de otros días ni las canceladas', () => {
    const list = [
      appt('c', '09:00', { status: 'cancelled' }),
      appt('m', '09:00', { date: THURSDAY }),
    ];
    expect(headlineText({ appointments: list })).toBe(
      'Hoy no tienes citas. Atiendes de 08:30 a 12:30.',
    );
  });

  it('pasado el horario', () => {
    const headline = buildDayHeadline(summary({ appointments: [], now: at('12:30') }));
    expect(headline.kind).toBe('free_over');
    expect(headline.lead).toBe('Hoy no tuviste citas.');
    expect(headline.rest).toBeNull();
    expect(headline.text).toBe('Hoy no tuviste citas.');
  });

  it('si no atiende hoy y vuelve mañana', () => {
    const headline = buildDayHeadline(
      summary({ schedule: onDays([1, 4], '08:30', '12:30'), appointments: [] }),
    );
    expect(headline.kind).toBe('day_off');
    expect(headline.text).toBe('Hoy no atiendes. Vuelves mañana a las 08:30.');
  });

  it('si no atiende hoy y vuelve otro día', () => {
    expect(headlineText({ schedule: onDays([1], '08:30', '12:30'), appointments: [] })).toBe(
      'Hoy no atiendes. Vuelves el lunes 28 a las 08:30.',
    );
  });

  it('vuelve antes si tiene una cita en un día sin horario', () => {
    const list = [appt('s', '10:00', { date: '2026-12-26' })];
    expect(headlineText({ schedule: onDays([1], '08:30', '12:30'), appointments: list })).toBe(
      'Hoy no atiendes. Vuelves el sábado 26 a las 10:00.',
    );
  });

  it('vuelve a la hora de la primera cita si es anterior a su horario', () => {
    const list = [appt('s', '07:30', { date: THURSDAY })];
    expect(headlineText({ schedule: onDays([4], '08:30', '12:30'), appointments: list })).toBe(
      'Hoy no atiendes. Vuelves mañana a las 07:30.',
    );
  });

  it('con un horario sin bloques válidos solo dice que no atiende', () => {
    const broken = [{ weekday: 4, start: '10:00', end: '09:00' }];
    const headline = buildDayHeadline(summary({ schedule: broken, appointments: [] }));
    expect(headline.text).toBe('Hoy no atiendes.');
    expect(headline.rest).toBeNull();
  });

  it('sin horario en ningún día invita a cargarlo', () => {
    const headline = buildDayHeadline(summary({ schedule: [], appointments: [] }));
    expect(headline.kind).toBe('no_schedule');
    expect(headline.text).toBe('Todavía no cargaste tu horario de atención.');
    expect(headline.action).toEqual({
      label: 'Cargar mi horario',
      link: { route: '/dashboard/perfil', queryParams: { editar: 'horario' } },
    });
  });

  describe('con horas bloqueadas hoy', () => {
    const vacation = [timeBlock('v1', iso('08:00', '2026-12-20'), iso('18:00', '2027-01-05'))];

    it('con el horario de hoy bloqueado no dice que atiende', () => {
      const headline = buildDayHeadline(
        summary({ schedule: SPLIT, appointments: [], timeBlocks: vacation, now: at('08:00') }),
      );
      expect(headline.kind).toBe('blocked');
      expect(headline.lead).toBe('Hoy no tienes citas.');
      expect(headline.rest).toBe('Tu horario de hoy está bloqueado.');
      expect(headline.action).toBeNull();
    });

    it('con una parte bloqueada dice solo lo que queda', () => {
      const timeBlocks = [
        timeBlock('b1', iso('10:00'), iso('11:00')),
        timeBlock('b2', iso('15:00'), iso('18:00')),
        timeBlock('otro', iso('08:00', THURSDAY), iso('12:00', THURSDAY)),
      ];
      const headline = buildDayHeadline(
        summary({ schedule: SPLIT, appointments: [], timeBlocks, now: at('08:00') }),
      );
      expect(headline.kind).toBe('free');
      expect(headline.text).toBe(
        'Hoy no tienes citas. Atiendes de 08:30 a 10:00 y de 11:00 a 12:30.',
      );
    });

    it('si lo que queda ya pasó, el día terminó', () => {
      const timeBlocks = [timeBlock('b1', iso('10:00'), iso('12:30'))];
      const headline = buildDayHeadline(
        summary({ appointments: [], timeBlocks, now: at('11:00') }),
      );
      expect(headline.kind).toBe('free_over');
      expect(headline.text).toBe('Hoy no tuviste citas.');
      expect(headlineText({ appointments: [], timeBlocks: vacation, now: at('12:30') })).toBe(
        'Hoy no tuviste citas.',
      );
    });

    it('si no cargaron (null) o no hay, dice el horario entero', () => {
      const whole = 'Hoy no tienes citas. Atiendes de 08:30 a 12:30.';
      expect(headlineText({ appointments: [], timeBlocks: null })).toBe(whole);
      expect(headlineText({ appointments: [], timeBlocks: [] })).toBe(whole);
    });

    it('con citas hoy el titular sale de las citas', () => {
      expect(headlineText({ timeBlocks: vacation })).toBe(
        'Vas en la tercera de cinco. Terminas a las 11:30.',
      );
    });
  });

  it('si el horario no cargó no afirma que no atiende', () => {
    const headline = buildDayHeadline(summary({ schedule: null, appointments: [] }));
    expect(headline.kind).toBe('no_appointments');
    expect(headline.text).toBe('Hoy no tienes citas.');
  });

  it('si no atiende pero tiene citas, el titular sale de las citas', () => {
    expect(headlineText({ schedule: onDays([1], '08:30', '12:30') })).toBe(
      'Vas en la tercera de cinco. Terminas a las 11:30.',
    );
  });
});

describe('buildNextDayLine', () => {
  const tomorrow = [
    appt('m1', '08:30', { date: THURSDAY, ...person('p4', 'Carlos Alberto', 'Mendoza') }),
    ...run(6, '09:30', THURSDAY, 'm'),
  ];

  it('no aparece mientras quede alguien por atender', () => {
    expect(buildNextDayLine(summary({ appointments: [...MOCKUP, ...tomorrow] }))).toBeNull();
    expect(
      buildNextDayLine(summary({ appointments: [...MOCKUP, ...tomorrow], now: at('08:00') })),
    ).toBeNull();
    expect(
      buildNextDayLine(summary({ appointments: [...MOCKUP, ...tomorrow], now: at('11:10') })),
    ).toBeNull();
  });

  it('mañana con citas', () => {
    const line = buildNextDayLine(
      summary({ appointments: [...MOCKUP, ...tomorrow], now: at('11:30') }),
    );
    expect(line).toEqual({
      kind: 'appointments',
      date: THURSDAY,
      text: 'Mañana, jueves 24: 7 citas, de 08:30 a 12:30. Empiezas con Carlos Alberto Mendoza.',
      linkLabel: 'Ver la agenda de mañana',
      link: { route: '/dashboard/agenda', queryParams: { dia: THURSDAY } },
    });
  });

  it('mañana con una sola cita', () => {
    const line = buildNextDayLine(summary({ appointments: [tomorrow[0]] }));
    expect(line?.text).toBe('Mañana, jueves 24: 1 cita, a las 08:30, con Carlos Alberto Mendoza.');
  });

  it('sin nombre no lo inventa', () => {
    const nameless = [
      appt('m1', '08:30', { date: THURSDAY, ...NAMELESS }),
      appt('m2', '09:00', { date: THURSDAY }),
    ];
    expect(buildNextDayLine(summary({ appointments: nameless }))?.text).toBe(
      'Mañana, jueves 24: 2 citas, de 08:30 a 09:30.',
    );
    expect(buildNextDayLine(summary({ appointments: [nameless[0]] }))?.text).toBe(
      'Mañana, jueves 24: 1 cita, a las 08:30.',
    );
  });

  it('otro día: lo nombra y el enlace también', () => {
    const monday = [
      appt('l1', '08:30', { date: MONDAY, ...person('p4', 'Carlos Alberto', 'Mendoza') }),
      ...run(3, '09:30', MONDAY, 'l'),
    ];
    const line = buildNextDayLine(
      summary({ schedule: onDays([1, 3], '08:30', '12:30'), appointments: monday }),
    );
    expect(line?.text).toBe(
      'El lunes 28: 4 citas, de 08:30 a 11:00. Empiezas con Carlos Alberto Mendoza.',
    );
    expect(line?.linkLabel).toBe('Ver la agenda del lunes');
    expect(line?.link).toEqual({ route: '/dashboard/agenda', queryParams: { dia: MONDAY } });
  });

  it('toma el primer día con citas aunque ese día no atienda', () => {
    const saturday = [
      appt('s1', '10:00', { date: '2026-12-26', ...person('p8', 'Rosa', 'Mamani') }),
    ];
    const line = buildNextDayLine(
      summary({ schedule: onDays([1, 3], '08:30', '12:30'), appointments: saturday }),
    );
    expect(line?.text).toBe('El sábado 26: 1 cita, a las 10:00, con Rosa Mamani.');
    expect(line?.linkLabel).toBe('Ver la agenda del sábado');
  });

  it('mañana atiende y todavía no tiene citas', () => {
    const line = buildNextDayLine(summary({ appointments: [] }));
    expect(line).toEqual({
      kind: 'open',
      date: THURSDAY,
      text: 'Mañana, jueves 24, atiendes de 08:30 a 12:30. Todavía no tienes citas.',
      linkLabel: 'Agendar una cita',
      link: { route: '/dashboard/agenda', queryParams: { dia: THURSDAY } },
    });
  });

  it('otro día en que atiende y todavía no tiene citas', () => {
    const schedule = [
      { weekday: 1, start: '08:30', end: '12:30' },
      { weekday: 1, start: '15:00', end: '18:00' },
    ];
    expect(buildNextDayLine(summary({ schedule, appointments: [] }))?.text).toBe(
      'El lunes 28 atiendes de 08:30 a 12:30 y de 15:00 a 18:00. Todavía no tienes citas.',
    );
  });

  it('nada en la semana', () => {
    expect(buildNextDayLine(summary({ schedule: [], appointments: [], now: at('12:00') }))).toEqual(
      {
        kind: 'nothing',
        date: null,
        text: 'No tienes citas en los próximos 7 días.',
        linkLabel: 'Abrir la agenda',
        link: { route: '/dashboard/agenda', queryParams: null },
      },
    );
  });

  it('si el horario no cargó solo cuenta los días con citas', () => {
    expect(buildNextDayLine(summary({ schedule: null, appointments: [] }))?.kind).toBe('nothing');
    const monday = [appt('l1', '09:00', { date: MONDAY })];
    expect(buildNextDayLine(summary({ schedule: null, appointments: monday }))?.date).toBe(MONDAY);
  });

  it('no mira más allá de la semana cargada', () => {
    const line = buildNextDayLine(
      summary({ schedule: onDays([3], '08:30', '12:30'), appointments: [] }),
    );
    expect(line?.kind).toBe('nothing');
  });
});

describe('buildResolveList', () => {
  it('pone primero a los sin diagnóstico y después a los que deben, atendidos antes', () => {
    const rows = buildResolveList(patients());
    expect(rows.map((row) => row.fullText)).toEqual([
      'Wilson Choque se fue sin diagnóstico.',
      'José Miguel Ramos debe Bs. 1,170.00.',
      'Carlos Alberto Mendoza viene a las 10:30 y debe Bs. 1,170.00.',
      'Valeria Soria viene a las 11:00 y debe Bs. 7,000.00.',
    ]);
    expect(rows.map((row) => row.kind)).toEqual(['no_diagnosis', 'owes', 'owes', 'owes']);
  });

  it('la fila de diagnóstico lleva a registrarlo', () => {
    const [row] = buildResolveList(patients());
    expect(row).toEqual({
      key: 'diagnostico-p2',
      kind: 'no_diagnosis',
      patientId: 'p2',
      name: 'Wilson Choque',
      text: 'se fue sin diagnóstico.',
      fullText: 'Wilson Choque se fue sin diagnóstico.',
      actionLabel: 'Registrar',
      actionAriaLabel: 'Registrar diagnóstico de Wilson Choque',
      link: { route: '/dashboard/pacientes/p2/diagnostico', queryParams: { modo: 'registrar' } },
    });
  });

  it('la fila de saldo lleva a Finanzas con el paciente abierto', () => {
    const row = buildResolveList(patients())[1];
    expect(row).toEqual({
      key: 'saldo-p1',
      kind: 'owes',
      patientId: 'p1',
      name: 'José Miguel Ramos',
      text: 'debe Bs. 1,170.00.',
      fullText: 'José Miguel Ramos debe Bs. 1,170.00.',
      actionLabel: 'Cobrar',
      actionAriaLabel: 'Cobrar a José Miguel Ramos',
      link: { route: '/dashboard/finanzas', queryParams: { paciente: 'p1' } },
    });
  });

  it('el que está en el sillón y debe no dice "viene a las"', () => {
    const rows = buildResolveList(patients({ balances: [{ patientId: 'p3', balance: 300 }] }));
    expect(rows.map((row) => row.fullText)).toEqual([
      'Wilson Choque se fue sin diagnóstico.',
      'Luis Fernando Villca debe Bs. 300.00.',
    ]);
  });

  it('el sin diagnóstico sale recién cuando su cita terminó', () => {
    const rows = buildResolveList(patients({ now: at('09:40'), balances: [] }));
    expect(rows).toEqual([]);
  });

  it('un paciente con los dos pendientes sale en dos filas', () => {
    const rows = buildResolveList(patients({ balances: [{ patientId: 'p2', balance: 250 }] }));
    expect(rows.map((row) => row.fullText)).toEqual([
      'Wilson Choque se fue sin diagnóstico.',
      'Wilson Choque debe Bs. 250.00.',
    ]);
  });

  it('dos citas del mismo paciente salen en una fila', () => {
    const twice = [...MOCKUP, appt('a6', '11:30', person('p1', 'José Miguel', 'Ramos'))];
    const rows = buildResolveList(patients({ appointments: twice, briefs: [] }));
    expect(rows.filter((row) => row.patientId === 'p1')).toHaveLength(1);
    expect(rows[0].fullText).toBe('José Miguel Ramos debe Bs. 1,170.00.');
  });

  it('no entran las "No asistió" ni los invitados sin ficha', () => {
    const list = [
      { ...MOCKUP[0], status: 'no_show' },
      { ...MOCKUP[1], status: 'no_show' },
      appt('g', '09:00', { ...NAMELESS, guestFirstName: 'Rosa' }),
    ];
    expect(buildResolveList(patients({ appointments: list }))).toEqual([]);
  });

  it('sin saldos cargados quedan solo los sin diagnóstico; sin fichas, solo los que deben', () => {
    expect(buildResolveList(patients({ balances: null })).map((row) => row.kind)).toEqual([
      'no_diagnosis',
    ]);
    expect(buildResolveList(patients({ briefs: null })).map((row) => row.kind)).toEqual([
      'owes',
      'owes',
      'owes',
    ]);
  });

  it('vacía: no hay filas y existe el texto para decirlo', () => {
    expect(buildResolveList(patients({ balances: [], briefs: [] }))).toEqual([]);
    expect(RESOLVE_EMPTY_TEXT).toBe('Nada pendiente con los pacientes de hoy.');
  });

  describe('máximo de 5 filas', () => {
    const day = run(8, '08:00');
    const owing = (ids: number[], balance = 780) =>
      ids.map((n) => ({ patientId: `p-r0${n}`, balance }));
    const undiagnosed = (ids: number[]) =>
      ids.map((n) => ({ patientId: `p-r0${n}`, dentalExamsCount: 0 }));

    it('con cinco pendientes entran sin resumen', () => {
      const rows = buildResolveList(
        patients({
          appointments: day,
          now: at('08:40'),
          balances: owing([2, 3, 4, 5]),
          briefs: undiagnosed([1]),
        }),
      );
      expect(rows.map((row) => row.kind)).toEqual(['no_diagnosis', 'owes', 'owes', 'owes', 'owes']);
    });

    it('si sobran deudores, la quinta fila los resume', () => {
      const rows = buildResolveList(
        patients({
          appointments: day,
          now: at('08:40'),
          balances: owing([2, 3, 4, 5, 6, 7]),
          briefs: undiagnosed([1]),
        }),
      );
      expect(rows).toHaveLength(5);
      expect(rows.map((row) => row.kind)).toEqual([
        'no_diagnosis',
        'owes',
        'owes',
        'owes',
        'owes_more',
      ]);
      expect(rows[4]).toEqual({
        key: 'saldo-resto',
        kind: 'owes_more',
        patientId: null,
        name: null,
        text: 'Y 3 pacientes más de hoy deben Bs. 2,340.00',
        fullText: 'Y 3 pacientes más de hoy deben Bs. 2,340.00',
        actionLabel: 'Ver',
        actionAriaLabel: 'Ver en Finanzas a los pacientes de hoy que deben',
        link: { route: '/dashboard/finanzas', queryParams: null },
      });
    });

    it('los sin diagnóstico nunca se cortan', () => {
      const rows = buildResolveList(
        patients({
          appointments: day,
          now: at('12:30'),
          balances: owing([7, 8]),
          briefs: undiagnosed([1, 2, 3, 4, 5, 6]),
        }),
      );
      expect(rows.map((row) => row.kind)).toEqual([
        'no_diagnosis',
        'no_diagnosis',
        'no_diagnosis',
        'no_diagnosis',
        'no_diagnosis',
        'no_diagnosis',
        'owes_more',
      ]);
      expect(rows.at(-1)?.text).toBe('2 pacientes de hoy deben Bs. 1,560.00');
    });

    it('con la lista llena, un único deudor conserva su fila', () => {
      const rows = buildResolveList(
        patients({
          appointments: day,
          now: at('12:30'),
          balances: owing([7]),
          briefs: undiagnosed([1, 2, 3, 4, 5]),
        }),
      );
      expect(rows).toHaveLength(6);
      expect(rows.at(-1)?.fullText).toBe('Ana Pérez debe Bs. 780.00.');
    });
  });
});

describe('buildReceivable', () => {
  it('suma lo que se debe en la clínica y cuenta a los que deben', () => {
    expect(buildReceivable(BALANCES)).toEqual({
      total: 9340,
      debtors: 3,
      label: 'Por cobrar · 3 pacientes',
      amount: 'Bs. 9,340.00',
      link: { route: '/dashboard/finanzas', queryParams: null },
    });
  });

  it('con un solo deudor va en singular', () => {
    expect(buildReceivable([{ patientId: 'p1', balance: 50 }])?.label).toBe(
      'Por cobrar · 1 paciente',
    );
  });

  it('sin deudores', () => {
    expect(buildReceivable([])).toMatchObject({ total: 0, debtors: 0, amount: 'Bs. 0.00' });
  });

  it('si los saldos no cargaron no hay cifra', () => {
    expect(buildReceivable(null)).toBeNull();
    expect(buildReceivable(undefined)).toBeNull();
  });
});

describe('buildWeek', () => {
  const week = [
    ...MOCKUP,
    ...run(7, '08:30', THURSDAY, 'j'),
    ...run(1, '09:00', '2026-12-25', 'v'),
    ...run(4, '09:00', MONDAY, 'l'),
    ...run(6, '09:00', '2026-12-29', 'm'),
    ...run(3, '09:00', '2026-12-30', 'fuera'),
  ];
  const schedule = onDays([1, 2, 3, 4, 5, 6], '08:30', '12:30');

  it('da los 7 días desde hoy con su cifra y su rótulo', () => {
    const result = buildWeek(summary({ schedule, appointments: week }));
    expect(result.days.map((day) => day.label)).toEqual([
      'Hoy',
      'Jue 24',
      'Vie 25',
      'Sáb 26',
      'Dom 27',
      'Lun 28',
      'Mar 29',
    ]);
    expect(result.days.map((day) => day.count)).toEqual([5, 7, 1, 0, 0, 4, 6]);
    expect(result.days.map((day) => day.countLabel)).toEqual(['5', '7', '1', '0', '—', '4', '6']);
    expect(result.days.map((day) => day.isToday)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(result.total).toBe(23);
    expect(result.empty).toBe(false);
    expect(WEEK_ARIA_LABEL).toBe('Citas de tus próximos 7 días');
  });

  it('nombra cada día para el lector de pantalla', () => {
    const result = buildWeek(summary({ schedule, appointments: week }));
    expect(result.days.map((day) => day.ariaLabel)).toEqual([
      'Hoy, miércoles 23: 5 citas',
      'Jueves 24: 7 citas',
      'Viernes 25: 1 cita',
      'Sábado 26: sin citas',
      'Domingo 27: no atiendes',
      'Lunes 28: 4 citas',
      'Martes 29: 6 citas',
    ]);
  });

  it('cada día lleva a su agenda', () => {
    const result = buildWeek(summary({ schedule, appointments: week }));
    expect(result.days[1].link).toEqual({
      route: '/dashboard/agenda',
      queryParams: { dia: THURSDAY },
    });
    expect(result.days.map((day) => day.date)).toEqual([
      DATE,
      THURSDAY,
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      MONDAY,
      '2026-12-29',
    ]);
  });

  it('la barra más alta es el día con más citas', () => {
    const result = buildWeek(summary({ schedule, appointments: week }));
    expect(result.days[1].ratio).toBe(1);
    expect(result.days[0].ratio).toBeCloseTo(5 / 7);
    expect(result.days[3].ratio).toBe(0);
  });

  it('la escala nunca baja de 4', () => {
    const result = buildWeek(summary({ schedule, appointments: [MOCKUP[0]] }));
    expect(result.days[0].ratio).toBe(0.25);
  });

  it('un día en cero con horario es un "0"; uno que no atiende, una raya', () => {
    const result = buildWeek(summary({ schedule, appointments: week }));
    const saturday = result.days[3];
    const sunday = result.days[4];
    expect(saturday).toMatchObject({ count: 0, countLabel: '0', attends: true, dayOff: false });
    expect(sunday).toMatchObject({ count: 0, countLabel: '—', attends: false, dayOff: true });
  });

  it('si no atiende pero tiene citas, la barra y la cifra son normales', () => {
    const sunday = [appt('d1', '10:00', { date: '2026-12-27' })];
    const day = buildWeek(summary({ schedule, appointments: sunday })).days[4];
    expect(day).toMatchObject({ count: 1, countLabel: '1', attends: false, dayOff: false });
    expect(day.ariaLabel).toBe('Domingo 27: 1 cita');
  });

  it('hoy sin atender y sin citas', () => {
    const today = buildWeek(summary({ schedule: onDays([1], '08:30', '12:30'), appointments: [] }))
      .days[0];
    expect(today.ariaLabel).toBe('Hoy, miércoles 23: no atiendes');
    expect(today.label).toBe('Hoy');
  });

  it('la cifra de hoy es la misma de la franja y del titular: cuenta atendidas y "No asistió"', () => {
    const today = [
      appt('x1', '08:30', { status: 'attended' }),
      appt('x2', '09:00', { status: 'no_show' }),
      appt('x3', '10:00'),
      appt('x4', '11:00'),
      appt('x5', '11:30', { status: 'cancelled' }),
      appt('x6', '12:00', { status: 'held' }),
    ];
    const input = summary({ appointments: today });
    const band = buildDayBand({ ...input, timeBlocks: [], maxPerRow: 8 });
    expect(buildWeek(input).days[0].count).toBe(4);
    expect(band.count).toBe(4);
    expect(buildDayHeadline(input).lead).toBe('Vas en la tercera de cuatro.');
  });

  it('sin ninguna cita en la semana queda vacía', () => {
    const result = buildWeek(summary({ schedule, appointments: [] }));
    expect(result.empty).toBe(true);
    expect(result.total).toBe(0);
    expect(result.days.every((day) => day.ratio === 0)).toBe(true);
  });

  it('si el horario no cargó o no existe, no afirma que no atiende', () => {
    const unknown = buildWeek(summary({ schedule: null, appointments: [] })).days[4];
    expect(unknown).toMatchObject({ countLabel: '0', attends: null, dayOff: false });
    expect(unknown.ariaLabel).toBe('Domingo 27: sin citas');
    expect(buildWeek(summary({ schedule: [], appointments: [] })).days[4].attends).toBeNull();
  });
});

describe('defaultSelectedId', () => {
  it('elige la cita en curso', () => {
    expect(defaultSelectedId(patients())).toBe('a3');
  });

  it('con dos en curso, la que empezó última', () => {
    const list = [appt('x1', '09:00', { minutes: 90 }), appt('x2', '10:00'), appt('x3', '11:00')];
    expect(defaultSelectedId(patients({ appointments: list }))).toBe('x2');
  });

  it('si no hay nadie en el sillón, la que sigue', () => {
    expect(defaultSelectedId(patients({ now: at('08:00') }))).toBe('a1');
    const list = [MOCKUP[0], MOCKUP[1], MOCKUP[3]];
    expect(defaultSelectedId(patients({ appointments: list, now: at('10:10') }))).toBe('a4');
  });

  it('con la jornada terminada, la primera sin diagnóstico', () => {
    expect(defaultSelectedId(patients({ now: at('12:00') }))).toBe('a2');
  });

  it('después, la primera con saldo', () => {
    expect(defaultSelectedId(patients({ now: at('12:00'), briefs: null }))).toBe('a1');
    const list = [{ ...MOCKUP[0], status: 'no_show' }, ...MOCKUP.slice(1)];
    expect(defaultSelectedId(patients({ appointments: list, now: at('12:00'), briefs: [] }))).toBe(
      'a4',
    );
  });

  it('y si no hay nada pendiente, la última', () => {
    expect(defaultSelectedId(patients({ now: at('12:00'), balances: null, briefs: null }))).toBe(
      'a5',
    );
  });

  it('sin citas no elige nada', () => {
    expect(defaultSelectedId(patients({ appointments: [] }))).toBeNull();
  });
});
