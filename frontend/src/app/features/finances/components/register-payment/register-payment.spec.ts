import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { RegisterPaymentComponent } from './register-payment';
import { QuotesService } from '../../../quotes/services/quotes.service';
import { FinancesService } from '../../services/finances.service';
import type { Quote, QuoteLine } from '../../../quotes/models/quote.model';

const UPDATED = { id: 'quote-1', totalPaid: 700, balance: 0 } as Quote;
const CHARGE = {
  chargeId: 'charge-1',
  quoteId: 'quote-1',
  amount: 150,
  qrImageBase64: 'QRDATA',
  status: 'pending' as const,
  lines: [],
};

function line(key: string, pending: number, overrides: Partial<QuoteLine> = {}): QuoteLine {
  return {
    key,
    treatmentName: `Tratamiento ${key}`,
    toothNumbers: [],
    total: pending,
    paid: 0,
    pending,
    performedAt: null,
    ...overrides,
  };
}

const LINES: QuoteLine[] = [
  line('a', 200, { treatmentName: 'Resina', toothNumbers: [16] }),
  line('b', 300, { treatmentName: 'Conducto', toothNumbers: [21, 22] }),
  line('c', 0, { treatmentName: 'Consulta', total: 100, paid: 100 }),
];

function setup(lines: QuoteLine[] = LINES) {
  const quotes = { addPayment: vi.fn().mockReturnValue(of(UPDATED)) };
  const finances = {
    createQrCharge: vi.fn().mockReturnValue(of(CHARGE)),
    verifyQrCharge: vi.fn(),
    cancelQrCharge: vi.fn().mockReturnValue(of({ status: 'cancelled' })),
  };
  TestBed.configureTestingModule({
    imports: [RegisterPaymentComponent],
    providers: [
      { provide: QuotesService, useValue: quotes },
      { provide: FinancesService, useValue: finances },
    ],
  });
  const fixture = TestBed.createComponent(RegisterPaymentComponent);
  fixture.componentRef.setInput('quoteId', 'quote-1');
  fixture.componentRef.setInput('lines', lines);
  const paid: Quote[] = [];
  let closed = 0;
  fixture.componentInstance.paid.subscribe((q) => paid.push(q));
  fixture.componentInstance.closed.subscribe(() => closed++);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
  };
  const button = (label: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes(label))!;
  const type = async (id: string, value: string) => {
    const el = root.querySelector<HTMLInputElement>(`#${id}`)!;
    el.value = value;
    el.dispatchEvent(new Event('input'));
    await settle();
  };
  /** Tilda o destilda el tratamiento por su nombre. */
  const toggle = async (name: string) => {
    const row = [...root.querySelectorAll<HTMLLabelElement>('.rp__pick')].find((l) =>
      l.textContent?.includes(name),
    )!;
    row.querySelector<HTMLInputElement>('input')!.click();
    await settle();
  };
  /** Escribe el monto de un tratamiento y sale del campo. */
  const pay = async (key: string, value: string) => {
    await type(`rp-amount-${key}`, value);
    root.querySelector(`#rp-amount-${key}`)!.dispatchEvent(new Event('blur'));
    await settle();
  };
  const note = (key: string) => root.querySelector(`#rp-note-${key}`)?.textContent?.trim();
  const total = () => root.querySelector('.rp__total')?.textContent;
  const lineNames = () =>
    [...root.querySelectorAll('.rp__line:not(.rp__line--all) .rp__line-name')].map((n) =>
      n.textContent!.replace(/\s+/g, ' ').trim(),
    );
  return {
    fixture, root, quotes, finances, paid, closed: () => closed,
    settle, button, type, toggle, pay, note, total, lineNames,
  };
}

