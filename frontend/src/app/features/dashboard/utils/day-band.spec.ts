import type {
  AppointmentAgendaItem,
  DoctorScheduleBlock,
  TimeBlock,
} from '../../appointments/models/appointment.model';
import {
  addClinicDays,
  agendaDayLink,
  appointmentCountText,
  appointmentFirstName,
  appointmentInitials,
  bandMaxPerRow,
  buildDayBand,
  clinicTime,
  dayAppointments,
  durationText,
  firstBookableSlot,
  openRangesOf,
  panelMoney,
  patientFacts,
  scheduleRangesOf,
  scheduleRangesText,
  toBandAppointment,
  toMs,
} from './day-band';
import type {
  DayBand,
  DayBandAppointment,
  DayBandFreeCell,
  DayBandInput,
  DayBandOffRow,
  DayBandScheduleRow,
} from './day-band';

/** Miércoles 23 de diciembre de 2026, el día de la maqueta. */
const DATE = '2026-12-23';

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

function person(
  patientId: string,
  first: string,
  last: string,
  treatmentName: string | null = null,
): ApptOptions {
  return { patientId, patientFirstName: first, patientLastNamePaternal: last, treatmentName };
}

/** Las cinco citas de la maqueta C. */
const MOCKUP: AppointmentAgendaItem[] = [
  appt(
    'a1',
    '09:00',
    person('p1', 'José Miguel', 'Ramos', 'Destartraje, limpieza, profilaxis y flúor'),
  ),
  appt('a2', '09:30', person('p2', 'Wilson', 'Choque')),
  appt('a3', '10:00', person('p3', 'Luis Fernando', 'Villca', 'Limpieza, profilaxis y flúor')),
  appt(
    'a4',
    '10:30',
    person('p4', 'Carlos Alberto', 'Mendoza', 'Tratamiento de conducto multirradicular'),
  ),
  appt('a5', '11:00', person('p5', 'Valeria', 'Soria', 'Limpieza, profilaxis y flúor')),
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

function weekdays(start: string, end: string): DoctorScheduleBlock[] {
  return [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start, end }));
}

const MORNING = weekdays('08:30', '12:30');
const SPLIT = [...MORNING, { weekday: 3, start: '15:00', end: '18:00' }];
const AFTERNOON = weekdays('14:00', '20:00');

function band(over: Partial<DayBandInput> = {}): DayBand {
  return buildDayBand({
    date: DATE,
    schedule: MORNING,
    appointments: MOCKUP,
    timeBlocks: [],
    now: at('10:10'),
    maxPerRow: 8,
    balances: BALANCES,
    briefs: BRIEFS,
    ...over,
  });
}

/** Horas apartadas con inicio y fin ISO (pueden ser de otros días). */
function timeBlock(
  id: string,
  startsAt: string,
  endsAt: string,
  reason: string | null = null,
): TimeBlock {
  return { id, doctorId: 'doc-1', startsAt, endsAt, reason };
}

function scheduleRows(result: DayBand): DayBandScheduleRow[] {
  return result.rows.filter((row): row is DayBandScheduleRow => row.kind === 'schedule');
}

function offRows(result: DayBand): DayBandOffRow[] {
  return result.rows.filter((row): row is DayBandOffRow => row.kind === 'off');
}

/** "columna+ancho:contenido" de cada celda, para leer la fila de un vistazo. */
function draw(row: DayBandScheduleRow): string[] {
  return row.cells.map((cell) => {
    const what =
      cell.kind === 'appointments' ? cell.appointments.map((a) => a.id).join('/') : cell.label;
    return `${cell.colStart}+${cell.colSpan}:${what}`;
  });
}

function blocks(result: DayBand): DayBandAppointment[] {
  return result.rows.flatMap((row) =>
    row.kind === 'off'
      ? [...row.appointments]
      : row.cells.flatMap((cell) => (cell.kind === 'appointments' ? [...cell.appointments] : [])),
  );
}

function block(result: DayBand, id: string): DayBandAppointment {
  const found = blocks(result).find((a) => a.id === id);
  if (!found) {
    throw new Error(`No se dibujó la cita ${id}`);
  }
  return found;
}

