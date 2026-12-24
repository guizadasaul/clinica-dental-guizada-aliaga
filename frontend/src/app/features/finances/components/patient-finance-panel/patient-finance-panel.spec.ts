import { Component, input, output } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { PatientFinancePanelComponent } from './patient-finance-panel';
import { ChatActionEvents } from '../../../chatbot/services/chat-action-events.service';
import { RegisterPaymentComponent } from '../register-payment/register-payment';
import { FinancesService } from '../../services/finances.service';
import { ReceiptDialogComponent } from '../../../receipts/components/receipt-dialog/receipt-dialog';
import type { PatientFinanceDetail } from '../../models/finance.model';
import type { Payment, Quote, QuoteLine } from '../../../quotes/models/quote.model';

@Component({ selector: 'app-register-payment', standalone: true, template: 'panel' })
class RegisterPaymentStub {
  readonly quoteId = input<string>('');
  readonly lines = input<QuoteLine[]>([]);
  readonly paid = output<Quote>();
  readonly closed = output<void>();
}

@Component({ selector: 'app-receipt-dialog', standalone: true, template: 'recibo' })
class ReceiptDialogStub {
  readonly paymentId = input.required<string>();
  readonly printOnOpen = input(false);
  readonly closed = output<void>();
}

function newPayment(amount: number): Payment {
  return {
    id: 'pay-now',
    quoteId: 'quote-1',
    amount,
    paymentMethod: 'cash',
    receiptNumber: 'REC-000003',
    paymentDate: '2026-10-01T12:00:00Z',
    notes: null,
    createdAt: '2026-10-01T12:00:00Z',
    covered: [],
  };
}

function quote(overrides: Partial<Quote> = {}): Quote {
  return {
    id: 'quote-1',
    patientId: 'p1',
    totalAmount: 700,
    totalPaid: 200,
    balance: 500,
    status: 'partially_paid',
    notes: null,
    createdAt: '2026-09-27T12:00:00Z',
    updatedAt: '2026-09-27T12:00:00Z',
    sharedAt: null,
    items: [
      {
        id: 'i1',
        quoteId: 'quote-1',
        treatmentId: 't1',
        treatmentName: 'Tratamiento de conducto',
        toothNumber: 36,
        applicationGroupId: null,
        unitPrice: 700,
        quantity: 1,
        subtotal: 700,
        currency: 'BOB',
        exchangeRate: null,
        procedureId: 'proc-1',
        performedAt: '2026-04-22',
      },
    ],
    payments: [
      {
        id: 'pay-old',
        quoteId: 'quote-1',
        amount: 50,
        paymentMethod: 'efectivo',
        receiptNumber: 'REC-000001',
        paymentDate: '2026-09-01T12:00:00Z',
        notes: null,
        createdAt: '2026-09-01T12:00:00Z',
        covered: [],
      },
      {
        id: 'pay-new',
        quoteId: 'quote-1',
        amount: 150,
        paymentMethod: 'qr_baneco',
        receiptNumber: 'REC-000002',
        paymentDate: '2026-09-20T12:00:00Z',
        notes: null,
        createdAt: '2026-09-20T12:00:00Z',
        covered: [{ lineKey: 'i1', treatmentName: 'Tratamiento de conducto', amount: 150 }],
      },
    ],
    lines: [
      {
        key: 'i1',
        treatmentName: 'Tratamiento de conducto',
        toothNumbers: [36],
        total: 700,
        paid: 200,
        pending: 500,
        performedAt: '2026-04-22',
      },
      {
        key: 'i2',
        treatmentName: 'Limpieza',
        toothNumbers: [],
        total: 100,
        paid: 100,
        pending: 0,
        performedAt: null,
      },
    ],
    ...overrides,
  };
}

const DETAIL: PatientFinanceDetail = { patientId: 'p1', patientName: 'Ana Pérez', quotes: [quote()] };

