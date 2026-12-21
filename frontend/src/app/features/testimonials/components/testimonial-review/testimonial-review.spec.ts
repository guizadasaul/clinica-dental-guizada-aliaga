import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { TestimonialReviewComponent } from './testimonial-review';
import { TestimonialsService } from '../../services/testimonials.service';
import { ToastService } from '../../../../shared/services/toast.service';
import type { TestimonialResponse, TestimonialStatus } from '../../models/testimonial.model';

const item = (id: string, status: TestimonialStatus = 'pending'): TestimonialResponse => ({
  id,
  name: `Persona ${id}`,
  treatment: 'Limpieza',
  comment: `Comentario ${id}`,
  status,
  createdAt: '2026-09-20T12:00:00Z',
  updatedAt: '2026-09-20T12:00:00Z',
});

async function setup(
  options: {
    pending?: TestimonialResponse[] | Error;
    published?: TestimonialResponse[];
    lista?: string;
  } = {},
) {
  const pending = options.pending ?? [item('1'), item('2')];
  const service = {
    getPending: vi.fn(() => (pending instanceof Error ? throwError(() => pending) : of(pending))),
    getPublished: vi.fn(() => of(options.published ?? [item('9', 'approved')])),
    setStatus: vi.fn(() => of({})),
    pendingCount: signal<number | null>(null),
  };
  TestBed.configureTestingModule({
    imports: [TestimonialReviewComponent],
    providers: [provideRouter([]), { provide: TestimonialsService, useValue: service }],
  });
  const fixture = TestBed.createComponent(TestimonialReviewComponent);
  if (options.lista) {
    fixture.componentRef.setInput('lista', options.lista);
  }
  const root = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await settle();
  const toasts = TestBed.inject(ToastService);
  const names = () => [...root.querySelectorAll('.review-item__name')].map((n) => n.textContent);
  return { fixture, root, service, settle, names, toasts };
}

describe('TestimonialReviewComponent', () => {
  it('lista los comentarios por revisar con su fecha, y cuántos son', async () => {
    const { root, names, service } = await setup();

    expect(names()).toEqual(['Persona 1', 'Persona 2']);
    expect(root.querySelector('.review-item__date')?.textContent?.trim()).not.toBe('');
    expect(service.pendingCount()).toBe(2);
    expect(root.querySelector('.testimonial-review__count')?.textContent?.trim()).toBe('2');
  });

  it('sin pendientes lo avisa', async () => {
    const { root } = await setup({ pending: [] });

    expect(root.textContent).toContain('No hay comentarios por revisar');
  });

  it('si no cargan, muestra el error', async () => {
    const { root } = await setup({ pending: new Error('500') });

    expect(root.textContent).toContain('No pudimos cargar los comentarios');
  });

  it('"Publicados" muestra los que se ven en la página, con "Ocultar"', async () => {
    const { root, names } = await setup({ lista: 'publicados' });

    expect(names()).toEqual(['Persona 9']);
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Publicados');
    expect(root.querySelector('.review-item__btn')?.textContent).toContain('Ocultar de la página');
  });

  it('cambiar de lista la deja en la URL sin sumar historial', async () => {
    const { root } = await setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')][1].click();

    expect(navigate).toHaveBeenCalledWith([], { queryParams: { lista: 'publicados' }, replaceUrl: true });
  });

  it.each([
    ['publicar', '.review-item__btn--approve', 'approved', 'Comentario publicado en la página.'],
    ['rechazar', '.review-item__btn--reject', 'rejected', 'Comentario rechazado.'],
  ] as const)('%s lo saca de la cola, baja el contador y avisa con "Deshacer"', async (_, selector, status, message) => {
    const { root, service, settle, names, toasts } = await setup();
    const show = vi.spyOn(toasts, 'show');

    root.querySelector<HTMLButtonElement>(selector)!.click();
    await settle();

    expect(service.setStatus).toHaveBeenCalledWith('1', status);
    expect(names()).toEqual(['Persona 2']);
    expect(service.pendingCount()).toBe(1);
    expect(show).toHaveBeenCalledWith(message, { undo: expect.any(Function) });
  });

  it('"Deshacer" lo devuelve a la cola, en su lugar de arriba', async () => {
    const { service, settle, names, toasts, root } = await setup();

    root.querySelector<HTMLButtonElement>('.review-item__btn--approve')!.click();
    await settle();
    await toasts.undo();
    await settle();

    expect(service.setStatus).toHaveBeenLastCalledWith('1', 'pending');
    expect(names()).toEqual(['Persona 1', 'Persona 2']);
    expect(service.pendingCount()).toBe(2);
  });

  it('ocultar uno publicado lo deja como rechazado, y se puede deshacer', async () => {
    const { root, service, settle, names, toasts } = await setup({ lista: 'publicados' });

    root.querySelector<HTMLButtonElement>('.review-item__btn')!.click();
    await settle();
    expect(service.setStatus).toHaveBeenCalledWith('9', 'rejected');
    expect(names()).toEqual([]);

    await toasts.undo();
    await settle();
    expect(service.setStatus).toHaveBeenLastCalledWith('9', 'approved');
    expect(names()).toEqual(['Persona 9']);
  });

  it('si la moderación falla, avisa y el comentario sigue en la cola con sus botones habilitados', async () => {
    const { root, service, settle, names } = await setup();
    service.setStatus.mockReturnValue(throwError(() => new Error('500')));

    root.querySelector<HTMLButtonElement>('.review-item__btn--approve')!.click();
    await settle();

    expect(root.textContent).toContain('No pudimos actualizar ese comentario');
    expect(names()).toEqual(['Persona 1', 'Persona 2']);
    expect(root.querySelector<HTMLButtonElement>('.review-item__btn--approve')!.disabled).toBe(false);
  });
});