describe('RegisterPaymentComponent', () => {
  it('lista lo que se debe tratamiento por tratamiento, sin elegir nada todavía (CLI-261)', async () => {
    const { root, settle, lineNames, toggle } = setup();
    await settle();

    expect(lineNames()).toEqual(['Resina · pieza 16', 'Conducto · piezas 21, 22']);
    expect(root.querySelector('.rp__total')?.textContent).toContain('Bs. 0.00');
    expect(root.querySelector('.rp__amount')).toBeNull();
    expect(root.querySelector('.rp__mode--active')?.textContent).toContain('Efectivo');

    await toggle('Todos');
    expect(root.querySelector('.rp__total')?.textContent).toContain('Bs. 500.00');
  });

  it('deja elegidos de entrada los tratamientos ya realizados con saldo, y el botón dice el monto', async () => {
    const { root, settle, button } = setup([
      line('a', 200, { treatmentName: 'Resina', performedAt: '2026-09-01' }),
      line('b', 300, { treatmentName: 'Conducto' }),
    ]);
    await settle();

    const checked = [...root.querySelectorAll<HTMLInputElement>('.rp__line:not(.rp__line--all) input[type=checkbox]')].map((i) => i.checked);
    expect(checked).toEqual([true, false]);
    expect(button('en efectivo').textContent).toContain('Registrar pago de Bs. 200.00 en efectivo');
  });

  describe('pagar solo una parte', () => {
    it('el monto empieza con todo lo que debe y, al bajarlo, dice cuánto queda debiendo', async () => {
      const { root, quotes, settle, button, toggle, pay, note, total } = setup();
      await settle();
      await toggle('Todos');

      expect(root.querySelector<HTMLInputElement>('#rp-amount-b')!.value).toBe('300.00');
      expect(note('b')).toBe('');

      await pay('b', '50,5');

      expect(root.querySelector<HTMLInputElement>('#rp-amount-b')!.value).toBe('50.50');
      expect(note('b')).toBe('Queda debiendo Bs. 249.50');
      expect(total()).toContain('Bs. 250.50');
      expect(button('en efectivo').textContent).toContain('Bs. 250.50');

      button('en efectivo').click();
      await settle();

      expect(quotes.addPayment).toHaveBeenCalledWith(
        'quote-1',
        expect.objectContaining({
          lines: [
            { key: 'a', amount: 200 },
            { key: 'b', amount: 50.5 },
          ],
        }),
      );
    });

    it('más de lo que debe se avisa mientras se escribe, y no deja cobrar', async () => {
      const { root, quotes, settle, button, toggle, type, note } = setup();
      await settle();
      await toggle('Resina');

      await type('rp-amount-a', '250');

      expect(note('a')).toBe('Debe Bs. 200.00: no se puede cobrar más.');
      const focus = vi.spyOn(root.querySelector<HTMLInputElement>('#rp-amount-a')!, 'focus');
      button('en efectivo').click();
      await settle();

      expect(quotes.addPayment).not.toHaveBeenCalled();
      expect(focus).toHaveBeenCalled();
    });

    it.each(['', '0', 'abc'])('con «%s» pide el monto recién al salir del campo', async (text) => {
      const { root, quotes, settle, button, toggle, type, pay, note } = setup();
      await settle();
      await toggle('Resina');

      await type('rp-amount-a', text);
      expect(note('a')).toBe('');

      await pay('a', text);
      expect(note('a')).toContain('Escribe cuánto paga');
      expect(root.querySelector('#rp-amount-a')!.getAttribute('aria-invalid')).toBe('true');

      button('en efectivo').click();
      await settle();
      expect(quotes.addPayment).not.toHaveBeenCalled();
    });

    it('al desmarcar un tratamiento, su monto vuelve a ser todo lo que debe', async () => {
      const { root, settle, toggle, pay } = setup();
      await settle();
      await toggle('Resina');
      await pay('a', '50');

      await toggle('Resina');
      await toggle('Resina');

      expect(root.querySelector<HTMLInputElement>('#rp-amount-a')!.value).toBe('200.00');

      await pay('a', '50');
      await toggle('Todos');
      await toggle('Todos');
      await toggle('Todos');

      expect(root.querySelector<HTMLInputElement>('#rp-amount-a')!.value).toBe('200.00');
    });

    it('si otro pago cambió el saldo, muestra lo que dice la API', async () => {
      const { root, quotes, settle, button, toggle } = setup();
      quotes.addPayment.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 422, error: { message: 'De Resina debe Bs 80.00' } })),
      );
      await settle();
      await toggle('Resina');

      button('en efectivo').click();
      await settle();

      expect(root.querySelector('.rp__error')?.textContent).toContain('De Resina debe Bs 80.00');
    });
  });

  describe('efectivo', () => {
    it('registra el pago de los tratamientos elegidos con notas y emite el presupuesto actualizado', async () => {
      const { root, quotes, paid, settle, button, type, toggle } = setup();
      await settle();
      await toggle('Resina');
      await type('rp-notes', '  primer pago ');

      expect(root.querySelector('.rp__total')?.textContent).toContain('Bs. 200.00');
      button('en efectivo').click();
      await settle();

      expect(quotes.addPayment).toHaveBeenCalledWith('quote-1', {
        lines: [{ key: 'a', amount: 200 }],
        paymentMethod: 'cash',
        notes: 'primer pago',
      });
      expect(paid).toEqual([UPDATED]);
    });

    it('sin ningún tratamiento elegido avisa y no llama al backend', async () => {
      const { root, quotes, settle, button } = setup();
      await settle();

      button('en efectivo').click();
      await settle();

      expect(quotes.addPayment).not.toHaveBeenCalled();
      expect(root.querySelector('.rp__error')?.textContent).toContain('Elige al menos un tratamiento');
    });

    it('si el backend falla, avisa', async () => {
      const { root, quotes, settle, button, toggle } = setup();
      quotes.addPayment.mockReturnValue(throwError(() => new Error('500')));
      await settle();
      await toggle('Resina');

      button('en efectivo').click();
      await settle();

      expect(root.querySelector('.rp__error')?.textContent).toContain('No se pudo registrar el pago');
    });
  });

  describe('QR BANECO', () => {
    async function withQr(fixtureSetup = setup()) {
      const s = fixtureSetup;
      await s.settle();
      s.button('QR BANECO').click();
      await s.settle();
      await s.toggle('Resina');
      s.button('Generar QR').click();
      await s.settle();
      return s;
    }

    it('genera el QR por los tratamientos elegidos y bloquea cambiar de método', async () => {
      const { root, finances, button } = await withQr();

      expect(finances.createQrCharge).toHaveBeenCalledWith('quote-1', [{ key: 'a', amount: 200 }]);
      expect(root.querySelector<HTMLImageElement>('.rp__qr-img')!.src).toContain('base64,QRDATA');
      expect(button('Efectivo').disabled).toBe(true);
    });

    it('junto al QR avisa al paciente que la clínica no realiza reembolsos (CLI-103)', async () => {
      const { root } = await withQr();

      expect(root.querySelector('.rp__no-refund')?.textContent).toContain('La clínica no realiza reembolsos');
    });

    it('verificar sin pago: avisa y no emite nada (sin polling)', async () => {
      const s = setup();
      s.finances.verifyQrCharge.mockReturnValue(of({ status: 'pending' }));
      const { root, paid, finances, button, settle } = await withQr(s);

      button('Verificar pago').click();
      await settle();

      expect(finances.verifyQrCharge).toHaveBeenCalledTimes(1);
      expect(root.querySelector('.rp__notice')?.textContent).toContain('Todavía no llegó el pago');
      expect(paid).toEqual([]);
    });

    it('verificar pagado: emite el presupuesto actualizado', async () => {
      const s = setup();
      s.finances.verifyQrCharge.mockReturnValue(of({ status: 'paid', quote: UPDATED }));
      const { paid, button, settle } = await withQr(s);

      button('Verificar pago').click();
      await settle();

      expect(paid).toEqual([UPDATED]);
    });

    it('verificar anulado: vuelve al formulario con aviso', async () => {
      const s = setup();
      s.finances.verifyQrCharge.mockReturnValue(of({ status: 'cancelled' }));
      const { root, button, settle } = await withQr(s);

      button('Verificar pago').click();
      await settle();

      expect(root.querySelector('.rp__qr')).toBeNull();
      expect(root.querySelector('.rp__notice')?.textContent).toContain('El QR fue anulado');
    });

    it('si verificar falla, avisa y deja el QR', async () => {
      const s = setup();
      s.finances.verifyQrCharge.mockReturnValue(throwError(() => new Error('503')));
      const { root, button, settle } = await withQr(s);

      button('Verificar pago').click();
      await settle();

      expect(root.querySelector('.rp__error')?.textContent).toContain('No se pudo consultar');
      expect(root.querySelector('.rp__qr')).not.toBeNull();
    });

    it('anular el QR vuelve al formulario', async () => {
      const { root, finances, button, settle } = await withQr();

      button('Anular QR').click();
      await settle();

      expect(finances.cancelQrCharge).toHaveBeenCalledWith('charge-1');
      expect(root.querySelector('.rp__qr')).toBeNull();
    });

    // CLI-220: anular nunca pierde un pago.
    it('si al anular resulta que ya estaba pagado, registra el pago en vez de anular', async () => {
      const s = setup();
      s.finances.cancelQrCharge.mockReturnValue(of({ status: 'paid', quote: UPDATED }));
      const { paid, button, settle } = await withQr(s);

      button('Anular QR').click();
      await settle();

      expect(paid).toEqual([UPDATED]);
    });

    it('si generar falla, avisa', async () => {
      const s = setup();
      s.finances.createQrCharge.mockReturnValue(throwError(() => new Error('503')));
      const { root } = await withQr(s);

      expect(root.querySelector('.rp__error')?.textContent).toContain('No se pudo generar el QR');
    });
  });

  it('cerrar emite closed', async () => {
    const { root, closed, settle } = setup();
    await settle();

    root.querySelector<HTMLButtonElement>('.rp__close')!.click();

    expect(closed()).toBe(1);
  });
});
