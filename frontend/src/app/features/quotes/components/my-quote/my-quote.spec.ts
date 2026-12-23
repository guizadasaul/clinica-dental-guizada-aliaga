import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { HttpErrorResponse } from '@angular/common/http';
import { NEVER, of, throwError, type Observable } from 'rxjs';
import { MyQuoteComponent } from './my-quote';
import { ReceiptDialogComponent } from '../../../receipts/components/receipt-dialog/receipt-dialog';
import { provideReceiptDialogFakes } from '../../../receipts/testing/receipt-dialog.fakes';
import { QuotesService } from '../../services/quotes.service';
import type { Payment, Quote, QuoteLine } from '../../models/quote.model';
import type { QrCharge } from '../../../finances/models/finance.model';

function line(key: string, total: number, pending = total, extra: Partial<QuoteLine> = {}): QuoteLine {
  return { key, treatmentName: `Tratamiento ${key}`, toothNumbers: [], total, paid: total - pending, pending, performedAt: null, ...extra };
}

function pay(id: string, amount: number, paymentDate: string, extra: Partial<Payment> = {}): Payment {
  return {
    id,
    quoteId: 'quote-1',
    amount,
    paymentMethod: 'cash',
    receiptNumber: `REC-${id}`,
    paymentDate,
    notes: null,
    createdAt: paymentDate,
    covered: [],
    ...extra,
  };
}

function quote(overrides: Partial<Quote> = {}): Quote {
  return {
    id: 'quote-1',
    patientId: 'patient-1',
    totalAmount: 700,
    totalPaid: 0,
    balance: 700,
    status: 'pending',
    notes: null,
    createdAt: '2026-09-27T12:00:00Z',
    updatedAt: '2026-09-27T12:00:00Z',
    sharedAt: '2026-09-27T12:00:00Z',
    items: [],
    payments: [],
    lines: [
      line('conducto', 300, 300, { treatmentName: 'Tratamiento de conducto', toothNumbers: [36] }),
      line('gingi', 400, 400, { treatmentName: 'Gingivectomía superior' }),
    ],
    ...overrides,
  };
}

function charge(overrides: Partial<QrCharge> = {}): QrCharge {
  return {
    chargeId: 'charge-1',
    quoteId: 'quote-1',
    amount: 700,
    qrImageBase64: 'QRDATA',
    status: 'pending',
    lines: [
      { lineKey: 'conducto', amount: 300 },
      { lineKey: 'gingi', amount: 400 },
    ],
    ...overrides,
  };
}

function setup(response: Observable<Quote[]>, pending: Observable<QrCharge | null> = of(null)) {
  const service = {
    getMine: vi.fn(() => response),
    getMyPendingQrCharge: vi.fn(() => pending),
    createMyQrCharge: vi.fn(() => of(charge())),
    verifyMyQrCharge: vi.fn(() => of({ status: 'pending' })),
    cancelMyQrCharge: vi.fn(() => of({ status: 'cancelled' })),
  };
  TestBed.configureTestingModule({
    imports: [MyQuoteComponent],
    providers: [{ provide: QuotesService, useValue: service }, provideReceiptDialogFakes()],
  });
  const fixture = TestBed.createComponent(MyQuoteComponent);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, service };
}

