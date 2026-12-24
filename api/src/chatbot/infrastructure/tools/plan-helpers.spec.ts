import type { ExchangeRateProvider } from '../../../exchange-rate/domain/ExchangeRateProvider';
import { findPlanLine } from '../../../quotes/domain/QuotePlanMatching';
import type { PlanLineMatch } from '../../../quotes/domain/QuotePlanMatching';
import {
  catalogTreatment,
  quoteFixture,
} from '../../application/testing/doctor-fixtures';
import {
  amountRows,
  keepsPlanPrice,
  planLinePrice,
  planLineTotal,
  priceLabel,
  priceToday,
  quantityOf,
  quoteLine,
  sameAmount,
  scopeLines,
  surfacesOf,
  surfacesText,
  teethOf,
  teethText,
  treatmentLabel,
} from './plan-helpers';

const RESINA = catalogTreatment({
  id: 't-resina',
  name: 'Resina simple',
  applicationType: 'single_tooth',
});
const CURETAJE = catalogTreatment({
  id: 't-curetaje',
  name: 'Curetaje',
  applicationType: 'multiple_teeth',
});
const LIMPIEZA = catalogTreatment({ id: 't-limpieza', name: 'Limpieza' });
const ELASTICOS = catalogTreatment({
  id: 't-elasticos',
  name: 'Elásticos',
  applicationType: 'unit',
});

function ratesAt(rate: number | null) {
  const getUsdToBob = jest
    .fn()
    .mockResolvedValue(
      rate === null
        ? null
        : { rate, fetchedAt: new Date(), source: 'test', stale: false },
    );
  const provider: ExchangeRateProvider = { getUsdToBob };
  return { provider, getUsdToBob };
}