function setup(detail = of(DETAIL), options: { showHeader?: boolean } = {}) {
  const finances = { getPatientDetail: vi.fn().mockReturnValue(detail) };
  TestBed.configureTestingModule({
    imports: [PatientFinancePanelComponent],
    providers: [provideRouter([]), { provide: FinancesService, useValue: finances }],
  });
  TestBed.overrideComponent(PatientFinancePanelComponent, {
    remove: { imports: [RegisterPaymentComponent, ReceiptDialogComponent] },
    add: { imports: [RegisterPaymentStub, ReceiptDialogStub] },
  });
  const fixture = TestBed.createComponent(PatientFinancePanelComponent);
  fixture.componentRef.setInput('patientId', 'p1');
  fixture.componentRef.setInput('showHeader', options.showHeader ?? false);
  const paid: number[] = [];
  const balances: number[] = [];
  fixture.componentInstance.paid.subscribe(() => paid.push(1));
  fixture.componentInstance.balanceChange.subscribe((b) => balances.push(b));
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const panel = () =>
    fixture.debugElement.query(By.directive(RegisterPaymentStub))?.componentInstance as RegisterPaymentStub | undefined;
  const receipt = () =>
    fixture.debugElement.query(By.directive(ReceiptDialogStub))?.componentInstance as ReceiptDialogStub | undefined;
  const notice = () => root.querySelector('.fin__registered')?.textContent?.replace(/\s+/g, ' ');
  return { fixture, root, finances, paid, balances, panel, receipt, notice };
}

