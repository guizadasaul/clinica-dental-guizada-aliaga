import { Location } from '@angular/common';
import { Component, input, output } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { NEVER, Subject, of, throwError } from 'rxjs';
import { ToastService } from '../../../../shared/services/toast.service';
import type { PatientXrays, Xray } from '../../models/xray.model';
import { XraysService } from '../../services/xrays.service';
import { patientXraysFixture, xrayFixture } from '../../testing';
import { XrayUploadComponent } from '../xray-upload/xray-upload';
import { XrayViewerComponent } from '../xray-viewer/xray-viewer';
import { PatientXraysComponent } from './patient-xrays';

@Component({
  selector: 'app-xray-upload',
  standalone: true,
  template: '',
  providers: [{ provide: XrayUploadComponent, useExisting: UploadStub }],
})
class UploadStub {
  readonly patientId = input.required<string>();
  readonly saved = output<void>();
  readonly pick = vi.fn();
  readonly add = vi.fn();
  readonly hasUnsavedChanges = vi.fn(() => true);
}

@Component({ selector: 'app-xray-viewer', standalone: true, template: 'visor' })
class ViewerStub {
  readonly patientId = input.required<string>();
  readonly xrays = input.required<Xray[]>();
  readonly xray = input.required<Xray>();
  readonly closed = output<void>();
  readonly navigated = output<Xray>();
  readonly updated = output<Xray>();
  readonly deleted = output<Xray>();
  readonly reloadRequested = output<void>();
}

const MANY = Array.from({ length: 8 }, (_, i) =>
  xrayFixture({ id: `x${i}`, toothNumbers: [i < 2 ? 11 : 36] }),
);

function setup(data: PatientXrays | null = patientXraysFixture(), openId?: string) {
  const service = {
    getPatientXrays: vi.fn(() => (data ? of(data) : throwError(() => new Error('500')))),
    restore: vi.fn(() => of(xrayFixture())),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: XraysService, useValue: service }],
  });
  TestBed.overrideComponent(PatientXraysComponent, {
    remove: { imports: [XrayUploadComponent, XrayViewerComponent] },
    add: { imports: [UploadStub, ViewerStub] },
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const back = vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => undefined);
  const fixture = TestBed.createComponent(PatientXraysComponent);
  document.body.append(fixture.nativeElement as HTMLElement);
  fixture.componentRef.setInput('patientId', 'p1');
  fixture.componentRef.setInput('openId', openId);
  const root = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await Promise.resolve();
    fixture.detectChanges();
    await Promise.resolve();
    fixture.detectChanges();
  };
  const setOpen = async (id: string | undefined) => {
    fixture.componentRef.setInput('openId', id);
    await settle();
  };
  const uploader = () =>
    fixture.debugElement.query(By.directive(UploadStub)).componentInstance as UploadStub;
  const viewer = () =>
    fixture.debugElement.query(By.directive(ViewerStub))?.componentInstance as
      ViewerStub | undefined;
  const items = () => root.querySelectorAll('.xrays__item');
  return { fixture, service, navigate, back, root, settle, setOpen, uploader, viewer, items };
}

const query = (id: string | null) => ({
  queryParams: { radiografia: id },
  queryParamsHandling: 'merge',
});

