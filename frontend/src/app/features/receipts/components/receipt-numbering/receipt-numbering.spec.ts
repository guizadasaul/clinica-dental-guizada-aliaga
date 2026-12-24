import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import type { ReceiptNumbering } from '../../models/receipt-numbering.model';
import { ReceiptNumberingService } from '../../services/receipt-numbering.service';
import { ReceiptNumberingComponent } from './receipt-numbering';

const NOW: ReceiptNumbering = {
  nextNumber: 1880,
  last: { number: 'REC-001879', issuedAt: '2026-12-23T20:10:00.000Z' },
};

async function setup(numbering: ReceiptNumbering = NOW) {
  const service = {
    get: vi.fn(() => of(numbering)),
    setNext: vi.fn((nextNumber: number) => of({ ...numbering, nextNumber })),
  };
  TestBed.configureTestingModule({
    imports: [ReceiptNumberingComponent],
    providers: [{ provide: ReceiptNumberingService, useValue: service }],
  });
  const fixture = TestBed.createComponent(ReceiptNumberingComponent);
  document.body.append(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await settle();
  return {
    service,
    root,
    settle,
    text: () => (root.textContent ?? '').replace(/\s+/g, ' '),
    input: () => root.querySelector<HTMLInputElement>('#next-receipt'),
    click: async (action: string) => {
      root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click();
      await settle();
    },
    write: async (value: string) => {
      const input = root.querySelector<HTMLInputElement>('#next-receipt')!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await settle();
    },
  };
}

describe('ReceiptNumberingComponent', () => {
  afterEach(() => document.body.replaceChildren());

  it('muestra el próximo recibo y el último, con su fecha en La Paz', async () => {
    const { text } = await setup();
    expect(text()).toMatch(/Próximo recibo ?REC-001880/);
    expect(text()).toContain('REC-001879 23/12/2026 16:10');
  });

  it('sin pagos todavía lo dice', async () => {
    const { text } = await setup({ nextNumber: 1, last: null });
    expect(text()).toContain('Todavía no hay ninguno');
  });

  it('cambia el número: muestra cómo va a salir antes de guardar', async () => {
    const { service, input, click, write, text, root } = await setup();

    await click('edit');
    expect(document.activeElement).toBe(input());
    expect(input()!.value).toBe('1880');
    await write('N° 12.501');
    expect(text()).toContain('El próximo pago saldrá con el REC-012501.');
    expect(text()).not.toContain('Es menor');
    await click('save');

    expect(service.setNext).toHaveBeenCalledExactlyOnceWith(12501);
    expect(text()).toContain('REC-012501');
    expect(text()).toContain('Guardado');
    expect(document.activeElement).toBe(root.querySelector('[data-action="edit"]'));
  });

  it('uno menor que el último se puede, y avisa que salta los usados', async () => {
    const { click, write, text, service } = await setup();
    await click('edit');
    await write('800');
    expect(text()).toContain('Es menor que el último: se saltan los ya usados.');
    await click('save');
    expect(service.setNext).toHaveBeenCalledWith(800);
  });

  it.each(['', 'doce', '0', '1000000'])('con %j pide un número válido y no guarda', async (value) => {
    const { click, write, text, input, service } = await setup();
    await click('edit');
    await write(value);
    await click('save');

    expect(text()).toContain('Escribe un número entre 1 y 999999.');
    expect(input()!.getAttribute('aria-invalid')).toBe('true');
    expect(service.setNext).not.toHaveBeenCalled();
  });

  it('si el número ya existe muestra lo que dice la API, sin borrar lo escrito', async () => {
    const { click, write, text, input, service } = await setup();
    const message = 'El recibo REC-001000 ya existe. El siguiente número libre es 1880.';
    service.setNext.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 409, error: { message } })),
    );
    await click('edit');
    await write('1000');
    await click('save');

    expect(text()).toContain(message);
    expect(input()!.value).toBe('1000');

    service.setNext.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    await click('save');
    expect(text()).toContain('No pudimos guardar el número.');
  });

  it('cinco toques en Guardar mandan un solo cambio', async () => {
    const { root, click, write, service, settle } = await setup();
    const pending = new Subject<ReceiptNumbering>();
    service.setNext.mockReturnValue(pending);
    await click('edit');
    await write('5000');
    const input = root.querySelector('#next-receipt')!;
    for (let i = 0; i < 5; i++) {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    }
    expect(service.setNext).toHaveBeenCalledTimes(1);
    pending.next({ ...NOW, nextNumber: 5000 });
    pending.complete();
    await settle();
    expect(root.textContent).toContain('REC-005000');
  });

  it('Cancelar, Escape o guardar el mismo número no cambian nada', async () => {
    const { root, click, write, input, service, settle } = await setup();
    await click('edit');
    await write('99');
    await click('cancel');
    expect(input()).toBeNull();

    await click('edit');
    expect(input()!.value).toBe('1880');
    input()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(input()).toBeNull();

    await click('edit');
    await click('save');
    expect(service.setNext).not.toHaveBeenCalled();
    expect(root.textContent).toContain('REC-001880');
  });

  it('si no carga, se puede reintentar', async () => {
    const service = { get: vi.fn(() => throwError(() => new Error('red'))) };
    TestBed.configureTestingModule({
      providers: [{ provide: ReceiptNumberingService, useValue: service }],
    });
    const fixture = TestBed.createComponent(ReceiptNumberingComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('No pudimos cargar la numeración.');

    service.get.mockReturnValue(of(NOW) as never);
    root.querySelector<HTMLButtonElement>('[data-action="retry"]')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.textContent).toContain('REC-001880');
  });
});