describe('utilidades de fecha y texto', () => {
  it('escribe la duración como el panel', () => {
    expect(durationText(15)).toBe('15 min');
    expect(durationText(60)).toBe('1 h');
    expect(durationText(90)).toBe('1 h 30 min');
  });

  it('escribe el dinero como el panel del doctor', () => {
    expect(panelMoney(7000)).toBe('Bs. 7,000.00');
    expect(panelMoney(1170.5)).toBe('Bs. 1,170.50');
  });

  it('suma días de calendario cruzando el mes y el año', () => {
    expect(addClinicDays('2026-12-23', 1)).toBe('2026-12-24');
    expect(addClinicDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addClinicDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('escribe las horas en 24 horas, también la medianoche', () => {
    expect(clinicTime(510)).toBe('08:30');
    expect(clinicTime(1440)).toBe('00:00');
  });

  it('cuenta las citas en texto', () => {
    expect(appointmentCountText(0)).toBe('sin citas');
    expect(appointmentCountText(1)).toBe('1 cita');
    expect(appointmentCountText(5)).toBe('5 citas');
  });

  it('une los tramos de atención en una frase', () => {
    expect(scheduleRangesText([{ start: 510, end: 750 }])).toBe('de 08:30 a 12:30');
    expect(
      scheduleRangesText([
        { start: 480, end: 600 },
        { start: 660, end: 720 },
        { start: 900, end: 1080 },
      ]),
    ).toBe('de 08:00 a 10:00, de 11:00 a 12:00 y de 15:00 a 18:00');
    expect(scheduleRangesText([])).toBe('');
  });

  it('acepta la hora como número o como Date', () => {
    expect(toMs(new Date(1000))).toBe(1000);
    expect(toMs(1000)).toBe(1000);
  });

  it('arma el enlace a la agenda de un día', () => {
    expect(agendaDayLink(DATE)).toEqual({ route: '/dashboard/agenda', queryParams: { dia: DATE } });
  });
});

describe('bandMaxPerRow', () => {
  it('a 390 px caben 8 medias horas; entre 360 y 389, 7; más angosto, 6', () => {
    expect(bandMaxPerRow(390 - 16)).toBe(8);
    expect(bandMaxPerRow(375 - 16)).toBe(7);
    expect(bandMaxPerRow(360 - 16)).toBe(7);
    expect(bandMaxPerRow(320 - 16)).toBe(6);
    expect(bandMaxPerRow(200)).toBe(6);
  });

  it('en escritorio el tope es 10', () => {
    expect(bandMaxPerRow(1056)).toBe(10);
    expect(bandMaxPerRow(458)).toBe(10);
    expect(bandMaxPerRow(457)).toBe(9);
  });

  it('sin medida usa 10', () => {
    expect(bandMaxPerRow(null)).toBe(10);
    expect(bandMaxPerRow(undefined)).toBe(10);
    expect(bandMaxPerRow(0)).toBe(10);
    expect(bandMaxPerRow(Number.NaN)).toBe(10);
    expect(bandMaxPerRow(Number.POSITIVE_INFINITY)).toBe(10);
  });
});

describe('scheduleRangesOf', () => {
  it('toma solo los bloques del día de la semana, en orden', () => {
    const schedule = [
      { weekday: 3, start: '15:00', end: '18:00' },
      { weekday: 3, start: '08:30', end: '12:30' },
      { weekday: 4, start: '09:00', end: '13:00' },
    ];
    expect(scheduleRangesOf(schedule, DATE)).toEqual([
      { start: 510, end: 750 },
      { start: 900, end: 1080 },
    ]);
  });

  it('une los bloques que se tocan y descarta los que no tienen sentido', () => {
    const schedule = [
      { weekday: 3, start: '08:00', end: '12:00' },
      { weekday: 3, start: '12:00', end: '18:00' },
      { weekday: 3, start: '20:00', end: '19:00' },
    ];
    expect(scheduleRangesOf(schedule, DATE)).toEqual([{ start: 480, end: 1080 }]);
  });
});

describe('openRangesOf', () => {
  const ranges = scheduleRangesOf(SPLIT, DATE);

  it('quita a los tramos del día las horas bloqueadas de ese día', () => {
    const timeBlocks = [
      timeBlock('b2', iso('15:00'), iso('18:00'), 'Curso'),
      timeBlock('b1', iso('10:00'), iso('11:00')),
      timeBlock('otro', iso('09:00', '2026-12-24'), iso('12:00', '2026-12-24')),
    ];
    expect(scheduleRangesText(openRangesOf(ranges, timeBlocks, DATE))).toBe(
      'de 08:30 a 10:00 y de 11:00 a 12:30',
    );
  });

  it('sin bloqueos quedan los tramos tal cual; con el día bloqueado, nada', () => {
    expect(openRangesOf(ranges, [], DATE)).toEqual(ranges);
    const vacation = [timeBlock('v1', iso('00:00'), iso('23:59'))];
    expect(openRangesOf(ranges, vacation, DATE)).toEqual([]);
  });
});

describe('dayAppointments', () => {
  it('deja solo las citas del día en Bolivia y los estados que se muestran, por hora', () => {
    const list = [
      appt('tarde', '23:30'),
      appt('cancelada', '09:00', { status: 'cancelled' }),
      appt('retenida', '09:30', { status: 'held' }),
      appt('manana', '00:00', { date: '2026-12-24' }),
      appt('ayer', '23:30', { date: '2026-12-22' }),
      appt('atendida', '08:00', { status: 'attended' }),
      appt('falto', '08:30', { status: 'no_show' }),
    ];
    const day = dayAppointments(list, DATE, at('10:00'));
    expect(day.map((a) => a.id)).toEqual(['atendida', 'falto', 'tarde']);
    expect(day[2].startMin).toBe(23 * 60 + 30);
    expect(day[2].endMin).toBe(24 * 60);
  });

  it('da el estado por reloj de cada cita', () => {
    const states = dayAppointments(MOCKUP, DATE, at('10:10')).map((a) => a.state);
    expect(states).toEqual(['attended', 'attended', 'now', 'next', 'later']);
  });

  it('la cita que termina justo ahora ya está atendida y la que empieza ahora está en curso', () => {
    const states = dayAppointments(MOCKUP, DATE, at('10:00')).map((a) => a.state);
    expect(states).toEqual(['attended', 'attended', 'now', 'next', 'later']);
  });

  it('una "No asistió" nunca es la que sigue ni la atendida', () => {
    const list = [
      appt('n1', '09:00', { status: 'no_show' }),
      appt('n2', '11:00', { status: 'no_show' }),
      appt('c1', '11:30'),
      appt('c2', '12:00'),
    ];
    const states = dayAppointments(list, DATE, at('10:00')).map((a) => a.state);
    expect(states).toEqual(['no_show', 'no_show', 'next', 'later']);
  });

  it('con dos citas a la misma hora solo una es la que sigue', () => {
    const list = [appt('b', '11:00'), appt('a', '11:00')];
    const day = dayAppointments(list, DATE, new Date(at('10:00')));
    expect(day.map((a) => `${a.id}:${a.state}`)).toEqual(['a:next', 'b:later']);
  });
});

describe('nombre, iniciales y marca de cada cita', () => {
  const facts = patientFacts({ balances: BALANCES, briefs: BRIEFS });

  function view(item: AppointmentAgendaItem, now: string, offSchedule = false): DayBandAppointment {
    const [a] = dayAppointments([item], DATE, at(now));
    return toBandAppointment(a, facts, offSchedule);
  }

  it('saca las iniciales del nombre y del apellido paterno', () => {
    expect(appointmentInitials(MOCKUP[2])).toBe('LV');
    expect(appointmentFirstName(MOCKUP[2])).toBe('Luis');
    expect(
      appointmentInitials(
        appt('x', '09:00', { patientFirstName: 'ñusta', patientLastNamePaternal: null }),
      ),
    ).toBe('Ñ');
  });

  it('en un invitado usa los datos de la reserva', () => {
    const guest = appt('g', '11:00', {
      patientId: null,
      patientFirstName: null,
      patientLastNamePaternal: null,
      guestFirstName: 'María José',
      guestLastNamePaternal: 'Ávila',
    });
    const result = view(guest, '10:00');
    expect(result.name).toBe('María José Ávila');
    expect(result.firstName).toBe('María');
    expect(result.initials).toBe('MÁ');
  });

  it('sin datos deja las iniciales y el primer nombre vacíos', () => {
    const empty = appt('e', '11:00', {
      patientId: null,
      patientFirstName: null,
      patientLastNamePaternal: null,
    });
    const result = view(empty, '09:00');
    expect(result.name).toBe('Paciente sin datos');
    expect(result.firstName).toBe('');
    expect(result.initials).toBe('');
  });

  it('escribe la hora real y la duración solo si no es de 30 minutos', () => {
    expect(view(appt('x', '10:00'), '08:00').timeLabel).toBe('10:00');
    expect(view(appt('x', '10:00', { minutes: 60 }), '08:00').timeLabel).toBe('10:00 · 1 h');
    expect(view(appt('x', '10:00', { minutes: 90 }), '08:00').durationLabel).toBe('1 h 30 min');
    const short = view(appt('x', '09:10', { minutes: 15 }), '08:00');
    expect(short.timeLabel).toBe('09:10 · 15 min');
    expect(short.endTime).toBe('09:25');
  });

  it('arma el aria-label completo de la cita en curso', () => {
    const result = view(MOCKUP[2], '10:10');
    expect(result.mark).toEqual({ kind: 'now', label: 'Ahora', short: 'Ahora', spoken: 'Ahora' });
    expect(result.stateLabel).toBe('Ahora');
    expect(result.announcement).toBe('Elegiste a Luis Fernando Villca, de 10:00 a 10:30. Ahora.');
    expect(result.ariaLabel).toBe(
      '10:00 a 10:30, Luis Fernando Villca, limpieza, profilaxis y flúor. Ahora.',
    );
  });

  it('la que sigue lleva "Sigue" aunque deba', () => {
    const result = view(MOCKUP[4], '10:40');
    expect(result.mark?.label).toBe('Sigue');
    expect(result.ariaLabel).toBe(
      '11:00 a 11:30, Valeria Soria, limpieza, profilaxis y flúor. Sigue.',
    );
  });

  it('la atendida sin diagnóstico lo dice; con diagnóstico, "Atendida"', () => {
    const noDiagnosis = view(MOCKUP[1], '10:10');
    expect(noDiagnosis.mark?.kind).toBe('no_diagnosis');
    expect(noDiagnosis.mark?.label).toBe('Sin diagnóstico');
    expect(noDiagnosis.announcement).toBe(
      'Elegiste a Wilson Choque, de 09:30 a 10:00. Atendida, sin diagnóstico.',
    );
    expect(noDiagnosis.ariaLabel).toBe(
      '09:30 a 10:00, Wilson Choque, consulta odontológica. Atendida, sin diagnóstico.',
    );
    const attended = view(MOCKUP[0], '10:10');
    expect(attended.mark?.label).toBe('Atendida');
    expect(attended.ariaLabel.endsWith('flúor. Atendida.')).toBe(true);
  });

  it('la atendida que debe sigue diciendo "Atendida": la deuda va a la lista', () => {
    expect(view(MOCKUP[0], '12:00').mark?.kind).toBe('attended');
  });

  it('la que todavía no llega dice cuánto debe, o nada', () => {
    const owes = view(appt('x', '11:00', { patientId: 'p5' }), '08:00');
    const later = dayAppointments(
      [appt('w', '09:00'), appt('x', '11:00', { patientId: 'p5' })],
      DATE,
      at('08:00'),
    );
    const mark = toBandAppointment(later[1], facts).mark;
    expect(owes.mark?.kind).toBe('next');
    expect(mark).toEqual({
      kind: 'owes',
      label: 'Debe Bs. 7,000.00',
      short: 'Debe',
      spoken: 'Debe Bs. 7,000.00',
    });
    expect(toBandAppointment(later[1], facts).ariaLabel).toBe(
      '11:00 a 11:30, Ana Pérez, consulta odontológica. Debe Bs. 7,000.00.',
    );
    const clean = dayAppointments(
      [appt('w', '09:00'), appt('y', '11:00', { patientId: 'p3' })],
      DATE,
      at('08:00'),
    );
    expect(toBandAppointment(clean[1], facts).mark).toBeNull();
    expect(toBandAppointment(clean[1], facts).announcement).toBe(
      'Elegiste a Ana Pérez, de 11:00 a 11:30. Después.',
    );
    expect(toBandAppointment(clean[1], facts).ariaLabel).toBe(
      '11:00 a 11:30, Ana Pérez, consulta odontológica.',
    );
  });

  it('"No asistió" gana a cualquier otra marca', () => {
    const result = view(appt('x', '09:00', { status: 'no_show', patientId: 'p2' }), '10:10');
    expect(result.state).toBe('no_show');
    expect(result.mark?.label).toBe('No asistió');
    expect(result.ariaLabel.endsWith('No asistió.')).toBe(true);
  });

  it('el invitado sin ficha lleva "Sin ficha", atendido o por venir', () => {
    const guest = {
      patientId: null,
      patientFirstName: null,
      patientLastNamePaternal: null,
      guestFirstName: 'Rosa',
    };
    const day = dayAppointments(
      [appt('g1', '09:00', guest), appt('w', '10:00'), appt('g2', '11:00', guest)],
      DATE,
      at('09:40'),
    );
    const attended = toBandAppointment(day[0], facts);
    const later = toBandAppointment(day[2], facts);
    expect(attended.mark).toEqual({
      kind: 'no_record',
      label: 'Sin ficha',
      short: 'Sin ficha',
      spoken: 'Atendida, sin ficha',
    });
    expect(later.mark?.spoken).toBe('Sin ficha');
    expect(later.ariaLabel).toBe('11:00 a 11:30, Rosa, consulta odontológica. Sin ficha.');
  });

  it('sin saldos ni fichas cargados no afirma nada', () => {
    const unknown = patientFacts({ balances: null, briefs: null });
    const day = dayAppointments(MOCKUP, DATE, at('10:10'));
    expect(toBandAppointment(day[1], unknown).mark?.label).toBe('Atendida');
    expect(toBandAppointment(day[4], unknown).mark).toBeNull();
    expect(unknown.owedBy(null)).toBe(0);
    expect(unknown.lacksDiagnosis(null)).toBe(false);
  });

  it('respeta las siglas al pasar el tratamiento a minúscula', () => {
    expect(
      view(appt('x', '11:00', { treatmentName: 'ATM: férula de descarga' }), '08:00').ariaLabel,
    ).toContain(', ATM: férula de descarga.');
    expect(view(appt('x', '11:00', { treatmentName: '  ' }), '08:00').ariaLabel).toContain(
      ', consulta odontológica.',
    );
  });

  it('la cita fuera de horario lo dice al final', () => {
    const result = view(appt('x', '13:00', person('p9', 'Wilson', 'Choque')), '13:10', true);
    expect(result.offSchedule).toBe(true);
    expect(result.ariaLabel).toBe(
      '13:00 a 13:30, Wilson Choque, consulta odontológica. Ahora. Fuera de tu horario.',
    );
  });
});

describe('buildDayBand: horario de 08:30 a 12:30', () => {
  it('dibuja el día de la maqueta a las 10:10', () => {
    const result = band();
    const [row] = scheduleRows(result);
    expect(result.rows).toHaveLength(1);
    expect(row.rangeLabel).toBe('08:30 a 12:30');
    expect(row.columns).toBe(8);
    expect(row.gridColumns).toBe(8);
    expect(row.hours).toEqual([
      '08:30',
      '09:00',
      '09:30',
      '10:00',
      '10:30',
      '11:00',
      '11:30',
      '12:00',
    ]);
    expect(row.pauseBefore).toBeNull();
    expect(row.continuation).toBe(false);
    expect(row.stack).toBe(1);
    expect(draw(row)).toEqual([
      '1+1:Libre · 30 min',
      '2+1:a1',
      '3+1:a2',
      '4+1:a3',
      '5+1:a4',
      '6+1:a5',
      '7+2:Libre · 1 h',
    ]);
    expect(result.count).toBe(5);
    expect(result.ariaLabel).toBe('Tu jornada de hoy, de 08:30 a 12:30: 5 citas');
    expect(result.appointmentIds).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
    expect(result.agendaLink).toEqual({ route: '/dashboard/agenda', queryParams: { dia: DATE } });
    // El libre de las 11:30 todavía se puede agendar.
    expect(result.bookable).toBe(true);
    expect(result.compact).toBe(false);
  });

  it('pone a cada bloque su marca', () => {
    const marks = blocks(band()).map((a) => a.mark?.label ?? null);
    expect(marks).toEqual(['Atendida', 'Sin diagnóstico', 'Ahora', 'Sigue', 'Debe Bs. 7,000.00']);
  });

  it('ubica la marca de la hora: 10:10 es 100 de 240 minutos', () => {
    const marker = band().marker;
    expect(marker?.rowIndex).toBe(0);
    expect(marker?.rowKey).toBe('s0-0');
    expect(marker?.fraction).toBeCloseTo(100 / 240);
    expect(marker?.gridFraction).toBeCloseTo(100 / 240);
    expect(marker?.label).toBe('10:10');
  });

  it('no muestra la marca antes del horario, después ni otro día', () => {
    expect(band({ now: at('08:00') }).marker).toBeNull();
    expect(band({ now: at('12:30') }).marker).toBeNull();
    expect(band({ now: at('10:10', '2026-12-24') }).marker).toBeNull();
  });

  it('el libre guarda su duración real y sus horas', () => {
    const [row] = scheduleRows(band());
    expect(row.cells.at(-1)).toEqual({
      kind: 'free',
      key: 'f-690-6',
      colStart: 7,
      colSpan: 2,
      minutes: 60,
      endMin: 750,
      label: 'Libre · 1 h',
      from: '11:30',
      to: '12:30',
      ariaLabel: 'Libre, de 11:30 a 12:30',
      book: { route: '/dashboard/agenda', queryParams: { dia: DATE, hora: '11:30' } },
      bookLabel: 'Agendar una cita a las 11:30',
    });
  });

  it('el libre que ya pasó no ofrece agendar', () => {
    const [row] = scheduleRows(band());
    const first = row.cells[0];
    expect(first.kind === 'free' && first.book).toBeNull();
    expect(first.kind === 'free' && first.bookLabel).toBeNull();
  });

  it('con la hora actual dentro del libre, ofrece la próxima media hora entera', () => {
    const [row] = scheduleRows(band({ now: at('11:40') }));
    const last = row.cells.at(-1);
    expect(last?.kind === 'free' && last.book?.queryParams).toEqual({ dia: DATE, hora: '12:00' });
    const [later] = scheduleRows(band({ now: at('12:00') }));
    const end = later.cells.at(-1);
    expect(end?.kind === 'free' && end.book).toBeNull();
  });

  it('un libre que empieza a y cuarto ofrece la media hora siguiente', () => {
    const result = band({ appointments: [appt('x', '10:00', { minutes: 15 })], now: at('08:00') });
    const free = scheduleRows(result)[0].cells.filter((cell) => cell.kind === 'free');
    expect(free.map((cell) => cell.kind === 'free' && cell.book?.queryParams?.['hora'])).toEqual([
      '08:30',
      '10:30',
    ]);
  });

  it('un libre sin una media hora entera de la agenda no ofrece agendar', () => {
    const [row] = scheduleRows(band());
    const last = row.cells.at(-1) as DayBandFreeCell;
    // De 11:30 a 12:30 entra la de las 11:30; de 11:30 a 11:45, ninguna.
    expect(firstBookableSlot(row, last, 0)).toBe(690);
    expect(firstBookableSlot(row, { ...last, endMin: 705, minutes: 15 }, 0)).toBeNull();
  });

  it('una cita de 60 ocupa dos columnas y una de 90, tres', () => {
    const result = band({
      appointments: [appt('h1', '09:00', { minutes: 60 }), appt('h2', '10:00', { minutes: 90 })],
    });
    expect(draw(scheduleRows(result)[0])).toEqual([
      '1+1:Libre · 30 min',
      '2+2:h1',
      '4+3:h2',
      '7+2:Libre · 1 h',
    ]);
    expect(block(result, 'h1').timeLabel).toBe('09:00 · 1 h');
    expect(block(result, 'h2').timeLabel).toBe('10:00 · 1 h 30 min');
  });

  it('una cita de 15 minutos a las 09:10 ocupa la columna de las 09:00 entera', () => {
    const result = band({ appointments: [appt('q', '09:10', { minutes: 15 })] });
    expect(draw(scheduleRows(result)[0])).toEqual([
      '1+1:Libre · 40 min',
      '2+1:q',
      '3+6:Libre · 3 h 5 min',
    ]);
    expect(block(result, 'q').timeLabel).toBe('09:10 · 15 min');
  });

  it('el ancho de una cita no pisa a la que empieza en la media hora siguiente', () => {
    const result = band({
      appointments: [appt('x1', '09:00', { minutes: 45 }), appt('x2', '09:45')],
    });
    expect(draw(scheduleRows(result)[0]).slice(1, 3)).toEqual(['2+1:x1', '3+1:x2']);
  });

  it('un hueco de menos de 15 minutos no es libre', () => {
    const result = band({
      appointments: [appt('x1', '08:30', { minutes: 50 }), appt('x2', '09:30', { minutes: 180 })],
    });
    expect(draw(scheduleRows(result)[0])).toEqual(['1+2:x1', '3+6:x2']);
  });

  it('la cita que termina después del horario se dibuja hasta el borde', () => {
    const result = band({ appointments: [appt('late', '12:00', { minutes: 90 })] });
    const [row] = scheduleRows(result);
    expect(draw(row).at(-1)).toBe('8+1:late');
    expect(block(result, 'late').timeLabel).toBe('12:00 · 1 h 30 min');
  });

  it('apila dos citas a la misma hora: la activa arriba y la "No asistió" abajo', () => {
    const result = band({
      appointments: [appt('n1', '10:00', { status: 'no_show' }), appt('w1', '10:00')],
    });
    const [row] = scheduleRows(result);
    expect(draw(row)).toContain('4+1:w1/n1');
    expect(row.stack).toBe(2);
    const cell = row.cells.find((c) => c.kind === 'appointments');
    expect(cell?.kind === 'appointments' && cell.moreCount).toBe(0);
    expect(cell?.kind === 'appointments' && cell.moreLabel).toBeNull();
  });

  it('con tres apiladas van las tres', () => {
    const result = band({
      appointments: [appt('s1', '10:00'), appt('s2', '10:05'), appt('s3', '10:10')],
    });
    const [row] = scheduleRows(result);
    expect(draw(row)).toContain('4+1:s1/s2/s3');
    expect(row.stack).toBe(3);
  });

  it('con cuatro apiladas entrega dos y el contador del resto', () => {
    const stacked = [
      appt('s4', '10:00', { status: 'no_show' }),
      appt('s1', '10:00'),
      appt('s2', '10:05'),
      appt('s3', '10:10'),
    ];
    const result = band({ appointments: stacked });
    const [row] = scheduleRows(result);
    const cell = row.cells.find((c) => c.kind === 'appointments');
    expect(draw(row)).toContain('4+1:s1/s2');
    expect(cell?.kind === 'appointments' && cell.moreCount).toBe(2);
    expect(cell?.kind === 'appointments' && cell.moreLabel).toBe('+2 más');
    expect(row.stack).toBe(3);
    expect(result.count).toBe(4);
    expect(result.appointmentIds).toEqual(['s1', 's2']);
  });

  it('con cuatro apiladas el bloque elegido queda entre los visibles', () => {
    const stacked = [
      appt('s1', '10:00'),
      appt('s2', '10:05'),
      appt('s3', '10:10'),
      appt('s4', '10:15'),
    ];
    expect(band({ appointments: stacked, selectedId: 's4' }).appointmentIds).toEqual(['s1', 's4']);
    expect(band({ appointments: stacked, selectedId: 's1' }).appointmentIds).toEqual(['s1', 's2']);
  });

  describe('con más de 3 apiladas, las que se ven salen por prioridad', () => {
    // A las 09:17: c1 y c2 ya terminaron, c3 está en el sillón, c4 sigue y c5 es más tarde.
    const stacked = [
      appt('c1', '09:00', { minutes: 5 }),
      appt('c2', '09:05', { minutes: 5 }),
      appt('c3', '09:15', { minutes: 10 }),
      appt('c4', '09:25', { minutes: 5 }),
      appt('c5', '11:00'),
    ];

    function stackedBand(selectedId: string | null): DayBand {
      return band({ appointments: stacked, now: at('09:17'), selectedId });
    }

    it('"Ahora" y "Sigue" no quedan escondidas detrás del contador', () => {
      const result = stackedBand('c5');
      const [row] = scheduleRows(result);
      const cell = row.cells.find((c) => c.kind === 'appointments');
      expect(draw(row)).toContain('2+1:c3/c4');
      expect(cell?.kind === 'appointments' && cell.moreLabel).toBe('+2 más');
      expect(blocks(result).map((a) => a.state)).toEqual(['now', 'next', 'later']);
      expect(result.appointmentIds).toEqual(['c3', 'c4', 'c5']);
      expect(stackedBand(null).appointmentIds).toEqual(['c3', 'c4', 'c5']);
    });

    it('la elegida entra igual, y se dibujan por hora de inicio', () => {
      const result = stackedBand('c1');
      expect(draw(scheduleRows(result)[0])).toContain('2+1:c1/c3');
      expect(result.appointmentIds).toEqual(['c1', 'c3', 'c5']);
    });
  });

  it('una hora bloqueada es una celda gris con su motivo, no un libre', () => {
    const timeBlocks: TimeBlock[] = [
      {
        id: 'b1',
        doctorId: 'doc-1',
        startsAt: iso('11:30'),
        endsAt: iso('12:30'),
        reason: ' Curso ',
      },
    ];
    const [row] = scheduleRows(band({ timeBlocks }));
    expect(draw(row).at(-1)).toBe('7+2:Curso');
    expect(row.cells.at(-1)).toEqual({
      kind: 'blocked',
      key: 'b-b1-6',
      colStart: 7,
      colSpan: 2,
      label: 'Curso',
      from: '11:30',
      to: '12:30',
      ariaLabel: 'Horario bloqueado: Curso, de 11:30 a 12:30',
    });
    expect(row.cells.filter((c) => c.kind === 'free')).toHaveLength(1);
  });

  it('sin motivo dice "Horario bloqueado" y descarta lo que no es de hoy', () => {
    const timeBlocks: TimeBlock[] = [
      { id: 'b1', doctorId: 'doc-1', startsAt: iso('08:30'), endsAt: iso('09:00'), reason: null },
      {
        id: 'b2',
        doctorId: 'doc-1',
        startsAt: iso('09:00', '2026-12-24'),
        endsAt: iso('10:00', '2026-12-24'),
        reason: 'Otro día',
      },
    ];
    const [row] = scheduleRows(band({ timeBlocks }));
    expect(draw(row)[0]).toBe('1+1:Horario bloqueado');
    const first = row.cells[0];
    expect(first.kind === 'blocked' && first.ariaLabel).toBe('Horario bloqueado, de 08:30 a 09:00');
    expect(draw(row).join(' ')).not.toContain('Otro día');
    expect(row.cells.filter((c) => c.kind === 'blocked')).toHaveLength(1);
  });

  it('lo bloqueado cede la columna a la cita que empieza en ella', () => {
    const timeBlocks: TimeBlock[] = [
      { id: 'b1', doctorId: 'doc-1', startsAt: iso('10:15'), endsAt: iso('11:00'), reason: null },
    ];
    const result = band({ appointments: [appt('x', '10:00', { minutes: 15 })], timeBlocks });
    expect(draw(scheduleRows(result)[0])).toEqual([
      '1+3:Libre · 1 h 30 min',
      '4+1:x',
      '5+1:Horario bloqueado',
      '6+3:Libre · 1 h 30 min',
    ]);
  });

  it('con el horario de hoy bloqueado no ofrece agendar', () => {
    const timeBlocks = [
      timeBlock('v1', iso('08:00', '2026-12-20'), iso('18:00', '2027-01-05'), 'Vacaciones'),
    ];
    const result = band({ appointments: [], timeBlocks, now: at('08:00') });
    expect(draw(scheduleRows(result)[0])).toEqual(['1+8:Vacaciones']);
    expect(result.bookable).toBe(false);
  });

  it('ofrece agendar solo si al libre le queda una media hora entera que no empezó', () => {
    const timeBlocks = [timeBlock('b1', iso('10:00'), iso('12:30'))];
    const free = (now: string): boolean =>
      band({ appointments: [], timeBlocks, now: at(now) }).bookable;
    expect(free('09:29')).toBe(true);
    expect(free('09:30')).toBe(false);
    expect(free('10:00')).toBe(false);
    expect(free('11:00')).toBe(false);
  });

  it('si los horarios bloqueados no cargaron, dibuja el día sin ellos', () => {
    expect(draw(scheduleRows(band({ timeBlocks: null }))[0])).toHaveLength(7);
  });

  it('sin citas, la fila es un solo libre con lugar para agendar', () => {
    const result = band({ appointments: [] });
    expect(draw(scheduleRows(result)[0])).toEqual(['1+8:Libre · 4 h']);
    expect(result.count).toBe(0);
    expect(result.ariaLabel).toBe('Tu jornada de hoy, de 08:30 a 12:30: sin citas');
    expect(result.bookable).toBe(true);
    expect(result.appointmentIds).toEqual([]);
  });

  it('pasado el horario ya no se ofrece agendar', () => {
    expect(band({ appointments: [], now: at('12:30') }).bookable).toBe(false);
    expect(band({ appointments: [], now: at('09:00', '2026-12-22') }).bookable).toBe(false);
  });

  it('un bloque de menos de 6 medias horas conserva el ancho de un sexto', () => {
    const result = band({
      schedule: [{ weekday: 3, start: '09:00', end: '11:00' }],
      appointments: [],
      now: at('10:00'),
    });
    const [row] = scheduleRows(result);
    expect(row.columns).toBe(4);
    expect(row.gridColumns).toBe(6);
    expect(result.marker?.fraction).toBeCloseTo(0.5);
    expect(result.marker?.gridFraction).toBeCloseTo(1 / 3);
  });

  it('las filas de un bloque partido no se estiran a 6: 4 + 4 usan 4 columnas', () => {
    const result = band({ appointments: [], maxPerRow: 7, now: at('09:30') });
    const rows = scheduleRows(result);
    expect(rows.map((row) => row.rangeLabel)).toEqual(['08:30 a 10:30', '10:30 a 12:30']);
    expect(rows.map((row) => row.columns)).toEqual([4, 4]);
    expect(rows.map((row) => row.gridColumns)).toEqual([4, 4]);
    expect(result.marker?.gridFraction).toBeCloseTo(0.5);
  });

  it('lleva el inicio a la media hora anterior y el fin a la siguiente', () => {
    const result = band({
      schedule: [{ weekday: 3, start: '08:15', end: '12:20' }],
      appointments: [],
      maxPerRow: 10,
    });
    const [row] = scheduleRows(result);
    expect(row.rangeLabel).toBe('08:00 a 12:30');
    expect(row.columns).toBe(9);
    expect(draw(row)).toEqual(['1+9:Libre · 4 h 5 min']);
    expect(result.ariaLabel).toBe('Tu jornada de hoy, de 08:15 a 12:20: sin citas');
  });

  it('con un máximo que no sirve usa 10 por fila', () => {
    expect(scheduleRows(band({ maxPerRow: 0 }))).toHaveLength(1);
    expect(scheduleRows(band({ maxPerRow: Number.NaN }))).toHaveLength(1);
  });
});

describe('buildDayBand: horario partido (08:30–12:30 y 15:00–18:00)', () => {
  const afternoon = [appt('t1', '15:30', { minutes: 60 }), appt('t2', '17:00')];

  it('dibuja una fila por bloque y la pausa como salto de fila', () => {
    const result = band({ schedule: SPLIT, appointments: [...MOCKUP, ...afternoon] });
    const rows = scheduleRows(result);
    expect(result.rows.map((row) => row.key)).toEqual(['s0-0', 's1-0']);
    expect(rows[0].pauseBefore).toBeNull();
    expect(rows[1].pauseBefore).toBe('Pausa · 12:30 a 15:00');
    expect(rows[1].continuation).toBe(false);
    expect(rows[1].rangeLabel).toBe('15:00 a 18:00');
    expect(rows[1].hours).toEqual(['15:00', '15:30', '16:00', '16:30', '17:00', '17:30']);
    expect(draw(rows[1])).toEqual([
      '1+1:Libre · 30 min',
      '2+2:t1',
      '4+1:Libre · 30 min',
      '5+1:t2',
      '6+1:Libre · 30 min',
    ]);
    expect(result.ariaLabel).toBe(
      'Tu jornada de hoy, de 08:30 a 12:30 y de 15:00 a 18:00: 7 citas',
    );
  });

  it('la marca de la hora no se ve en la pausa y pasa a la fila de la tarde', () => {
    expect(band({ schedule: SPLIT, now: at('13:00') }).marker).toBeNull();
    const marker = band({ schedule: SPLIT, now: at('15:45') }).marker;
    expect(marker?.rowIndex).toBe(1);
    expect(marker?.rowKey).toBe('s1-0');
    expect(marker?.fraction).toBeCloseTo(0.25);
  });

  it('la pausa usa las horas reales del horario', () => {
    const schedule = [
      { weekday: 3, start: '08:15', end: '12:20' },
      { weekday: 3, start: '15:10', end: '18:00' },
    ];
    const rows = scheduleRows(band({ schedule, appointments: [], maxPerRow: 10 }));
    expect(rows[1].pauseBefore).toBe('Pausa · 12:20 a 15:10');
  });

  it('la cita que empieza fuera de cada bloque va a "Fuera de tu horario", en su lugar', () => {
    const outside = [
      appt('antes', '07:30', person('p7', 'Rosa', 'Mamani')),
      appt('dentro', '09:00'),
      appt('pausa', '13:00', person('p9', 'Wilson', 'Choque')),
      appt('despues', '19:00'),
    ];
    const result = band({ schedule: SPLIT, appointments: outside, now: at('13:10') });
    expect(result.rows.map((row) => row.key)).toEqual(['off-0', 's0-0', 'off-1', 's1-0', 'off-2']);
    const off = offRows(result);
    expect(off.map((row) => row.label)).toEqual([
      'Fuera de tu horario',
      'Fuera de tu horario',
      'Fuera de tu horario',
    ]);
    expect(off.map((row) => row.appointments.map((a) => a.id))).toEqual([
      ['antes'],
      ['pausa'],
      ['despues'],
    ]);
    expect(off.map((row) => row.pauseBefore)).toEqual([null, 'Pausa · 12:30 a 15:00', null]);
    expect(scheduleRows(result)[1].pauseBefore).toBeNull();
    expect(off[1].appointments[0].offSchedule).toBe(true);
    expect(off[1].appointments[0].ariaLabel).toBe(
      '13:00 a 13:30, Wilson Choque, consulta odontológica. Ahora. Fuera de tu horario.',
    );
    expect(block(result, 'dentro').offSchedule).toBe(false);
    expect(result.appointmentIds).toEqual(['antes', 'dentro', 'pausa', 'despues']);
    expect(result.marker).toBeNull();
  });

  it('la cita de la pausa que se mete en la tarde no deja ese rato como libre', () => {
    const result = band({
      schedule: SPLIT,
      appointments: [appt('larga', '14:45', { minutes: 60 })],
    });
    expect(draw(scheduleRows(result)[1])).toEqual(['2+5:Libre · 2 h 15 min']);
  });

  it('los bloques que se tocan se unen en una sola fila sin pausa', () => {
    const schedule = [
      { weekday: 3, start: '08:00', end: '12:00' },
      { weekday: 3, start: '12:00', end: '18:00' },
    ];
    const rows = scheduleRows(band({ schedule, appointments: [], maxPerRow: 10 }));
    expect(rows.map((row) => row.rangeLabel)).toEqual(['08:00 a 13:00', '13:00 a 18:00']);
    expect(rows.map((row) => row.pauseBefore)).toEqual([null, null]);
    expect(rows.map((row) => row.continuation)).toEqual([false, true]);
  });

  it('dos bloques que se tocan al llevarlos a la media hora también se unen', () => {
    const schedule = [
      { weekday: 3, start: '08:00', end: '10:15' },
      { weekday: 3, start: '10:20', end: '12:00' },
    ];
    const rows = scheduleRows(band({ schedule, appointments: [] }));
    expect(rows).toHaveLength(1);
    expect(rows[0].rangeLabel).toBe('08:00 a 12:00');
    expect(draw(rows[0])).toEqual(['1+5:Libre · 2 h 15 min', '6+3:Libre · 1 h 40 min']);
  });
});

describe('buildDayBand: 14:00 a 20:00 (12 medias horas)', () => {
  it.each([8, 10])('con %i por fila se parte en dos filas iguales de 6', (maxPerRow) => {
    const result = band({ schedule: AFTERNOON, appointments: [], maxPerRow, now: at('17:30') });
    const rows = scheduleRows(result);
    expect(rows.map((row) => row.rangeLabel)).toEqual(['14:00 a 17:00', '17:00 a 20:00']);
    expect(rows.map((row) => row.columns)).toEqual([6, 6]);
    expect(rows.map((row) => row.key)).toEqual(['s0-0', 's0-1']);
    expect(rows.map((row) => row.pauseBefore)).toEqual([null, null]);
    expect(rows.map((row) => row.continuation)).toEqual([false, true]);
    expect(rows.map((row) => draw(row))).toEqual([['1+6:Libre · 3 h'], ['1+6:Libre · 3 h']]);
    expect(result.marker?.rowIndex).toBe(1);
    expect(result.marker?.fraction).toBeCloseTo(30 / 180);
  });

  it('con 12 o más por fila cabe en una sola', () => {
    expect(
      scheduleRows(band({ schedule: AFTERNOON, appointments: [], maxPerRow: 12 })),
    ).toHaveLength(1);
  });

  it('corre el corte media hora después si partiría una cita', () => {
    const result = band({
      schedule: AFTERNOON,
      appointments: [appt('cruza', '16:30', { minutes: 60 })],
      maxPerRow: 8,
    });
    const rows = scheduleRows(result);
    expect(rows.map((row) => row.rangeLabel)).toEqual(['14:00 a 17:30', '17:30 a 20:00']);
    expect(rows.map((row) => row.gridColumns)).toEqual([7, 7]);
    expect(draw(rows[0]).at(-1)).toBe('6+2:cruza');
  });

  it('o media hora antes, si después también la partiría', () => {
    const result = band({
      schedule: AFTERNOON,
      appointments: [appt('cruza', '16:30', { minutes: 90 })],
      maxPerRow: 8,
    });
    const rows = scheduleRows(result);
    expect(rows.map((row) => row.rangeLabel)).toEqual(['14:00 a 16:30', '16:30 a 20:00']);
    expect(draw(rows[1])[0]).toBe('1+3:cruza');
  });

  it('si no hay cómo correrlo, la cita se dibuja hasta el fin de su fila', () => {
    const result = band({
      schedule: AFTERNOON,
      appointments: [appt('cruza', '16:30', { minutes: 60 })],
      maxPerRow: 6,
    });
    const rows = scheduleRows(result);
    expect(rows.map((row) => row.columns)).toEqual([6, 6]);
    expect(draw(rows[0]).at(-1)).toBe('6+1:cruza');
    expect(draw(rows[1])).toEqual(['2+5:Libre · 2 h 30 min']);
  });

  it('reparte un bloque largo en filas parejas', () => {
    const schedule = [{ weekday: 3, start: '08:00', end: '18:00' }];
    const rows = scheduleRows(band({ schedule, appointments: [], maxPerRow: 8 }));
    expect(rows.map((row) => row.columns)).toEqual([7, 7, 6]);
    // La grilla es la misma en las tres filas, para que las medias horas se alineen.
    expect(rows.map((row) => row.gridColumns)).toEqual([7, 7, 7]);
    expect(band({ schedule, appointments: [], maxPerRow: 8 }).compact).toBe(true);
    expect(band({ schedule, appointments: [], maxPerRow: 10 }).compact).toBe(false);
  });
});

describe('buildDayBand: día sin horario', () => {
  it('con citas solo existe la fila "Fuera de tu horario"', () => {
    const result = band({ schedule: [{ weekday: 1, start: '08:30', end: '12:30' }] });
    expect(result.rows).toHaveLength(1);
    const [row] = offRows(result);
    expect(row.key).toBe('off-0');
    expect(row.pauseBefore).toBeNull();
    expect(row.appointments.map((a) => a.id)).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
    expect(row.appointments[2].mark?.label).toBe('Ahora');
    expect(result.marker).toBeNull();
    expect(result.ariaLabel).toBe('Tu jornada de hoy: 5 citas');
    expect(result.bookable).toBe(false);
  });

  it('sin horario cargado en ningún día pasa lo mismo', () => {
    const result = band({ schedule: [] });
    expect(result.rows.map((row) => row.kind)).toEqual(['off']);
  });

  it('sin citas no hay franja', () => {
    const result = band({ schedule: [], appointments: [] });
    expect(result.rows).toEqual([]);
    expect(result.count).toBe(0);
    expect(result.bookable).toBe(false);
  });
});

describe('buildDayBand: el horario no se pudo cargar', () => {
  it('usa de la hora en punto anterior a la primera cita a la posterior a la última, mínimo 4 horas', () => {
    const result = band({
      schedule: null,
      appointments: [appt('r1', '09:10', { minutes: 20 }), appt('r2', '10:00')],
    });
    const [row] = scheduleRows(result);
    expect(result.rows).toHaveLength(1);
    expect(row.rangeLabel).toBe('09:00 a 13:00');
    expect(row.columns).toBe(8);
    expect(row.pauseBefore).toBeNull();
    expect(draw(row)).toEqual(['1+1:r1', '2+1:Libre · 30 min', '3+1:r2']);
    expect(result.ariaLabel).toBe('Tu jornada de hoy: 2 citas');
    expect(result.marker?.label).toBe('10:10');
  });

  it('con un día largo no hay pausa ni "Fuera de tu horario", y se parte en filas', () => {
    const result = band({
      schedule: null,
      appointments: [appt('r1', '08:30'), appt('r2', '16:10', { minutes: 60 })],
    });
    const rows = scheduleRows(result);
    expect(offRows(result)).toHaveLength(0);
    expect(rows.map((row) => row.columns)).toEqual([7, 7, 6]);
    expect(rows.map((row) => row.gridColumns)).toEqual([7, 7, 7]);
    expect(rows[0].rangeLabel).toBe('08:00 a 11:30');
    expect(rows.at(-1)?.rangeLabel).toBe('15:00 a 18:00');
    expect(rows.every((row) => row.pauseBefore === null)).toBe(true);
  });

  it('cerca de la medianoche el rango no pasa de las 24:00', () => {
    const [row] = scheduleRows(band({ schedule: null, appointments: [appt('noche', '22:30')] }));
    expect(row.rangeLabel).toBe('20:00 a 00:00');
    expect(row.columns).toBe(8);
    expect(draw(row)).toEqual(['6+1:noche']);
  });

  it('sin citas no hay franja', () => {
    expect(band({ schedule: null, appointments: [] }).rows).toEqual([]);
  });
});