describe('PatientXraysComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('muestra las miniaturas con su pieza y su fecha; sin miniatura, un ícono', async () => {
    const { root, settle, items } = setup(
      patientXraysFixture({
        xrays: [
          xrayFixture(),
          xrayFixture({ id: 'x2', contentType: 'application/pdf', thumbnailUrl: null }),
          xrayFixture({ id: 'x3', thumbnailUrl: null }),
        ],
      }),
    );
    await settle();

    expect(items()).toHaveLength(3);
    expect(items()[0].querySelector('strong')?.textContent).toBe('Pieza 36');
    expect(items()[0].querySelector('.xrays__date')?.textContent).toBe('12 oct 2026');
    expect(items()[0].querySelector('img')?.src).toBe('https://r2.test/x1-mini');
    expect(items()[1].textContent).toContain('picture_as_pdf');
    expect(items()[2].querySelector('.material-symbols-outlined')?.textContent?.trim()).toBe(
      'image',
    );
    expect(root.querySelector('.xrays__filter')).toBeNull();
  });

  it('sin radiografías ocupa una línea; sin R2 configurado no aparece', async () => {
    const empty = setup(patientXraysFixture({ xrays: [] }));
    await empty.settle();
    expect(empty.root.textContent).toContain('Todavía no tiene radiografías.');
    TestBed.resetTestingModule();

    const off = setup(patientXraysFixture({ enabled: false, xrays: [] }));
    await off.settle();
    expect(off.root.querySelector('section')).toBeNull();
    expect(off.fixture.componentInstance.hasUnsavedChanges()).toBe(false);
  });

  it('mientras carga y si falla lo dice; Reintentar vuelve a pedirla', async () => {
    const loading = setup();
    loading.service.getPatientXrays.mockReturnValue(NEVER);
    await loading.settle();
    expect(loading.root.textContent).toContain('Cargando radiografías...');
    TestBed.resetTestingModule();

    const { root, service, settle, items } = setup(null);
    await settle();
    expect(root.textContent).toContain('No se pudieron cargar las radiografías.');
    service.getPatientXrays.mockReturnValue(of(patientXraysFixture()));
    root.querySelector<HTMLButtonElement>('.xrays__retry')!.click();
    await settle();
    expect(items()).toHaveLength(1);
  });

  it('muestra seis y el resto a pedido; con muchas se puede filtrar por pieza', async () => {
    const { root, settle, items, fixture } = setup(patientXraysFixture({ xrays: MANY }));
    await settle();
    expect(items()).toHaveLength(6);

    root.querySelector<HTMLButtonElement>('.xrays__more')!.click();
    fixture.detectChanges();
    expect(items()).toHaveLength(8);

    const select = root.querySelector<HTMLSelectElement>('#xrays-tooth')!;
    expect([...select.options].map((o) => o.textContent?.trim())).toEqual([
      'Todas las piezas',
      'Pieza 11',
      'Pieza 36',
    ]);
    select.value = '11';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(items()).toHaveLength(2);
    select.value = '';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(root.querySelector('.xrays__more')?.textContent?.trim()).toBe('Ver las 8');
  });

  describe('subir', () => {
    it('desde el botón, sin piezas; desde una pedida, con las suyas', async () => {
      const { root, settle, uploader } = setup(
        patientXraysFixture({
          requests: [
            { requestedAt: '2026-10-08T15:00:00Z', toothNumbers: [11, 21] },
            { requestedAt: '2026-10-03T15:00:00Z', toothNumbers: [36] },
          ],
        }),
      );
      await settle();
      const [first, second] = [...root.querySelectorAll('.xrays__request')];
      expect(first.textContent).toContain(
        'Faltan las radiografías de las piezas 11 y 21, pedidas el 8 de octubre.',
      );
      expect(first.querySelector('button')?.textContent?.trim()).toBe('Subirlas');
      expect(second.querySelector('button')?.textContent?.trim()).toBe('Subirla');

      root.querySelector<HTMLButtonElement>('.xrays__upload')!.click();
      second.querySelector('button')!.click();

      expect(uploader().pick.mock.calls).toEqual([[[]], [[36]]]);
    });

    it('al guardar se actualiza sin volver a bajar las imágenes que ya estaban', async () => {
      const { service, settle, uploader, items } = setup();
      await settle();
      service.getPatientXrays.mockReturnValue(
        of(
          patientXraysFixture({
            xrays: [
              xrayFixture({ id: 'x9', thumbnailUrl: 'https://r2.test/x9-mini' }),
              xrayFixture({ thumbnailUrl: 'https://r2.test/otra-firma' }),
            ],
          }),
        ),
      );

      uploader().saved.emit();
      await settle();

      expect([...items()].map((i) => i.querySelector('img')?.src)).toEqual([
        'https://r2.test/x9-mini',
        'https://r2.test/x1-mini',
      ]);
    });

    it('acepta archivos arrastrados', async () => {
      const { root, settle, uploader, fixture } = setup();
      await settle();
      const file = new File(['x'], 'a.jpg');
      const section = root.querySelector('.xrays')!;
      const drag = (type: string, props: object) => {
        const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), props);
        section.dispatchEvent(event);
        fixture.detectChanges();
        return event;
      };

      expect(drag('dragover', { dataTransfer: { types: ['text/plain'] } }).defaultPrevented).toBe(
        false,
      );
      expect(drag('dragover', { dataTransfer: { types: ['Files'] } }).defaultPrevented).toBe(true);
      expect(section.classList).toContain('xrays--dragging');
      drag('dragleave', { relatedTarget: section.firstElementChild });
      expect(section.classList).toContain('xrays--dragging');
      drag('dragleave', { relatedTarget: document.body });
      expect(section.classList).not.toContain('xrays--dragging');
      drag('drop', { dataTransfer: { files: [] } });
      drag('drop', { dataTransfer: { files: [file] } });

      expect(uploader().add.mock.calls).toEqual([[[file]]]);
    });

    it('avisa si hay archivos sin guardar', async () => {
      const { fixture, settle } = setup();
      await settle();

      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
    });
  });

  describe('visor', () => {
    it('la abierta va en la URL; cerrarla es volver atrás, una sola vez', async () => {
      const { items, navigate, back, settle, setOpen, viewer } = setup();
      await settle();
      expect(viewer()).toBeUndefined();

      (items()[0] as HTMLButtonElement).click();
      expect(navigate).toHaveBeenCalledWith([], query('x1'));
      await setOpen('x1');
      viewer()!.closed.emit();
      viewer()!.closed.emit();

      expect(back).toHaveBeenCalledTimes(1);
      await setOpen(undefined);
      expect(viewer()).toBeUndefined();
      expect(document.activeElement).toBe(items()[0]);
    });

    it('si se entró directo con el enlace, cerrar limpia la URL', async () => {
      const { navigate, back, settle, viewer } = setup(patientXraysFixture(), 'x1');
      await settle();

      viewer()!.closed.emit();

      expect(back).not.toHaveBeenCalled();
      expect(navigate).toHaveBeenCalledWith([], { ...query(null), replaceUrl: true });
    });

    it('un enlace a una que ya no está deja la ficha', async () => {
      const { navigate, settle, viewer } = setup(patientXraysFixture(), 'borrada');
      await settle();

      expect(viewer()).toBeUndefined();
      expect(navigate).toHaveBeenCalledWith([], { ...query(null), replaceUrl: true });
    });

    it('Siguiente reemplaza la URL y sigue lo filtrado', async () => {
      const { navigate, settle, viewer, root, fixture, setOpen } = setup(
        patientXraysFixture({ xrays: MANY }),
      );
      await settle();
      const select = root.querySelector<HTMLSelectElement>('#xrays-tooth')!;
      select.value = '11';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();

      await setOpen('x0');
      expect(viewer()!.xrays()).toHaveLength(2);
      viewer()!.navigated.emit(MANY[1]);
      expect(navigate).toHaveBeenCalledWith([], { ...query('x1'), replaceUrl: true });

      // Una de afuera del filtro (con el enlace): se recorren todas.
      await setOpen('x5');
      expect(viewer()!.xrays()).toHaveLength(8);
    });

    it('corregir se ve al instante, conserva la imagen y actualiza lo pendiente', async () => {
      const { settle, viewer, items, service } = setup(patientXraysFixture(), 'x1');
      await settle();
      service.getPatientXrays.mockReturnValue(NEVER);

      viewer()!.updated.emit(
        xrayFixture({ toothNumbers: [11], fileUrl: 'https://r2.test/otra-firma' }),
      );
      await settle();

      expect(items()[0].textContent).toContain('Pieza 11');
      expect(viewer()!.xray().fileUrl).toBe('https://r2.test/x1');
      expect(service.getPatientXrays).toHaveBeenCalledTimes(2);
    });

    it('eliminar la saca, cierra y ofrece deshacer', async () => {
      const { settle, viewer, items, service, navigate } = setup(patientXraysFixture(), 'x1');
      await settle();
      const toasts = TestBed.inject(ToastService);
      service.getPatientXrays.mockReturnValue(of(patientXraysFixture({ xrays: [] })));

      viewer()!.deleted.emit(xrayFixture());
      await settle();
      expect(items()).toHaveLength(0);
      expect(viewer()).toBeUndefined();
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(toasts.current()).toMatchObject({ message: 'Radiografía eliminada.', canUndo: true });

      service.restore.mockReturnValueOnce(throwError(() => new Error('500')));
      await toasts.undo();
      expect(toasts.current()?.message).toContain('No se pudo recuperar');

      service.getPatientXrays.mockReturnValue(of(patientXraysFixture()));
      await toasts.undo();
      await settle();
      expect(service.restore).toHaveBeenCalledWith('p1', 'x1');
      expect(items()).toHaveLength(1);
    });
  });

  it('deshacer se mantiene aunque la lista de antes llegue tarde', async () => {
    const { service, settle, viewer, items } = setup(patientXraysFixture(), 'x1');
    await settle();
    const late = new Subject<PatientXrays>();
    service.getPatientXrays.mockReturnValueOnce(late);
    viewer()!.deleted.emit(xrayFixture());
    await TestBed.inject(ToastService).undo();
    await settle();
    expect(items()).toHaveLength(1);

    late.next(patientXraysFixture({ xrays: [] }));
    late.complete();
    await settle();
    expect(items()).toHaveLength(1);
  });

  it('si no se puede actualizar después de corregir, el visor y la lista siguen', async () => {
    const { service, settle, viewer, items, root } = setup(patientXraysFixture(), 'x1');
    await settle();
    service.getPatientXrays.mockReturnValue(throwError(() => new Error('sin conexión')));
    viewer()!.updated.emit(xrayFixture({ toothNumbers: [11] }));
    await settle();
    expect(viewer()).toBeDefined();
    expect(items()[0].textContent).toContain('Pieza 11');
    expect(root.querySelector('.xrays__error')).toBeNull();
  });

  describe('enlaces que vencen', () => {
    it('los renueva antes; sin conexión conserva lo que se ve y vuelve a intentar', async () => {
      vi.useFakeTimers({ now: new Date('2026-10-12T15:00:00Z') });
      const { service, settle, items } = setup(
        patientXraysFixture({ urlsExpireAt: '2026-10-12T16:00:00Z' }),
      );
      await settle();

      service.getPatientXrays.mockReturnValue(throwError(() => new Error('sin conexión')));
      await vi.advanceTimersByTimeAsync(55 * 60_000);
      await settle();
      expect(service.getPatientXrays).toHaveBeenCalledTimes(2);
      expect(items()).toHaveLength(1);

      service.getPatientXrays.mockReturnValue(
        of(
          patientXraysFixture({ xrays: [xrayFixture({ thumbnailUrl: 'https://r2.test/nueva' })] }),
        ),
      );
      await vi.advanceTimersByTimeAsync(60_000);
      await settle();
      expect(items()[0].querySelector('img')?.src).toBe('https://r2.test/nueva');
    });

    it('si una imagen no abrió, pide enlaces nuevos', async () => {
      const { settle, viewer, service } = setup(patientXraysFixture(), 'x1');
      await settle();

      viewer()!.reloadRequested.emit();

      expect(service.getPatientXrays).toHaveBeenCalledTimes(2);
    });
  });

  it('la respuesta de otro paciente se descarta', async () => {
    const { fixture, service, settle, items } = setup();
    let failFirst: (error: Error) => void = () => undefined;
    service.getPatientXrays.mockReturnValueOnce({
      subscribe: (o: { error: (e: Error) => void }) => {
        failFirst = (e) => o.error(e);
        return { unsubscribe: () => undefined };
      },
    } as never);
    await settle();
    fixture.componentRef.setInput('patientId', 'p2');
    await settle();

    failFirst(new Error('tarde'));
    await settle();

    expect(items()).toHaveLength(1);
  });
});