describe('PatientFinancePanelComponent', () => {
  it('muestra totales, tratamientos y pagos (el más nuevo primero)', () => {
    const { root, finances, balances } = setup();

    expect(finances.getPatientDetail).toHaveBeenCalledWith('p1');
    expect(root.querySelector('.fin__card--balance')?.textContent).toContain('Bs. 500.00');
    expect(root.querySelector('.fin__line')?.textContent).toContain('pieza 36');
    // CLI-228: si ya se realizó.
    expect(root.querySelector('.fin__line-status')?.textContent).toContain('Realizado el 22/04/2026');
    const payments = [...root.querySelectorAll('.fin__payment')].map((p) => p.textContent!.replace(/\s+/g, ' '));
    expect(payments[0]).toContain('QR BANECO');
    // CLI-262: debajo del pago, a qué tratamiento se aplicó.
    expect(payments[0]).toContain('Cubrió: Tratamiento de conducto (Bs. 150.00)');
    expect(payments[1]).toContain('efectivo');
    // La ficha muestra el saldo arriba.
    expect(balances).toEqual([500]);
  });

  it('cada tratamiento muestra lo pagado y lo que falta (CLI-262)', () => {
    const { root } = setup();

    const lines = [...root.querySelectorAll('.fin__line')].map((l) => l.textContent!.replace(/\s+/g, ' '));
    expect(lines[0]).toContain('Pagó Bs. 200.00 · debe Bs. 500.00');
    expect(lines[1]).toContain('Pagado');
  });

  it('en Finanzas lleva el nombre y un enlace a la ficha', () => {
    const { root } = setup(of(DETAIL), { showHeader: true });

    expect(root.querySelector('.fin__name')?.textContent).toContain('Ana Pérez');
    expect(root.querySelector('.fin__record-link')?.getAttribute('href')).toBe('/dashboard/pacientes/p1');
  });

  it('si el detalle falla, avisa y deja reintentar', () => {
    const { root, finances, fixture } = setup(throwError(() => new Error('500')));

    expect(root.textContent).toContain('No se pudo cargar lo que debe este paciente');
    finances.getPatientDetail.mockReturnValue(of(DETAIL));
    root.querySelector<HTMLButtonElement>('.fin__retry')!.click();
    fixture.detectChanges();
    expect(root.querySelector('.fin__card--balance')).not.toBeNull();
  });

  it('paciente sin presupuesto', () => {
    const { root } = setup(of({ ...DETAIL, quotes: [] }));

    expect(root.textContent).toContain('no tiene presupuesto');
  });

  it('"Cobrar" abre el registro; al pagar actualiza el detalle, avisa y lo dice afuera', () => {
    const { fixture, root, paid, notice, panel } = setup();

    root.querySelector<HTMLButtonElement>('.fin__pay-btn')!.click();
    fixture.detectChanges();
    expect(panel()!.lines().map((l) => l.key)).toEqual(['i1', 'i2']);

    panel()!.paid.emit(
      quote({
        totalPaid: 700,
        balance: 0,
        status: 'paid',
        payments: [...quote().payments, newPayment(500)],
      }),
    );
    fixture.detectChanges();

    expect(root.querySelector('app-register-payment')).toBeNull();
    expect(notice()).toContain('Pago de Bs. 500.00 registrado. Recibo REC-000003, guardado.');
    expect(root.textContent).toContain('Está al día: no debe nada.');
    expect(paid).toHaveLength(1);
  });

  it('"Cobrar" desde la ficha abre el registro directo si hay un solo presupuesto con saldo', () => {
    const { fixture, panel } = setup();

    fixture.componentInstance.startPaying();
    fixture.detectChanges();

    expect(panel()?.quoteId()).toBe('quote-1');
  });

  it('"Imprimir recibo" queda a la vista tras cobrar y abre la impresión del pago nuevo', () => {
    const { fixture, root, panel, receipt, notice } = setup();
    root.querySelector<HTMLButtonElement>('.fin__pay-btn')!.click();
    fixture.detectChanges();
    panel()!.paid.emit(
      quote({ totalPaid: 400, balance: 300, payments: [newPayment(200), ...quote().payments] }),
    );
    fixture.detectChanges();

    root.querySelector<HTMLButtonElement>('.fin__registered button')!.click();
    fixture.detectChanges();
    expect(receipt()!.paymentId()).toBe('pay-now');
    expect(receipt()!.printOnOpen()).toBe(true);

    receipt()!.closed.emit();
    fixture.detectChanges();
    expect(receipt()).toBeUndefined();
    expect(notice()).toContain('Imprimir recibo');

    // El próximo cobro lo reemplaza.
    fixture.componentInstance.startPaying();
    fixture.detectChanges();
    expect(notice()).toBeUndefined();
  });

  it('"Ver recibo" abre el de cada pago, sin imprimirlo', () => {
    const { fixture, root, receipt } = setup();

    root.querySelector<HTMLButtonElement>('[aria-label="Ver recibo REC-000001"]')!.click();
    fixture.detectChanges();

    expect(receipt()!.paymentId()).toBe('pay-old');
    expect(receipt()!.printOnOpen()).toBe(false);
  });

  it('cerrar el registro vuelve al botón', () => {
    const { fixture, root, panel } = setup();
    root.querySelector<HTMLButtonElement>('.fin__pay-btn')!.click();
    fixture.detectChanges();

    panel()!.closed.emit();
    fixture.detectChanges();

    expect(root.querySelector('.fin__pay-btn')).not.toBeNull();
  });

  // CLI-265: pagado uno, lo siguiente que se registra va a un presupuesto nuevo.
  describe('con un presupuesto pagado y uno nuevo', () => {
    const paidQuote = quote({ totalPaid: 700, balance: 0, status: 'paid' });
    const freshQuote = quote({
      id: 'quote-2',
      totalAmount: 300,
      totalPaid: 0,
      balance: 300,
      status: 'pending',
      createdAt: '2026-10-10T12:00:00Z',
      payments: [],
      lines: [
        { key: 'i3', treatmentName: 'Resina', toothNumbers: [16], total: 300, paid: 0, pending: 300, performedAt: '2026-10-10' },
      ],
    });

    it('muestra los tratamientos y los pagos de los dos, y los totales sumados', () => {
      const { root, fixture } = setup(of({ ...DETAIL, quotes: [freshQuote, paidQuote] }));
      fixture.detectChanges();

      const lines = [...root.querySelectorAll('.fin__line')].map((l) => l.textContent!);
      expect(lines).toHaveLength(3);
      expect(lines[0]).toContain('Resina');
      expect(lines[1]).toContain('Tratamiento de conducto');
      expect(root.querySelectorAll('.fin__payment')).toHaveLength(2);
      expect(root.querySelector('.fin__card--balance')?.textContent).toContain('Bs. 300.00');
      expect(root.querySelectorAll('.fin__pay-btn')).toHaveLength(1);
    });

    it('el pago se registra sobre el que tiene saldo y no pisa al otro', () => {
      const { root, fixture, notice, panel } = setup(of({ ...DETAIL, quotes: [freshQuote, paidQuote] }));
      root.querySelector<HTMLButtonElement>('.fin__pay-btn')!.click();
      fixture.detectChanges();
      expect(panel()!.quoteId()).toBe('quote-2');
      expect(panel()!.lines().map((l) => l.key)).toEqual(['i3']);

      panel()!.paid.emit({
        ...freshQuote,
        totalPaid: 300,
        balance: 0,
        status: 'paid',
        payments: [newPayment(300)],
      });
      fixture.detectChanges();

      expect(notice()).toContain('Pago de Bs. 300.00 registrado.');
      expect(root.querySelectorAll('.fin__line')).toHaveLength(3);
      expect(root.querySelector('.fin__card--balance')?.textContent).toContain('Bs. 0.00');
    });

    it('con dos presupuestos con saldo, un botón por cada uno (y "Cobrar" desde afuera no adivina)', () => {
      const { root, fixture, panel } = setup(of({ ...DETAIL, quotes: [freshQuote, quote()] }));

      const buttons = [...root.querySelectorAll('.fin__pay-btn')].map((b) => b.textContent!);
      expect(buttons).toHaveLength(2);
      expect(buttons[0]).toContain('presupuesto del 10/10/2026');
      fixture.componentInstance.startPaying();
      fixture.detectChanges();
      expect(panel()).toBeUndefined();
    });
  });

  describe('cuando el asistente cambia algo desde el chat', () => {
    /** Lo mismo, después de que el asistente cobró Bs. 200 con QR. */
    const AFTER: PatientFinanceDetail = {
      ...DETAIL,
      quotes: [quote({ totalPaid: 400, balance: 300 })],
    };
    const assistant = (kind: string) => TestBed.inject(ChatActionEvents).notifySettled(kind);
    const balanceCard = (root: HTMLElement) =>
      root.querySelector('.fin__card--balance')?.textContent?.replace(/\s+/g, ' ');

    it.each(['qr_charge_paid', 'qr_charge_create', 'treatment_record', 'quote_item_add'])(
      '%s: trae lo de ahora sin pasar por «cargando»',
      (kind) => {
        const { fixture, root, finances, balances } = setup();
        const reading = new Subject<PatientFinanceDetail>();
        finances.getPatientDetail.mockReturnValue(reading);

        assistant(kind);
        fixture.detectChanges();

        // Mientras llega la respuesta sigue a la vista lo que había.
        expect(finances.getPatientDetail).toHaveBeenCalledTimes(2);
        expect(balanceCard(root)).toContain('Bs. 500.00');

        reading.next(AFTER);
        fixture.detectChanges();

        expect(balanceCard(root)).toContain('Bs. 300.00');
        expect(balances).toEqual([500, 300]);
      },
    );

    it('lo que no cambia la cuenta (una cita) no vuelve a pedir nada', () => {
      const { finances } = setup();

      assistant('appointment_create');

      expect(finances.getPatientDetail).toHaveBeenCalledTimes(1);
    });

    it('el recibo abierto sigue abierto', () => {
      const { fixture, root, finances, receipt } = setup();
      root.querySelector<HTMLButtonElement>('[aria-label="Ver recibo REC-000001"]')!.click();
      fixture.detectChanges();
      const open = receipt()!.paymentId();
      finances.getPatientDetail.mockReturnValue(of(AFTER));

      assistant('qr_charge_paid');
      fixture.detectChanges();

      expect(receipt()?.paymentId()).toBe(open);
    });

    it('si la actualización falla, queda lo que se veía', () => {
      const { fixture, root, finances } = setup();
      finances.getPatientDetail.mockReturnValue(throwError(() => new Error('500')));

      assistant('treatment_record');
      fixture.detectChanges();

      expect(balanceCard(root)).toContain('Bs. 500.00');
      expect(root.querySelector('.fin__retry')).toBeNull();
    });

    it('con el registro de pago abierto no le cambia la lista a quien está cobrando; se actualiza al cerrarlo', () => {
      const { fixture, root, finances, panel } = setup();
      root.querySelector<HTMLButtonElement>('.fin__pay-btn')!.click();
      fixture.detectChanges();
      const lines = panel()!.lines();
      finances.getPatientDetail.mockReturnValue(of(AFTER));

      assistant('quote_item_add');
      assistant('treatment_record');
      fixture.detectChanges();

      expect(finances.getPatientDetail).toHaveBeenCalledTimes(1);
      expect(panel()!.lines()).toBe(lines);

      panel()!.closed.emit();
      fixture.detectChanges();

      expect(finances.getPatientDetail).toHaveBeenCalledTimes(2);
      expect(balanceCard(root)).toContain('Bs. 300.00');
    });

    it('si el pago se registra con una actualización pendiente, después trae lo de ahora y el aviso sigue', () => {
      const { fixture, root, finances, panel, notice } = setup();
      root.querySelector<HTMLButtonElement>('.fin__pay-btn')!.click();
      fixture.detectChanges();
      assistant('quote_item_add');
      const settled: PatientFinanceDetail = {
        ...DETAIL,
        quotes: [
          quote({
            totalAmount: 900,
            totalPaid: 700,
            balance: 200,
            payments: [...quote().payments, newPayment(500)],
          }),
        ],
      };
      finances.getPatientDetail.mockReturnValue(of(settled));

      panel()!.paid.emit(
        quote({
          totalPaid: 700,
          balance: 0,
          status: 'paid',
          payments: [...quote().payments, newPayment(500)],
        }),
      );
      fixture.detectChanges();

      expect(finances.getPatientDetail).toHaveBeenCalledTimes(2);
      expect(notice()).toContain('Pago de Bs. 500.00 registrado.');
      // Lo que el asistente agregó mientras tanto ya se ve: quedan Bs. 200.
      expect(balanceCard(root)).toContain('Bs. 200.00');
    });

    it('sin nada pendiente, cerrar el registro no vuelve a pedir nada', () => {
      const { fixture, root, finances, panel } = setup();
      root.querySelector<HTMLButtonElement>('.fin__pay-btn')!.click();
      fixture.detectChanges();

      panel()!.closed.emit();
      fixture.detectChanges();

      expect(finances.getPatientDetail).toHaveBeenCalledTimes(1);
      expect(root.querySelector('app-register-payment')).toBeNull();
    });

    it('solo vale la última lectura: una respuesta vieja que llega tarde no pisa a la nueva', () => {
      const first = new Subject<PatientFinanceDetail>();
      const { fixture, root, finances } = setup(first);
      const second = new Subject<PatientFinanceDetail>();
      finances.getPatientDetail.mockReturnValue(second);

      assistant('qr_charge_paid');
      second.next(AFTER);
      first.next(DETAIL);
      fixture.detectChanges();

      expect(balanceCard(root)).toContain('Bs. 300.00');
    });

    it('si falla una actualización pedida mientras todavía cargaba, lo dice y deja reintentar', () => {
      const first = new Subject<PatientFinanceDetail>();
      const { fixture, root, finances } = setup(first);
      finances.getPatientDetail.mockReturnValue(throwError(() => new Error('500')));

      assistant('qr_charge_paid');
      first.next(DETAIL);
      fixture.detectChanges();

      expect(root.querySelector('.fin__retry')).not.toBeNull();
    });

    it('al salir de la pantalla deja de escuchar', () => {
      const { fixture, finances } = setup();

      fixture.destroy();
      assistant('qr_charge_paid');

      expect(finances.getPatientDetail).toHaveBeenCalledTimes(1);
    });
  });
});
