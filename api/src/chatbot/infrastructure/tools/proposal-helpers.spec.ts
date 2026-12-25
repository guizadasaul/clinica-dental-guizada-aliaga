import type { PatientsService } from '../../../patients/application/patients.service';
import type { TreatmentsService } from '../../../treatments/application/treatments.service';
import { FIELD } from '../../application/action-texts';
import {
  DOCTOR_ID,
  patientRow,
} from '../../application/testing/doctor-fixtures';
import {
  toolContext,
  WEB_SESSION,
  WHATSAPP_PHONE,
} from '../../application/testing/tool-contexts';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import {
  dictatedTeeth,
  findCatalogTreatment,
  findPatient,
  findTreatment,
  floorToStep,
  insideWorkingHours,
  instantOf,
  isOnStep,
  line,
  namedLike,
  nameMatches,
  splitTeeth,
  plusMinutes,
  summaryOf,
  whenLong,
  whenShort,
} from './proposal-helpers';

describe('piezas comunes de las propuestas', () => {
  describe('instantOf', () => {
    it('un día y una hora de la clínica son ese instante (UTC-4)', () => {
      expect(instantOf('2026-12-29', '10:30')).toEqual(
        new Date('2026-12-29T14:30:00.000Z'),
      );
      expect(instantOf('2026-12-29', '23:55')).toEqual(
        new Date('2026-12-30T03:55:00.000Z'),
      );
    });

    it.each([
      ['2026-02-30', '10:00'],
      ['2026-13-01', '10:00'],
      ['2026-12-29', '25:00'],
    ])(
      'una fecha u hora que no existe (%s %s) no se corrige sola',
      (date, time) => {
        expect(instantOf(date, time)).toBeNull();
      },
    );
  });

  it('isOnStep: las citas empiezan de 5 en 5', () => {
    expect(isOnStep(new Date('2026-12-29T14:30:00Z'))).toBe(true);
    expect(isOnStep(new Date('2026-12-29T14:32:00Z'))).toBe(false);
    expect(isOnStep(new Date('2026-12-29T14:30:30Z'))).toBe(false);
  });

  it('floorToStep baja al múltiplo de 5 anterior y deja igual el que ya lo es', () => {
    expect(floorToStep(new Date('2026-12-29T14:37:45Z'))).toEqual(
      new Date('2026-12-29T14:35:00Z'),
    );
    expect(floorToStep(new Date('2026-12-29T14:35:00Z'))).toEqual(
      new Date('2026-12-29T14:35:00Z'),
    );
  });

  it('plusMinutes suma o resta minutos', () => {
    const at = new Date('2026-12-29T14:30:00Z');

    expect(plusMinutes(at, 45)).toEqual(new Date('2026-12-29T15:15:00Z'));
    expect(plusMinutes(at, -1)).toEqual(new Date('2026-12-29T14:29:00Z'));
  });

  describe('insideWorkingHours', () => {
    // 2026-12-29 es martes (2).
    const schedule = [
      { weekday: 2, start: '09:00', end: '12:00' },
      { weekday: 2, start: '15:00', end: '19:00' },
      { weekday: 3, start: '09:00', end: '12:00' },
    ];

    it.each([
      ['09:00', 30, true],
      ['11:30', 30, true],
      ['11:45', 30, false], // termina 12:15
      ['08:55', 30, false],
      ['12:00', 30, false], // entre los dos bloques
      ['15:00', 240, true],
      ['18:30', 45, false],
    ])('una cita a las %s de %i min: dentro = %s', (time, duration, inside) => {
      expect(insideWorkingHours(schedule, '2026-12-29', time, duration)).toBe(
        inside,
      );
    });

    it('un día sin horario de atención queda fuera', () => {
      expect(insideWorkingHours(schedule, '2026-12-27', '10:00', 30)).toBe(
        false,
      );
      expect(insideWorkingHours([], '2026-12-29', '10:00', 30)).toBe(false);
    });
  });

  describe('findPatient', () => {
    const findAll = jest.fn();
    const service = { findAll } as unknown as PatientsService;

    beforeEach(() => {
      findAll.mockReset().mockResolvedValue([
        patientRow({
          id: 'p-ana',
          firstName: 'Ana',
          lastNamePaternal: 'Rojas',
        }),
        patientRow({
          id: 'p-ana-2',
          firstName: 'Ana',
          lastNamePaternal: 'Rojas',
          dni: '5550913',
        }),
        patientRow({
          id: 'p-luis',
          firstName: 'Luis',
          lastNamePaternal: 'Paz',
        }),
      ]);
    });

    it('uno solo: es ese', async () => {
      const result = await findPatient(service, DOCTOR_ID, 'luis', WEB_SESSION);

      expect(findAll).toHaveBeenCalledWith(undefined);
      expect(result).toMatchObject({
        ok: true,
        value: { patientId: 'p-luis', name: 'Luis Paz' },
      });
    });

    it('varios: devuelve los candidatos para que el asistente pregunte', async () => {
      const result = await findPatient(
        service,
        DOCTOR_ID,
        'Ana Rojas',
        WEB_SESSION,
      );

      expect(result).toMatchObject({
        ok: false,
        output: { ambiguous: true, total: 2 },
      });
    });

    it('ninguno: lo dice y da el botón para registrarlo, sin proponer nada', async () => {
      const result = await findPatient(
        service,
        DOCTOR_ID,
        'Rodrigo',
        toolContext({ locale: 'en' }),
      );

      expect(result.ok).toBe(false);
      const output = (result as { output: ToolOutputWithLinks }).output;
      expect(output).toBeInstanceOf(ToolOutputWithLinks);
      expect(output.data).toMatchObject({ error: 'patient_not_found' });
      expect(output.links).toEqual([
        {
          label: 'Register a new patient',
          url: 'http://localhost:4200/dashboard/pacientes/nuevo',
        },
      ]);
    });

    it('con solo el número del perfil busca entre los asignados', async () => {
      await findPatient(service, DOCTOR_ID, 'luis', WHATSAPP_PHONE);

      expect(findAll).toHaveBeenCalledWith(DOCTOR_ID);
    });
  });

  describe('findTreatment', () => {
    const findActive = jest.fn();
    const service = { findActive } as unknown as TreatmentsService;

    beforeEach(() => {
      findActive.mockReset().mockResolvedValue([
        { id: 't1', name: 'Limpieza dental', estimatedMinutes: 45 },
        { id: 't2', name: 'Resina', estimatedMinutes: 30 },
        { id: 't3', name: 'Resina compuesta', estimatedMinutes: 60 },
        { id: 't4', name: 'Extracción simple', estimatedMinutes: 30 },
      ]);
    });

    it.each([[undefined], [''], ['   ']])(
      'sin tratamiento (%p) no consulta el catálogo',
      async (query) => {
        await expect(findTreatment(service, query)).resolves.toEqual({
          ok: true,
          value: null,
        });
        expect(findActive).not.toHaveBeenCalled();
      },
    );

    it('lo encuentra sin importar tildes ni mayúsculas', async () => {
      await expect(findTreatment(service, 'EXTRACCION')).resolves.toMatchObject(
        { ok: true, value: { id: 't4' } },
      );
      await expect(findTreatment(service, 'limpieza')).resolves.toMatchObject({
        ok: true,
        value: { id: 't1', estimatedMinutes: 45 },
      });
    });

    it('si varios coinciden pero uno se llama exactamente así, es ese', async () => {
      await expect(findTreatment(service, 'resina')).resolves.toMatchObject({
        ok: true,
        value: { id: 't2' },
      });
    });

    it('si varios coinciden y ninguno es exacto, devuelve los nombres para preguntar', async () => {
      findActive.mockResolvedValue([
        { id: 't2', name: 'Resina simple', estimatedMinutes: 30 },
        { id: 't3', name: 'Resina compuesta', estimatedMinutes: 60 },
      ]);

      await expect(findTreatment(service, 'resina')).resolves.toEqual({
        ok: false,
        output: {
          ambiguousTreatment: true,
          candidates: ['Resina simple', 'Resina compuesta'],
          note: expect.stringContaining('pregunta cuál') as unknown,
        },
      });
    });

    it('si ninguno coincide, lo dice', async () => {
      await expect(findTreatment(service, 'implante')).resolves.toMatchObject({
        ok: false,
        output: { error: 'treatment_not_found' },
      });
    });

    it('la nota dice qué hacer cuando no está, según quién busca', async () => {
      await expect(
        findCatalogTreatment(service, 'implante', 'Pregunta cuál es.'),
      ).resolves.toEqual({
        ok: false,
        output: {
          error: 'treatment_not_found',
          note: 'Ningún tratamiento del catálogo coincide con ese nombre. Pregunta cuál es.',
        },
      });
    });

    it.each([
      'extracción simple de la pieza 48',
      'Extracción simple (pieza 48)',
      'extraccion simple 48',
    ])(
      'con la pieza pegada al nombre («%s») lo encuentra igual',
      async (query) => {
        await expect(findTreatment(service, query)).resolves.toMatchObject({
          ok: true,
          value: { id: 't4' },
        });
      },
    );

    it('sin las piezas del final, el nombre exacto sigue desempatando', async () => {
      await expect(
        findTreatment(service, 'resina de la pieza 16'),
      ).resolves.toMatchObject({ ok: true, value: { id: 't2' } });
    });

    it('un nombre del catálogo que termina en número se encuentra entero, sin partirlo', async () => {
      findActive.mockResolvedValue([
        { id: 't5', name: 'Resina clase 2', estimatedMinutes: 30 },
        { id: 't6', name: 'Resina clase 3', estimatedMinutes: 30 },
      ]);

      await expect(
        findTreatment(service, 'resina clase 2'),
      ).resolves.toMatchObject({ ok: true, value: { id: 't5' } });
    });

    it('lo que sobra y no habla de piezas no se descarta: no lo encuentra', async () => {
      await expect(
        findTreatment(service, 'extracción simple con sedación 48'),
      ).resolves.toMatchObject({
        ok: false,
        output: { error: 'treatment_not_found' },
      });
    });
  });

  describe('splitTeeth', () => {
    it.each<[string, string, number[]]>([
      ['extracción simple de la pieza 48', 'extraccion simple', [48]],
      ['Resina de las piezas 16 y 26', 'resina', [16, 26]],
      ['endodoncia en el diente 36', 'endodoncia', [36]],
      ['corona (muela 46)', 'corona', [46]],
      ['resina simple 16', 'resina simple', [16]],
      ['extraction on tooth 48', 'extraction', [48]],
    ])('«%s» es «%s» sobre %p', (query, name, teeth) => {
      expect(splitTeeth(query)).toEqual({ name, teeth });
    });

    it.each([
      ['endodoncia'],
      ['corona de porcelana'],
      ['limpieza de la boca'],
      ['2 limpiezas'],
      ['16'],
      ['de la pieza 16'],
      [''],
    ])('«%s» no termina nombrando piezas de un tratamiento', (query) => {
      expect(splitTeeth(query)).toBeNull();
    });
  });

  describe('dictatedTeeth', () => {
    it('las piezas que vinieron aparte mandan', () => {
      expect(
        dictatedTeeth([26], 'resina de la pieza 16', 'Resina simple'),
      ).toEqual([26]);
    });

    it('sin piezas aparte, toma las que se dijeron con el nombre', () => {
      expect(
        dictatedTeeth(
          undefined,
          'resina simple de la pieza 16',
          'Resina simple',
        ),
      ).toEqual([16]);
      expect(dictatedTeeth([], 'resina 16 y 26', 'Resina simple')).toEqual([
        16, 26,
      ]);
    });

    it('si el pedido es el nombre entero, sus números no son piezas', () => {
      expect(
        dictatedTeeth(undefined, 'resina clase 2', 'Resina clase 2'),
      ).toBeUndefined();
    });

    it('sin piezas en ningún lado, queda como vino', () => {
      expect(
        dictatedTeeth(undefined, 'limpieza', 'Limpieza dental'),
      ).toBeUndefined();
      expect(dictatedTeeth([], 'endodoncia molar', 'Endodoncia')).toEqual([]);
    });
  });

  describe('namedLike', () => {
    const names = [
      'Endodoncia',
      'Endodoncia con pigmentación',
      'Caries de primer grado',
      'Caries de segundo grado',
    ];
    const like = (query: string) => namedLike(names, (name) => name, query);

    it('el que se llama exactamente así gana a los que solo lo contienen', () => {
      expect(like('endodoncia')).toEqual(['Endodoncia']);
      expect(like('ENDODONCIA con pigmentacion')).toEqual([
        'Endodoncia con pigmentación',
      ]);
    });

    it('sin uno exacto, devuelve los que contienen cada palabra', () => {
      expect(like('caries')).toEqual([
        'Caries de primer grado',
        'Caries de segundo grado',
      ]);
      expect(like('caries segundo')).toEqual(['Caries de segundo grado']);
    });

    it('si ninguno coincide, ninguno', () => {
      expect(like('bruxismo')).toEqual([]);
    });
  });

  describe('nameMatches', () => {
    it('el nombre tiene que traer cada palabra, sin importar tildes, mayúsculas ni orden', () => {
      expect(nameMatches('Extracción simple', 'extraccion')).toBe(true);
      expect(nameMatches('Extracción simple', 'SIMPLE extracción')).toBe(true);
      expect(nameMatches('Resina compuesta', 'resina comp')).toBe(true);
    });

    it('si una palabra no está, no coincide', () => {
      expect(nameMatches('Resina simple', 'resina compuesta')).toBe(false);
      expect(nameMatches('Limpieza dental', 'corona')).toBe(false);
    });
  });

  describe('la tarjeta', () => {
    const at = new Date('2026-12-29T14:30:00Z');
    const now = new Date('2026-12-24T15:00:00Z');

    beforeEach(() => {
      jest.useFakeTimers({ now });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('las horas van en el huso de la clínica y en el idioma del doctor', () => {
      expect(whenLong(at, 'es')).toBe('martes, 29 de diciembre, 10:30');
      expect(whenShort(at, 'es')).toBe('mar, 29 dic, 10:30');
      expect(whenLong(at, 'en')).toContain('Tuesday');
      expect(whenLong(at, 'en')).toContain('10:30');
      expect(whenLong(at, 'pt')).toContain('terça-feira');
    });

    it('el año aparece solo cuando no es el actual', () => {
      expect(whenLong(new Date('2027-01-05T14:30:00Z'), 'es')).toBe(
        'martes, 5 de enero de 2027, 10:30',
      );
    });

    it('una fila lleva la etiqueta traducida y el valor tal cual', () => {
      expect(line(FIELD.patient, 'Ana Rojas', 'es')).toEqual({
        label: 'Paciente',
        value: 'Ana Rojas',
      });
      expect(line(FIELD.when, 'x', 'en').label).toBe('Date and time');
    });

    it('el resumen junta título, filas, consecuencias, botón y el texto de «hecho»', () => {
      const lines = [line(FIELD.patient, 'Ana Rojas', 'es')];

      expect(
        summaryOf(
          'appointment_create',
          'es',
          lines,
          ['Se avisa.', 'Fuera de horario.'],
          'mar, 29 dic, 10:30 · Ana Rojas',
        ),
      ).toEqual({
        title: 'Cita nueva',
        lines,
        note: 'Se avisa. Fuera de horario.',
        confirmLabel: 'Agendar cita',
        doneMessage: 'Cita agendada: mar, 29 dic, 10:30 · Ana Rojas',
      });
      expect(
        summaryOf('time_block_delete', 'pt', lines, [], 'x'),
      ).toMatchObject({
        title: 'Remover uma reserva',
        note: null,
        confirmLabel: 'Remover reserva',
        doneMessage: 'Reserva removida: x',
      });
    });

    it('el botón puede llevar un dato más: cuánto se cobra', () => {
      expect(
        summaryOf(
          'qr_charge_create',
          'es',
          [],
          [],
          'Bs. 450,00 · Ana Rojas',
          'Bs. 450,00',
        ),
      ).toMatchObject({
        confirmLabel: 'Generar QR de Bs. 450,00',
        doneMessage: 'QR generado: Bs. 450,00 · Ana Rojas',
      });
    });
  });
});
