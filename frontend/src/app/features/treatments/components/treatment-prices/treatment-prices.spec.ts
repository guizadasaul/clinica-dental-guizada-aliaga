import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import type { TreatmentPrice, TreatmentPriceChange } from '../../models/treatment-price.model';
import { TreatmentPricesService } from '../../services/treatment-prices.service';
import { TreatmentPricesComponent } from './treatment-prices';

function price(id: string, name: string, over: Partial<TreatmentPrice> = {}): TreatmentPrice {
  return {
    id,
    name,
    categoryCode: 'cirugia',
    categoryName: 'Cirugía oral',
    currency: 'BOB',
    basePrice: 150,
    isWebConsultation: false,
    ...over,
  };
}

const LIST = [
  price('consulta', 'Consulta odontológica', {
    categoryCode: 'basicos',
    categoryName: 'Básicos',
    basePrice: 50,
    isWebConsultation: true,
  }),
  price('simple', 'Extracción simple'),
  price('implante', 'Implante dental', { currency: 'USD', basePrice: 1250 }),
];

async function setup(list = of(LIST)) {
  const service = {
    getAll: vi.fn(() => list),
    update: vi.fn((changes: TreatmentPriceChange[]) =>
      of(LIST.map((p) => ({ ...p, basePrice: changes.find((c) => c.treatmentId === p.id)?.basePrice ?? p.basePrice }))),
    ),
  };
  TestBed.configureTestingModule({
    imports: [TreatmentPricesComponent],
    providers: [{ provide: TreatmentPricesService, useValue: service }],
  });
  const fixture = TestBed.createComponent(TreatmentPricesComponent);
  document.body.append(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await settle();
  const field = (id: string) => root.querySelector<HTMLInputElement>(`#price-${id}`)!;
  return {
    service,
    root,
    settle,
    field,
    component: fixture.componentInstance,
    text: () => (root.textContent ?? '').replaceAll(/\s+/g, ' '),
    status: () => root.querySelector('output')!.textContent!.replaceAll(/\s+/g, ' ').trim(),
    names: () => [...root.querySelectorAll('.row__name')].map((n) => n.textContent),
    note: (id: string) => root.querySelector(`#price-${id}-note`)!.textContent!.trim(),
    write: async (id: string, value: string) => {
      field(id).focus();
      field(id).value = value;
      field(id).dispatchEvent(new Event('input'));
      await settle();
    },
    leave: async (id: string) => {
      field(id).blur();
      await settle();
    },
    search: async (value: string) => {
      const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await settle();
    },
    click: async (action: string) => {
      root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click();
      await settle();
    },
  };
}

describe('TreatmentPricesComponent', () => {
  const scrollIntoView = vi.fn();

  // jsdom no desplaza.
  beforeEach(() => (Element.prototype.scrollIntoView = scrollIntoView));
  afterEach(() => document.body.replaceChildren());

  it('muestra todos los precios por categoría, cada uno con su moneda', async () => {
    const { root, field, note, status } = await setup();

    expect([...root.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Básicos', 'Cirugía oral']);
    expect(field('simple').value).toBe('150,00');
    expect(field('implante').value).toBe('1.250,00');
    expect(root.querySelector('label[for="price-simple"]')?.textContent).toBe('Extracción simple');
    expect(note('implante')).toBe('En dólares');
    expect(note('consulta')).toBe('Se cobra al reservar en la web');
    expect(status()).toBe('');
  });

  it('cambia varios y los guarda juntos', async () => {
    const { service, write, leave, field, note, status, click, component, root } = await setup();

    await write('simple', '1800');
    expect(status()).toBe('1 precio cambiado');
    await leave('simple');
    expect(field('simple').value).toBe('1.800,00');
    expect(note('simple')).toBe('Antes Bs. 150,00');
    await write('implante', '1.300,50');
    expect(status()).toBe('2 precios cambiados');
    expect(component.hasUnsavedChanges()).toBe(true);

    await click('save');

    expect(service.update).toHaveBeenCalledWith([
      { treatmentId: 'simple', basePrice: 1800 },
      { treatmentId: 'implante', basePrice: 1300.5 },
    ]);
    expect(status()).toContain('2 precios guardados');
    expect(field('simple').value).toBe('1.800,00');
    expect(note('simple')).toBe('');
    expect(component.hasUnsavedChanges()).toBe(false);
    expect(root.querySelector('[data-action="save"]')).toBeNull();
  });

  it('al tocar un precio queda seleccionado y a la vista; el segundo toque ya deja poner el cursor', async () => {
    const { field, settle } = await setup();
    const input = field('simple');
    const selected = () => input.value.slice(input.selectionStart!, input.selectionEnd!);

    input.focus();
    await settle();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    input.setSelectionRange(2, 2);
    input.click();
    expect(selected()).toBe('150,00');
    input.setSelectionRange(2, 2);
    input.click();
    expect(selected()).toBe('');
  });

  it('escribir el mismo precio de otra forma no es un cambio', async () => {
    const { write, leave, field, status } = await setup();

    await write('simple', '150');
    expect(status()).toBe('');
    await leave('simple');
    expect(field('simple').value).toBe('150,00');
  });

  it('al pasar rápido de un campo a otro no se pierde lo escrito', async () => {
    const { field, settle, status } = await setup();
    // Escribir y salir en el mismo instante, sin que la pantalla se redibuje.
    for (const [id, value] of [
      ['simple', '200'],
      ['implante', '1.250'],
    ]) {
      field(id).focus();
      field(id).value = value;
      field(id).dispatchEvent(new Event('input'));
      field(id).blur();
    }
    await settle();

    expect(field('simple').value).toBe('200,00');
    expect(field('implante').value).toBe('1.250,00');
    expect(status()).toBe('1 precio cambiado');
  });

  it('entrar y salir de un campo sin escribir no hace nada', async () => {
    const { field, leave, status, component } = await setup();

    field('simple').focus();
    await leave('simple');
    expect(status()).toBe('');
    expect(component.hasUnsavedChanges()).toBe(false);
  });

  it.each([
    ['', 'mayor que 0'],
    ['0', 'mayor que 0'],
    ['gratis', 'mayor que 0'],
    ['2000000', 'El máximo es 999.999,99'],
  ])('con "%s" avisa al salir del campo y no guarda', async (value, message) => {
    const { service, write, leave, field, note, click } = await setup();

    await write('simple', value);
    expect(note('simple')).not.toContain(message);
    await leave('simple');
    expect(note('simple')).toContain(message);
    expect(field('simple').getAttribute('aria-invalid')).toBe('true');
    await click('save');
    expect(service.update).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field('simple'));
  });

  it('si el precio mal escrito quedó fuera de la búsqueda, al guardar vuelve a la vista', async () => {
    const { write, search, click, names, field } = await setup();

    await write('simple', 'x');
    await search('implante');
    expect(names()).toEqual(['Implante dental']);
    await click('save');

    expect(names()).toHaveLength(3);
    expect(document.activeElement).toBe(field('simple'));
  });

  it('busca sin tildes, por nombre o por categoría', async () => {
    const { search, names, text, root, settle } = await setup();

    await search('extraccion');
    expect(names()).toEqual(['Extracción simple']);
    await search('CIRUGIA');
    expect(names()).toEqual(['Extracción simple', 'Implante dental']);
    await search('corona');
    expect(text()).toContain('Ningún tratamiento coincide con «corona»');
    root.querySelector<HTMLButtonElement>('.link')!.click();
    await settle();
    expect(names()).toHaveLength(3);
  });

  it('Escape devuelve ese precio a como estaba', async () => {
    const { write, field, settle, status } = await setup();

    await write('simple', '999');
    field('simple').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(field('simple').value).toBe('150,00');
    expect(status()).toBe('');
  });

  it('descartar se puede deshacer', async () => {
    const { write, click, field, status, component } = await setup();

    await write('simple', '999');
    await click('discard');
    expect(status()).toBe('Cambios descartados');
    expect(field('simple').value).toBe('150,00');
    expect(component.hasUnsavedChanges()).toBe(false);
    await click('undo');
    expect(status()).toBe('1 precio cambiado');
    expect(component.hasUnsavedChanges()).toBe(true);
  });

  it('un solo guardado aunque se toque varias veces', async () => {
    const { service, write, click, root, settle } = await setup();
    const answer = new Subject<TreatmentPrice[]>();
    service.update.mockReturnValue(answer);

    await write('simple', '200');
    await click('save');
    const button = root.querySelector<HTMLButtonElement>('[data-action="save"]')!;
    expect(button.textContent).toContain('Guardando...');
    expect(button.disabled).toBe(true);
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(service.update).toHaveBeenCalledTimes(1);
    answer.next(LIST);
    answer.complete();
    await settle();
  });

  it.each([
    [new HttpErrorResponse({ status: 0 }), 'Lo que escribiste sigue aquí'],
    [
      new HttpErrorResponse({ status: 404, error: { message: 'Uno de los tratamientos ya no está en el catálogo.' } }),
      'ya no está en el catálogo',
    ],
  ])('si no se guarda, lo dice y conserva lo escrito', async (error, message) => {
    const { service, write, click, field, text } = await setup();
    service.update.mockReturnValue(throwError(() => error));

    await write('simple', '200');
    await click('save');
    expect(text()).toContain(message);
    expect(field('simple').value).toBe('200');
  });

  it('si no carga, se puede reintentar', async () => {
    const { service, text, click, names } = await setup(throwError(() => new Error('sin red')));

    expect(text()).toContain('No pudimos cargar los precios');
    service.getAll.mockReturnValue(of(LIST));
    await click('retry');
    expect(names()).toHaveLength(3);
  });
});
