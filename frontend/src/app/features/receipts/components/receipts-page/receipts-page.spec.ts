import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, throwError } from 'rxjs';
import type { ReceiptList } from '../../models/receipt.model';
import { provideReceiptDialogFakes } from '../../testing/receipt-dialog.fakes';
import { fakeReceipt } from '../../testing/receipt.fixture';
import { ReceiptDialogComponent } from '../receipt-dialog/receipt-dialog';
import { ReceiptsPageComponent } from './receipts-page';

@Component({ standalone: true, template: 'finanzas' })
class FinancesStub {}

const PAGE = '/dashboard/finanzas/recibos';

function list(overrides: Partial<ReceiptList> = {}): ReceiptList {
  return {
    items: [fakeReceipt(), fakeReceipt({ paymentId: 'pay-2', number: 'REC-001233', patientName: 'Luis Mamani' })],
    total: 45,
    totalAmount: 9430.5,
    page: 1,
    pageSize: 20,
    ...overrides,
  };
}

async function setup(url = PAGE, result = of(list())) {
  const service = { list: vi.fn().mockReturnValue(result) };
  TestBed.configureTestingModule({
    providers: [
      provideRouter(
        [
          { path: 'dashboard/finanzas', component: FinancesStub },
          { path: 'dashboard/finanzas/recibos', component: ReceiptsPageComponent },
        ],
        withComponentInputBinding(),
      ),
      provideReceiptDialogFakes(service),
    ],
  });
  const harness = await RouterTestingHarness.create(url);
  const router = TestBed.inject(Router);
  const root = harness.routeNativeElement!;
  const settle = async () => {
    await harness.fixture.whenStable();
    harness.detectChanges();
  };
  await settle();
  const dialog = () =>
    harness.routeDebugElement!.query(By.directive(ReceiptDialogComponent))?.componentInstance as
      | ReceiptDialogComponent
      | undefined;
  const button = (label: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent!.includes(label));
  const text = () => root.textContent!.replace(/\s+/g, ' ');
  return { harness, router, root, service, settle, dialog, button, text };
}

describe('ReceiptsPageComponent', () => {
  it('lista los recibos con cuántos son y cuánto suman', async () => {
    const { service, text } = await setup();

    expect(service.list).toHaveBeenCalledWith({ search: undefined, from: '', to: '', page: 1 });
    expect(text()).toContain('45 recibos · Bs. 9.430,50');
    expect(text()).toContain('REC-001234 · 23/12/2026 16:40 · Efectivo');
  });

  it('los filtros y la página salen de la URL', async () => {
    const { service, root } = await setup(`${PAGE}?q=ana&desde=2026-12-01&hasta=2026-12-23&pagina=2`);

    expect(service.list).toHaveBeenCalledWith({
      search: 'ana',
      from: '2026-12-01',
      to: '2026-12-23',
      page: 2,
    });
    expect(root.querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe('ana');
  });

  it('una fecha o una página inválida en la URL se ignora', async () => {
    const { service } = await setup(`${PAGE}?desde=ayer&pagina=x`);

    expect(service.list).toHaveBeenCalledWith({ search: undefined, from: '', to: '', page: 1 });
  });

  it('buscar espera a que se deje de escribir, vuelve a la página 1 y no borra el espacio final', async () => {
    const { root, router, service, settle } = await setup(`${PAGE}?pagina=2`);
    vi.useFakeTimers();
    const box = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    for (const value of ['an', 'ana', 'ana ']) {
      box.value = value;
      box.dispatchEvent(new Event('input'));
    }
    expect(service.list).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(250);
    vi.useRealTimers();
    await settle();

    expect(router.url).toBe(`${PAGE}?q=ana`);
    expect(service.list).toHaveBeenLastCalledWith({ search: 'ana', from: '', to: '', page: 1 });
    expect(box.value).toBe('ana ');
  });

  it('elegir una fecha filtra, y "Quitar filtros" vuelve a mostrarlos', async () => {
    const { root, router, settle, button } = await setup();
    expect(button('Quitar filtros')).toBeUndefined();
    const from = root.querySelector<HTMLInputElement>('#receipts-from')!;
    from.value = '2026-12-01';
    from.dispatchEvent(new Event('change'));
    await settle();
    expect(router.url).toBe(`${PAGE}?desde=2026-12-01`);

    button('Quitar filtros')!.click();
    await settle();
    expect(router.url).toBe(PAGE);
  });

  it('pasa de página', async () => {
    const { router, settle, root } = await setup();

    [...root.querySelectorAll<HTMLButtonElement>('app-pagination button')].at(-1)!.click();
    await settle();

    expect(router.url).toBe(`${PAGE}?pagina=2`);
  });

  it('tocar uno lo abre en la URL; cerrarlo conserva la búsqueda', async () => {
    const { root, router, settle, dialog } = await setup(`${PAGE}?q=ana`);

    root.querySelector<HTMLButtonElement>('.receipts__row')!.click();
    await settle();
    expect(router.url).toBe(`${PAGE}?q=ana&recibo=pay-1`);
    expect(dialog()?.paymentId()).toBe('pay-1');

    dialog()!.closed.emit();
    await settle();
    expect(router.url).toBe(`${PAGE}?q=ana`);
    expect(dialog()).toBeUndefined();
  });

  it('sin resultados distingue una búsqueda de un consultorio que recién empieza', async () => {
    const empty = of(list({ items: [], total: 0, totalAmount: 0 }));
    const { text, harness, settle } = await setup(`${PAGE}?q=nadie`, empty);
    expect(text()).toContain('Ningún recibo coincide');

    await harness.navigateByUrl(PAGE);
    await settle();
    expect(text()).toContain('Todavía no hay recibos');
  });

  it('si falla lo dice y deja reintentar', async () => {
    const { service, settle, button, text } = await setup(
      PAGE,
      throwError(() => new Error('500')),
    );
    expect(text()).toContain('No se pudieron cargar los recibos');

    service.list.mockReturnValue(of(list({ items: [fakeReceipt()], total: 1, totalAmount: 430 })));
    button('Reintentar')!.click();
    await settle();
    expect(text()).toContain('1 recibo · Bs. 430,00');
  });

  it('"Volver a Finanzas"', async () => {
    const { router, settle, button } = await setup();

    button('Volver a Finanzas')!.click();
    await settle();

    expect(router.url).toBe('/dashboard/finanzas');
  });
});
