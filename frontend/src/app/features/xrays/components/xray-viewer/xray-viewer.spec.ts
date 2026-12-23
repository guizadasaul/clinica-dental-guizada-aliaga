import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import type { Xray } from '../../models/xray.model';
import { XraysService } from '../../services/xrays.service';
import { xrayFixture } from '../../testing';
import { XrayViewerComponent } from './xray-viewer';

const FIRST = xrayFixture();
const SECOND = xrayFixture({
  id: 'x2',
  fileUrl: 'https://r2.test/x2',
  toothNumbers: [],
  notes: 'Control',
});
const PDF = xrayFixture({
  id: 'x3',
  fileName: 'informe.pdf',
  contentType: 'application/pdf',
  thumbnailUrl: null,
});

function setup(xray: Xray = FIRST, xrays: Xray[] = [FIRST, SECOND, PDF]) {
  const service = {
    update: vi.fn(() => of(xray)),
    delete: vi.fn(() => of(undefined)),
    download: vi.fn(() => of(new Blob(['x']))),
  };
  TestBed.configureTestingModule({ providers: [{ provide: XraysService, useValue: service }] });
  const fixture = TestBed.createComponent(XrayViewerComponent);
  fixture.componentRef.setInput('patientId', 'p1');
  fixture.componentRef.setInput('xrays', xrays);
  fixture.componentRef.setInput('xray', xray);
  fixture.detectChanges();
  const c = fixture.componentInstance;
  const events = {
    closed: vi.fn(),
    navigated: vi.fn(),
    updated: vi.fn(),
    deleted: vi.fn(),
    reload: vi.fn(),
  };
  c.closed.subscribe(events.closed);
  c.navigated.subscribe(events.navigated);
  c.updated.subscribe(events.updated);
  c.deleted.subscribe(events.deleted);
  c.reloadRequested.subscribe(events.reload);
  const root = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  const click = async (text: string) => {
    const buttons = [...root.querySelectorAll('button')];
    buttons
      .find((b) => b.getAttribute('aria-label') === text || b.textContent?.includes(text))!
      .click();
    await settle();
  };
  const image = () => root.querySelector<HTMLImageElement>('.viewer__image')!;
  const loaded = () => {
    image().dispatchEvent(new Event('load'));
    fixture.detectChanges();
  };
  return { fixture, service, events, root, settle, click, image, loaded };
}