describe('piezas comunes de cobros, tratamientos y presupuestos', () => {
  describe('las piezas que dictó el doctor', () => {
    it('una pieza para un tratamiento de una pieza', () => {
      expect(teethOf(RESINA, [16])).toEqual({ ok: true, value: [16] });
    });

    it('varias piezas van ordenadas y sin repetir', () => {
      expect(teethOf(CURETAJE, [26, 16, 26])).toEqual({
        ok: true,
        value: [16, 26],
      });
    });

    it('sin piezas para lo que no va sobre piezas', () => {
      expect(teethOf(LIMPIEZA, undefined)).toEqual({ ok: true, value: [] });
    });

    it.each([19, 20, 56, 86, 0])(
      'rechaza la pieza %d, que no existe, antes de mostrar una tarjeta',
      (tooth) => {
        expect(teethOf(RESINA, [tooth])).toEqual({
          ok: false,
          output: expect.objectContaining({
            error: 'invalid_tooth',
            teeth: [tooth],
          }) as unknown,
        });
      },
    );

    it.each<[string, typeof RESINA, number[] | undefined, string]>([
      ['falta la pieza', RESINA, undefined, 'tooth_required'],
      ['dos piezas en uno de una sola', RESINA, [16, 26], 'one_tooth_each'],
      ['faltan las piezas', CURETAJE, [], 'tooth_required'],
      ['piezas en uno que no las lleva', LIMPIEZA, [16], 'teeth_not_allowed'],
    ])('si %s, dice qué falta y no sigue', (_case, treatment, teeth, error) => {
      expect(teethOf(treatment, teeth)).toEqual({
        ok: false,
        output: expect.objectContaining({ error }) as unknown,
      });
    });
  });

  describe('la cantidad', () => {
    it('una sola si no la dijo', () => {
      expect(quantityOf(RESINA, undefined)).toEqual({ ok: true, value: 1 });
    });

    it('varias en un tratamiento por unidad', () => {
      expect(quantityOf(ELASTICOS, 3)).toEqual({ ok: true, value: 3 });
    });

    it('nunca más de una en un tratamiento sobre piezas', () => {
      expect(quantityOf(RESINA, 2)).toEqual({
        ok: false,
        output: expect.objectContaining({
          error: 'quantity_not_allowed',
        }) as unknown,
      });
    });
  });

  describe('las caras', () => {
    it('ninguna si no las dijo', () => {
      expect(surfacesOf([16], undefined)).toEqual({ ok: true, value: [] });
    });

    it('pasa los nombres que dice el doctor a los códigos del catálogo', () => {
      expect(surfacesOf([16], ['oclusal', 'palatina', 'mesial'])).toEqual({
        ok: true,
        value: ['occlusal', 'palatal', 'mesial'],
      });
    });

    it('un incisivo no tiene cara oclusal: dice cuáles tiene', () => {
      const result = surfacesOf([11], ['oclusal']);

      expect(result).toEqual({
        ok: false,
        output: expect.objectContaining({
          error: 'invalid_surface',
          surfaces: ['oclusal'],
          toothHas: expect.arrayContaining(['incisal', 'palatina']) as unknown,
        }) as unknown,
      });
    });

    it('una pieza de abajo no tiene cara palatina', () => {
      expect(surfacesOf([36], ['palatina'])).toEqual({
        ok: false,
        output: expect.objectContaining({
          error: 'invalid_surface',
        }) as unknown,
      });
    });

    it.each([[[16, 26]], [[]]])(
      'con %j piezas no se registran desde el chat',
      (teeth) => {
        expect(surfacesOf(teeth, ['mesial'])).toEqual({
          ok: false,
          output: expect.objectContaining({
            error: 'surfaces_need_one_tooth',
          }) as unknown,
        });
      },
    );

    it('se muestran en el idioma del doctor', () => {
      expect(surfacesText(['occlusal', 'palatal'], 'es')).toBe(
        'oclusal, palatina',
      );
      expect(surfacesText(['vestibular'], 'en')).toBe('buccal');
    });
  });

  describe('el precio', () => {
    it('en bolivianos vale lo mismo, sin consultar el tipo de cambio', async () => {
      const rates = ratesAt(6.96);

      await expect(priceToday(250, 'BOB', rates.provider)).resolves.toEqual({
        amount: 250,
        currency: 'BOB',
        bob: 250,
        atTodayRate: false,
      });
      expect(rates.getUsdToBob).not.toHaveBeenCalled();
    });

    it('en dólares se lleva a bolivianos con el tipo de cambio de hoy', async () => {
      await expect(
        priceToday(50, 'USD', ratesAt(6.96).provider),
      ).resolves.toEqual({
        amount: 50,
        currency: 'USD',
        bob: 348,
        atTodayRate: true,
      });
    });

    it('en dólares y sin tipo de cambio no hay precio', async () => {
      await expect(
        priceToday(50, 'USD', ratesAt(null).provider),
      ).resolves.toBeNull();
    });

    it('se escribe como en el resto del sistema', () => {
      expect(priceLabel({ amount: 1250, currency: 'BOB', bob: 1250 })).toBe(
        'Bs. 1.250,00',
      );
      expect(priceLabel({ amount: 50, currency: 'USD', bob: 348 })).toBe(
        'USD 50,00 (Bs. 348,00)',
      );
    });

    it('medio centavo de diferencia no es otro monto', () => {
      expect(sameAmount(250, 250.004)).toBe(true);
      expect(sameAmount(250, 250.01)).toBe(false);
    });
  });

  describe('la línea del presupuesto que se cumple', () => {
    function matchFor(
      line: Parameters<typeof quoteFixture>[0]['lines'][number],
    ): PlanLineMatch {
      const match = findPlanLine([quoteFixture({ id: 'q-1', lines: [line] })], {
        treatmentId: line.treatmentId ?? '',
        applicationType: line.teeth?.length ? 'single_tooth' : 'general',
        toothNumbers: line.teeth ?? [],
      });
      if (!match) throw new Error('la línea no coincide');
      return match;
    }

    const inBob = matchFor({
      key: 'i-1',
      treatment: 'Resina simple',
      treatmentId: 't-resina',
      teeth: [16],
      total: 300,
    });
    const inUsd = matchFor({
      key: 'i-2',
      treatment: 'Implante',
      treatmentId: 't-implante',
      total: 3480,
      exchangeRate: 6.96,
    });

    it('su total y su precio en la moneda del tratamiento', () => {
      expect(planLineTotal(inBob)).toBe(300);
      expect(planLinePrice(inBob, 'BOB')).toBe(300);
      // 3480 Bs al 6,96 con que se presupuestó.
      expect(planLinePrice(inUsd, 'USD')).toBe(500);
    });

    it('el mismo precio deja el presupuesto como está', () => {
      expect(keepsPlanPrice(inBob, 'BOB', 300, 1)).toBe(true);
      expect(keepsPlanPrice(inUsd, 'USD', 500, 1)).toBe(true);
    });

    it('otro precio u otra cantidad lo cambian', () => {
      expect(keepsPlanPrice(inBob, 'BOB', 250, 1)).toBe(false);
      expect(keepsPlanPrice(inUsd, 'USD', 450, 1)).toBe(false);
      expect(keepsPlanPrice(inBob, 'BOB', 300, 2)).toBe(false);
    });
  });

  describe('las filas de la tarjeta', () => {
    it('nombra las piezas en el idioma del doctor', () => {
      expect(teethText([16], 'es')).toBe('pieza 16');
      expect(teethText([16, 26], 'es')).toBe('piezas 16, 26');
      expect(teethText([16], 'en')).toBe('tooth 16');
      expect(teethText([16, 26], 'pt')).toBe('dentes 16, 26');
    });

    it('el tratamiento con sus piezas, o solo', () => {
      expect(treatmentLabel('Resina simple', [16], 'es')).toBe(
        'Resina simple · pieza 16',
      );
      expect(treatmentLabel('Limpieza', [], 'es')).toBe('Limpieza');
    });

    it('piezas y cantidad solo cuando aplican', () => {
      expect(scopeLines([], 1, 'es')).toEqual([]);
      expect(scopeLines([16], 1, 'es')).toEqual([
        { label: 'Pieza', value: '16' },
      ]);
      expect(scopeLines([16, 26], 1, 'es')).toEqual([
        { label: 'Piezas', value: '16, 26' },
      ]);
      expect(scopeLines([], 3, 'es')).toEqual([
        { label: 'Cantidad', value: '3' },
      ]);
    });

    it('una fila por tratamiento con su monto', () => {
      const quote = quoteFixture({
        id: 'q-1',
        lines: [
          { key: 'a', treatment: 'Resina simple', teeth: [16], total: 250 },
          { key: 'b', treatment: 'Limpieza', total: 200 },
        ],
      });

      expect(
        amountRows(
          quote.lines.map((line) => ({ line, amount: line.pending })),
          'es',
        ),
      ).toEqual([
        { label: 'Resina simple (pieza 16)', value: 'Bs. 250,00' },
        { label: 'Limpieza', value: 'Bs. 200,00' },
      ]);
    });

    it('si son muchos, junta los últimos en una fila y la suma sigue cerrando', () => {
      const quote = quoteFixture({
        id: 'q-1',
        lines: Array.from({ length: 8 }, (_, index) => ({
          key: `l-${index}`,
          treatment: `Tratamiento ${index + 1}`,
          total: 100,
        })),
      });

      const rows = amountRows(
        quote.lines.map((line) => ({ line, amount: line.pending })),
        'es',
      );

      expect(rows).toHaveLength(6);
      expect(rows[4]).toEqual({ label: 'Tratamiento 5', value: 'Bs. 100,00' });
      expect(rows[5]).toEqual({
        label: 'Otros tratamientos (3)',
        value: 'Bs. 300,00',
      });
    });

    it('dice de cuál presupuesto se habla solo si tiene más de uno', () => {
      const first = quoteFixture({
        id: 'q-1',
        createdAt: new Date('2026-12-12T15:00:00Z'),
        lines: [],
      });
      const second = quoteFixture({ id: 'q-2', lines: [] });

      expect(quoteLine(first, [first], 'es')).toEqual([]);
      expect(quoteLine(first, [second, first], 'es')).toEqual([
        { label: 'Presupuesto', value: 'el del 12 dic 2026' },
      ]);
    });
  });
});