async function settle(fixture: ComponentFixture<MyQuoteComponent>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

function button(root: HTMLElement, label: string): HTMLButtonElement {
  return [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes(label))!;
}

const lineRows = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.mq__line:not(.mq__line--all)')];

describe('MyQuoteComponent', () => {
  it('mientras carga lo dice', () => {
    expect(setup(NEVER).root.textContent).toContain('Cargando tus pagos');
  });

  it('sin presupuestos compartidos muestra el estado vacío', () => {
    expect(setup(of([])).root.textContent).toContain('Tu doctor todavía no compartió un presupuesto');
  });

  it('si falla, avisa', () => {
    expect(setup(throwError(() => new Error('500'))).root.textContent).toContain('No pudimos cargar tus pagos');
  });

  it('se llama "Pagos", como en el menú', () => {
    expect(setup(of([])).root.querySelector('h1')?.textContent).toContain('Pagos');
  });

  it('muestra cada tratamiento con piezas y lo pendiente que calcula el backend; lo pagado no se elige', () => {
    const { root } = setup(
      of([quote({ totalPaid: 300, balance: 400, lines: [line('conducto', 300, 0, { toothNumbers: [36] }), line('gingi', 400)] })]),
    );
    const rows = lineRows(root);

    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('.mq__teeth')?.textContent).toContain('pieza 36');
    expect(rows[0].querySelector('.mq__paid')?.textContent).toBe('Pagado');
    expect(rows[0].querySelector('input[type=checkbox]')).toBeNull();
    expect(rows[1].querySelector('.mq__line-amount strong')?.textContent?.trim()).toBe('Bs. 400,00');
    // Toda la fila es la etiqueta de su casilla: se toca en cualquier parte.
    expect(rows[1].tagName).toBe('LABEL');
    expect(root.querySelector('.mq__card--balance')?.textContent).toContain('Bs. 400,00');
  });

  // CLI-229: el presupuesto es el plan del doctor; el paciente ve qué ya se hizo.
  it('cada tratamiento dice si ya se realizó (con fecha) o si falta', () => {
    const { root } = setup(
      of([
        quote({
          lines: [
            line('corona', 950, 950, { performedAt: '2026-04-22T00:00:00.000Z' }),
            line('limpieza', 350),
          ],
        }),
      ]),
    );
    const status = lineRows(root).map((r) => r.querySelector('.mq__status')?.textContent?.trim());

    expect(status).toEqual(['Realizado el 22/04/2026', 'Por realizar']);
    // Se puede pagar aunque todavía no se haya realizado.
    expect(lineRows(root).filter((r) => r.querySelector('input[type=checkbox]'))).toHaveLength(2);
  });

  it('muestra los pagos del más reciente al más antiguo con lo que cubrió cada uno', () => {
    const { root } = setup(
      of([
        quote({
          payments: [
            pay('p1', 300, '2026-09-20T15:00:00Z', {
              covered: [{ lineKey: 'conducto', treatmentName: 'Tratamiento de conducto', amount: 300 }],
            }),
            pay('p2', 50, '2026-09-28T15:00:00Z', { paymentMethod: 'qr_baneco', notes: 'Pago con QR' }),
          ],
        }),
      ]),
    );
    const payments = root.querySelectorAll('.mq__payment');

    expect([...payments[0].querySelectorAll('.mq__payment-main > *')].map((c) => c.textContent?.trim())).toEqual([
      '28/09/2026',
      'QR BANECO · Recibo REC-p2',
    ]);
    expect(payments[0].querySelector('.mq__payment-amount')?.textContent).toBe('Bs. 50,00');
    const details = root.querySelectorAll('.mq__payment-detail');
    expect(details[0].querySelector('.mq__notes')?.textContent).toContain('Pago con QR');
    expect(details[1].querySelector('.mq__covered')?.textContent).toContain('Tratamiento de conducto (Bs. 300,00)');
  });

  it('"Ver recibo" abre el suyo de ese pago', () => {
    const { root, fixture } = setup(of([quote({ payments: [pay('p1', 300, '2026-09-20T15:00:00Z')] })]));
    const dialog = () =>
      fixture.debugElement.query(By.directive(ReceiptDialogComponent))?.componentInstance as ReceiptDialogComponent | undefined;
    expect(dialog()).toBeUndefined();

    root.querySelector<HTMLButtonElement>('[aria-label="Ver recibo REC-p1"]')!.click();
    fixture.detectChanges();
    expect(dialog()!.paymentId()).toBe('p1');
    expect(dialog()!.mine()).toBe(true);

    dialog()!.closed.emit();
    fixture.detectChanges();
    expect(dialog()).toBeUndefined();
  });

  it('las tarjetas suman todos los presupuestos y cada uno lleva su fecha', () => {
    const { root } = setup(
      of([
        quote({ id: 'q1', totalPaid: 700, balance: 0, lines: [line('a', 700, 0)] }),
        quote({ id: 'q2', totalAmount: 300, balance: 300, createdAt: '2026-10-01T15:00:00Z', lines: [line('b', 300)] }),
      ]),
    );

    expect([...root.querySelectorAll('.mq__card-value')].map((v) => v.textContent)).toEqual([
      'Bs. 1.000,00',
      'Bs. 700,00',
      'Bs. 300,00',
    ]);
    expect([...root.querySelectorAll('.mq__quote .section-title')].map((t) => t.textContent)).toEqual([
      'Presupuesto del 27/09/2026',
      'Presupuesto del 01/10/2026',
    ]);
  });

  it('pagina los tratamientos de a 10', async () => {
    const lines = Array.from({ length: 13 }, (_, i) => line(`l${i + 1}`, 100));
    const { fixture, root } = setup(of([quote({ totalAmount: 1300, balance: 1300, lines })]));
    const names = () => lineRows(root).map((r) => r.querySelector('.mq__line-name')?.firstChild?.textContent?.trim());

    expect(names()).toHaveLength(10);
    root.querySelector<HTMLButtonElement>('button[aria-label="Página siguiente"]')!.click();
    await settle(fixture);
    expect(names()).toEqual(['Tratamiento l11', 'Tratamiento l12', 'Tratamiento l13']);
  });

  describe('pago con QR (CLI-219)', () => {
    function check(root: HTMLElement, index: number): void {
      lineRows(root)[index].querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    }

    it('tocar "Pagar" mientras se revisa si había un QR viejo no cierra el QR nuevo', async () => {
      const { fixture, root } = setup(of([quote()]));
      // Sin esperar a que termine la revisión inicial.
      button(root, 'con QR').click();
      await settle(fixture);
      await settle(fixture);

      expect(root.querySelector('.qr-modal')).not.toBeNull();
    });

    it('lo que debe ya está elegido y el botón dice cuánto va a pagar', () => {
      const { root } = setup(of([quote()]));

      expect(lineRows(root).map((r) => r.querySelector<HTMLInputElement>('input')!.checked)).toEqual([true, true]);
      expect(root.querySelector('.mq__paybar')?.textContent).toContain('2 tratamientos');
      expect(button(root, 'con QR').textContent).toContain('Pagar Bs. 700,00 con QR');
    });

    it('al cambiar la elección cambia el total, y genera el QR con esas líneas', async () => {
      const { fixture, root, service } = setup(of([quote()]));

      check(root, 0);
      await settle(fixture);
      expect(root.querySelector('.mq__paybar')?.textContent).toContain('1 tratamiento');
      button(root, 'con QR').click();
      await settle(fixture);

      expect(service.createMyQrCharge).toHaveBeenCalledWith('quote-1', ['gingi']);
      const modal = root.querySelector('.qr-modal')!;
      expect(modal.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,QRDATA');
      expect(modal.querySelector('.qr-modal__amount')?.textContent).toContain('Bs. 700,00');
      expect(modal.querySelector('.qr-modal__lines')?.textContent).toContain('Gingivectomía superior');
    });

    it('"Todo lo que debo" desmarca todo y otra vez lo marca', async () => {
      const { fixture, root } = setup(of([quote()]));
      const all = root.querySelector<HTMLInputElement>('.mq__line--all input')!;

      all.click();
      await settle(fixture);
      expect(root.querySelector('.mq__paybar')).toBeNull();
      all.click();
      await settle(fixture);
      expect(root.querySelector('.mq__paybar')?.textContent).toContain('2 tratamientos');
    });

    it('verificar: pendiente lo avisa; pagado cierra, avisa y recarga', async () => {
      const { fixture, root, service } = setup(of([quote()]));
      button(root, 'con QR').click();
      await settle(fixture);

      button(root, 'Ya pagué, verificar').click();
      await settle(fixture);
      expect(root.querySelector('.qr-modal__message')?.textContent).toContain('Todavía no recibimos el pago');

      service.verifyMyQrCharge.mockReturnValue(of({ status: 'paid', quote: quote() }));
      button(root, 'Ya pagué, verificar').click();
      await settle(fixture);

      expect(service.verifyMyQrCharge).toHaveBeenCalledWith('charge-1');
      expect(root.querySelector('.qr-modal')).toBeNull();
      expect(root.querySelector('.mq__success')?.textContent).toContain('¡Pago confirmado!');
      expect(service.getMine).toHaveBeenCalledTimes(2);
    });

    it('el QR se puede descargar para abrirlo en la app del banco del mismo celular', async () => {
      const { fixture, root } = setup(of([quote()]));
      button(root, 'con QR').click();
      await settle(fixture);

      const download = root.querySelector<HTMLAnchorElement>('.qr-modal a[download]')!;
      expect(download.textContent).toContain('Descargar QR');
      expect(download.getAttribute('href')).toBe('data:image/png;base64,QRDATA');
      // Sin Web Share (escritorio) no se ofrece "Compartir".
      expect(button(root, 'Compartir')).toBeUndefined();
    });

    it('donde el navegador puede compartir una imagen, ofrece "Compartir"', async () => {
      const share = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
      Object.defineProperty(navigator, 'share', { value: share, configurable: true });
      try {
        const { fixture, root } = setup(of([quote()]));
        button(root, 'con QR').click();
        await settle(fixture);

        button(root, 'Compartir').click();
        await settle(fixture);

        const [[data]] = share.mock.calls as [[{ files: File[] }]];
        expect(data.files[0].name).toBe('qr-pago-clinica-guizada-aliaga.png');
        expect(data.files[0].type).toBe('image/png');
      } finally {
        Reflect.deleteProperty(navigator, 'canShare');
        Reflect.deleteProperty(navigator, 'share');
      }
    });

    // CLI-220: un QR que quedó vivo se verifica solo al entrar.
    describe('al entrar con un QR sin pagar', () => {
      it('si ya se pagó, lo confirma sin que presione verificar', async () => {
        const { fixture, root, service } = setup(of([quote()]), of(charge()));
        service.verifyMyQrCharge.mockReturnValue(of({ status: 'paid', quote: quote() }));
        await settle(fixture);
        await settle(fixture);

        expect(service.verifyMyQrCharge).toHaveBeenCalledWith('charge-1');
        expect(root.querySelector('.mq__success')?.textContent).toContain('¡Pago confirmado!');
        expect(root.querySelector('.qr-modal')).toBeNull();
      });

      it('si sigue sin pagar, no tapa la pantalla: avisa arriba y "Ver QR" lo abre', async () => {
        const { fixture, root } = setup(of([quote()]), of(charge()));
        await settle(fixture);
        await settle(fixture);

        expect(root.querySelector('.qr-modal')).toBeNull();
        expect(root.querySelector('.mq__pending-qr')?.textContent).toContain('Tienes un QR de Bs. 700,00 sin pagar');
        button(root, 'Ver QR').click();
        await settle(fixture);
        expect(root.querySelector('.qr-modal__amount')?.textContent).toContain('Bs. 700,00');
      });

      it('si BANECO lo anuló, no muestra nada', async () => {
        const { fixture, root, service } = setup(of([quote()]), of(charge()));
        service.verifyMyQrCharge.mockReturnValue(of({ status: 'cancelled' }));
        await settle(fixture);
        await settle(fixture);

        expect(root.querySelector('.qr-modal')).toBeNull();
        expect(root.querySelector('.mq__pending-qr')).toBeNull();
      });
    });

    describe('cerrar la hoja no anula el QR', () => {
      async function withOpenQr() {
        const ctx = setup(of([quote()]));
        button(ctx.root, 'con QR').click();
        await settle(ctx.fixture);
        return ctx;
      }

      it('la X la cierra y el QR sigue vigente, con el aviso para volver a abrirlo', async () => {
        const { fixture, root, service } = await withOpenQr();

        root.querySelector<HTMLButtonElement>('.qr-modal__close')!.click();
        await settle(fixture);

        expect(service.cancelMyQrCharge).not.toHaveBeenCalled();
        expect(root.querySelector('.qr-modal')).toBeNull();
        expect(root.querySelector('.mq__pending-qr')).not.toBeNull();
        button(root, 'Ver QR').click();
        await settle(fixture);
        expect(root.querySelector('.qr-modal')).not.toBeNull();
      });

      it('tocar el fondo también la cierra; tocar dentro del panel no', async () => {
        const { fixture, root, service } = await withOpenQr();

        root.querySelector<HTMLElement>('.qr-modal__panel')!.click();
        await settle(fixture);
        expect(root.querySelector('.qr-modal')).not.toBeNull();

        root.querySelector<HTMLElement>('.qr-modal')!.click();
        await settle(fixture);
        expect(root.querySelector('.qr-modal')).toBeNull();
        expect(service.cancelMyQrCharge).not.toHaveBeenCalled();
      });

      it('"Anular QR" sí lo anula y lo avisa', async () => {
        const { fixture, root, service } = await withOpenQr();

        button(root, 'Anular QR').click();
        await settle(fixture);

        expect(service.cancelMyQrCharge).toHaveBeenCalledWith('charge-1');
        expect(root.querySelector('.mq__success')?.textContent).toContain('Anulaste el QR');
        expect(root.querySelector('.mq__pending-qr')).toBeNull();
      });

      it('si al anular resulta que ya había pagado, confirma el pago en vez de anular', async () => {
        const { fixture, root, service } = await withOpenQr();
        service.cancelMyQrCharge.mockReturnValue(of({ status: 'paid', quote: quote() }));

        button(root, 'Anular QR').click();
        await settle(fixture);

        expect(root.querySelector('.mq__success')?.textContent).toContain('¡Pago confirmado!');
        expect(service.getMine).toHaveBeenCalledTimes(2);
      });

      it('si no se pudo anular, el QR sigue abierto y lo dice', async () => {
        const { fixture, root, service } = await withOpenQr();
        service.cancelMyQrCharge.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 503 })));

        button(root, 'Anular QR').click();
        await settle(fixture);

        expect(root.querySelector('.qr-modal')).not.toBeNull();
        expect(root.querySelector('.qr-modal__message')?.textContent).toContain('No pudimos anular el QR');
      });
    });

    it('si ya tenía un QR pendiente (409), le muestra ese', async () => {
      const { fixture, root, service } = setup(of([quote()]));
      service.createMyQrCharge.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409 })));
      service.getMyPendingQrCharge.mockReturnValue(of(charge({ amount: 300 })));

      button(root, 'con QR').click();
      await settle(fixture);
      // Pide el QR pendiente después del 409: una espera más.
      await settle(fixture);

      expect(root.querySelector('.qr-modal__message')?.textContent).toContain('Ya tenías un QR sin pagar');
      expect(root.querySelector('.qr-modal__amount')?.textContent).toContain('Bs. 300,00');
    });

    it('si falla al generar, lo dice', async () => {
      const { fixture, root, service } = setup(of([quote()]));
      service.createMyQrCharge.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 502 })));

      button(root, 'con QR').click();
      await settle(fixture);

      expect(root.querySelector('.mq__error')?.textContent).toContain('No pudimos generar el QR');
      expect(root.querySelector('.qr-modal')).toBeNull();
    });
  });
});