describe('XrayViewerComponent', () => {
  const showModal = vi.fn();

  beforeEach(() => {
    showModal.mockClear();
    HTMLDialogElement.prototype.showModal = showModal;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 200,
    } as DOMRect);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.style.overflow = '';
  });

  it('abre como diálogo modal, dice cuál es y bloquea el scroll de atrás hasta cerrarse', () => {
    const { root, fixture } = setup();

    expect(showModal).toHaveBeenCalled();
    expect(root.querySelector('.viewer__title')?.textContent).toBe('Pieza 36 · 12 oct 2026');
    expect(root.querySelector('.viewer__position')?.textContent).toBe('1 de 3');
    expect(document.body.style.overflow).toBe('hidden');
    fixture.destroy();
    expect(document.body.style.overflow).toBe('');
  });

  it('Anterior y Siguiente, también con las flechas', async () => {
    const { events, click, fixture, root } = setup();
    const arrow = (key: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key }));

    arrow('ArrowLeft');
    expect(events.navigated).not.toHaveBeenCalled();
    await click('Siguiente');
    arrow('ArrowRight');
    expect(events.navigated.mock.calls).toEqual([[SECOND], [SECOND]]);

    fixture.componentRef.setInput('xray', SECOND);
    fixture.detectChanges();
    expect(root.querySelector('.viewer__facts')?.textContent).toContain('Control');
    arrow('ArrowLeft');
    expect(events.navigated).toHaveBeenLastCalledWith(FIRST);
  });

  it('cierra con la X y con Escape', async () => {
    const { events, click, root } = setup();

    await click('Cerrar');
    const escape = new Event('cancel', { cancelable: true });
    root.querySelector('dialog')!.dispatchEvent(escape);

    expect(events.closed).toHaveBeenCalledTimes(2);
    // Lo cierra la ficha, cambiando la URL.
    expect(escape.defaultPrevented).toBe(true);
  });

  describe('acercar', () => {
    it('con los botones, y el porcentaje vuelve a verla entera', async () => {
      const { click, image, loaded, root } = setup();
      loaded();

      await click('Acercar');
      expect(image().style.transform).toBe('translate(0px, 0px) scale(1.5)');
      expect(root.querySelector('.viewer__fit')?.textContent?.trim()).toBe('150 %');
      await click('Alejar');
      expect(image().style.transform).toContain('scale(1)');
      await click('Acercar');
      await click('150 %');
      expect(image().style.transform).toContain('scale(1)');
    });

    it('con la rueda, hacia el cursor', () => {
      const { root, image, loaded, fixture } = setup();
      loaded();
      const wheel = new WheelEvent('wheel', {
        deltaY: -300 * Math.LN2,
        clientX: 300,
        clientY: 100,
        cancelable: true,
      });

      root.querySelector('.viewer__stage')!.dispatchEvent(wheel);
      fixture.detectChanges();

      expect(wheel.defaultPrevented).toBe(true);
      expect(image().style.transform).toBe('translate(-100px, 0px) scale(2)');
    });

    it('un dedo la mueve y dos la acercan; al soltar deja de seguirlos', () => {
      const { root, image, loaded, fixture } = setup();
      loaded();
      const stage = root.querySelector('.viewer__stage')!;
      const pointer = (type: string, pointerId: number, clientX: number, clientY = 100) => {
        const event = Object.assign(new Event(type), { pointerId, clientX, clientY });
        stage.dispatchEvent(event);
        fixture.detectChanges();
      };

      pointer('pointermove', 1, 10);
      pointer('pointerdown', 1, 150);
      pointer('pointerdown', 2, 250);
      pointer('pointermove', 1, 100);
      pointer('pointermove', 2, 300);
      expect(image().style.transform).toMatch(/scale\(2\)$/);

      pointer('pointerup', 2, 300);
      const before = image().style.transform;
      pointer('pointermove', 1, 130);
      expect(image().style.transform).not.toBe(before);
      pointer('pointercancel', 1, 130);
      const after = image().style.transform;
      pointer('pointermove', 1, 200);
      expect(image().style.transform).toBe(after);
    });

    it('al pasar a otra arranca entera; corregir la misma no la mueve', async () => {
      const { fixture, click, image, loaded } = setup();
      loaded();
      await click('Acercar');

      fixture.componentRef.setInput('xray', { ...FIRST, notes: 'Corregida' });
      fixture.detectChanges();
      expect(image().style.transform).toContain('scale(1.5)');

      fixture.componentRef.setInput('xray', SECOND);
      fixture.detectChanges();
      expect(image().style.transform).toContain('scale(1)');
    });
  });

  it('si la imagen no abre, ofrece reintentar', async () => {
    const { image, root, fixture, click, events } = setup();
    expect(root.textContent).toContain('Cargando radiografía...');

    image().dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(root.textContent).toContain('No se pudo abrir la radiografía.');
    await click('Reintentar');

    expect(events.reload).toHaveBeenCalled();
  });

  it('un PDF se abre en otra pestaña y no tiene acercar', () => {
    const { root } = setup(PDF);
    const link = root.querySelector<HTMLAnchorElement>('.viewer__pdf-open')!;

    expect(link.href).toBe(PDF.fileUrl);
    expect(link.target).toBe('_blank');
    expect(root.querySelector('.viewer__zoom')).toBeNull();
  });

  it('descarga el original con su nombre', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const clicked = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const { click, service } = setup();

    await click('Descargar');

    expect(service.download).toHaveBeenCalledWith(FIRST);
    expect((clicked.mock.contexts[0] as HTMLAnchorElement).download).toBe('molar.jpg');
  });

  describe('editar datos', () => {
    it('arranca con lo guardado y manda lo corregido', async () => {
      const { click, root, service, events } = setup(SECOND);

      await click('Editar datos');
      expect(root.querySelector<HTMLInputElement>('#xray-edit-date')!.value).toBe('2026-10-12');
      const notes = root.querySelector<HTMLInputElement>('#xray-edit-notes')!;
      expect(notes.value).toBe('Control');
      notes.value = '';
      notes.dispatchEvent(new Event('input'));
      await click('Guardar cambios');

      expect(service.update).toHaveBeenCalledWith('p1', 'x2', {
        takenDate: '2026-10-12',
        toothNumbers: [],
        notes: undefined,
      });
      expect(events.updated).toHaveBeenCalled();
      expect(root.querySelector('form')).toBeNull();
    });

    it('Escape sale de la edición sin cerrar, y las flechas no cambian de radiografía', async () => {
      const { click, root, fixture, events } = setup();
      await click('Editar datos');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      root.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }));
      fixture.detectChanges();

      expect(events.navigated).not.toHaveBeenCalled();
      expect(events.closed).not.toHaveBeenCalled();
      expect(root.querySelector('form')).toBeNull();
    });

    it('con una fecha futura no guarda; si la API falla, conserva lo escrito', async () => {
      const { click, root, service } = setup();
      await click('Editar datos');
      const date = root.querySelector<HTMLInputElement>('#xray-edit-date')!;
      const setDate = (value: string) => {
        date.value = value;
        date.dispatchEvent(new Event('input'));
      };

      setDate('2999-01-01');
      await click('Guardar cambios');
      expect(service.update).not.toHaveBeenCalled();
      expect(root.querySelector('#xray-edit-date-error')?.textContent?.trim()).toBe(
        'La fecha no puede ser futura.',
      );

      setDate('2026-01-02');
      service.update.mockReturnValue(throwError(() => new Error('500')));
      await click('Guardar cambios');
      expect(root.querySelector('form')?.textContent).toContain(
        'No se pudieron guardar los cambios',
      );
      expect(date.value).toBe('2026-01-02');
    });
  });

  it('eliminar actúa al primer toque, una sola vez', async () => {
    const { click, service, events, settle } = setup();
    const response = new Subject<undefined>();
    service.delete.mockReturnValue(response);

    await click('Eliminar');
    await click('Eliminando...');
    response.next(undefined);
    response.complete();
    await settle();

    expect(service.delete).toHaveBeenCalledTimes(1);
    expect(events.deleted).toHaveBeenCalledWith(FIRST);
  });

  it('si no se pudo eliminar, lo dice y sigue abierta', async () => {
    const { click, service, root, events } = setup();
    service.delete.mockReturnValue(throwError(() => new Error('500')));

    await click('Eliminar');

    expect(root.querySelector('.viewer__error')?.textContent).toContain('No se pudo eliminar');
    expect(events.deleted).not.toHaveBeenCalled();
  });
});
