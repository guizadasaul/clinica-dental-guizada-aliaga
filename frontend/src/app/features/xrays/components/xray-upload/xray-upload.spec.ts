import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { By } from '@angular/platform-browser';
import { Observable, Subject, of, throwError } from 'rxjs';
import { ToastService } from '../../../../shared/services/toast.service';
import { ToothNumbersInputComponent } from '../../../../shared/ui/tooth-numbers-input/tooth-numbers-input';
import { clinicToday } from '../../../../shared/utils/clinic-date.util';
import { XraysService } from '../../services/xrays.service';
import { xrayFixture } from '../../testing';
import { XrayUploadComponent } from './xray-upload';

const jpg = (name = 'molar.jpg') => new File(['foto'], name, { type: 'image/jpeg' });
const pdf = () => new File(['%PDF-'], 'informe.pdf', { type: 'application/pdf' });

function setup() {
  let id = 0;
  const service = {
    startUploads: vi.fn((_patientId: string, files: { hasThumbnail: boolean }[]) =>
      of(
        files.map((f) => {
          id += 1;
          return {
            id: `x${id}`,
            uploadUrl: `put:${id}`,
            thumbnailUploadUrl: f.hasThumbnail ? `mini:${id}` : null,
          };
        }),
      ),
    ),
    uploadFile: vi.fn((_url: string, _file: Blob, _type: string): Observable<number> => of(100)),
    complete: vi.fn(() => of(xrayFixture())),
  };
  TestBed.configureTestingModule({ providers: [{ provide: XraysService, useValue: service }] });
  const fixture = TestBed.createComponent(XrayUploadComponent);
  fixture.componentRef.setInput('patientId', 'p1');
  fixture.detectChanges();
  const component = fixture.componentInstance;
  const saved = vi.fn();
  component.saved.subscribe(saved);
  const root = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 3; i += 1) {
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  const add = async (...files: File[]) => {
    component.add(files);
    await settle();
  };
  const button = (text: string) =>
    [...root.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === text,
    ) as HTMLButtonElement;
  const save = async () => {
    root.querySelector<HTMLButtonElement>('.upload__btn--primary')!.click();
    await settle();
  };
  const toast = () => TestBed.inject(ToastService).current()?.message;
  return { fixture, component, service, saved, root, settle, add, button, save, toast };
}

describe('XrayUploadComponent', () => {
  beforeEach(() => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('jsdom')));
    URL.createObjectURL = vi.fn(() => 'blob:mini');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('no ocupa lugar hasta que hay archivos', () => {
    const { root, component } = setup();

    expect(root.querySelector('.upload')).toBeNull();
    expect(component.hasUnsavedChanges()).toBe(false);
  });

  it('sube al elegir, y guarda cada una con la fecha, sus piezas y su nota', async () => {
    const { add, service, root, fixture, component, save, saved, toast } = setup();

    await add(jpg(), pdf());
    expect(service.startUploads).toHaveBeenCalledWith('p1', [
      { fileName: 'molar.jpg', contentType: 'image/jpeg', sizeBytes: 4, hasThumbnail: true },
      {
        fileName: 'informe.pdf',
        contentType: 'application/pdf',
        sizeBytes: 5,
        hasThumbnail: false,
      },
    ]);
    expect(service.uploadFile).toHaveBeenCalledWith('put:1', expect.any(File), 'image/jpeg');
    expect(root.textContent).toContain('Lista para guardar');
    expect(root.querySelector('.upload__btn--primary')?.textContent?.trim()).toBe(
      'Guardar 2 radiografías',
    );
    expect(component.hasUnsavedChanges()).toBe(true);

    const teeth = fixture.debugElement.query(By.directive(ToothNumbersInputComponent));
    (teeth.componentInstance as ToothNumbersInputComponent).teeth.set([36]);
    const notes = root.querySelector<HTMLInputElement>('input[id^="xray-notes-"]')!;
    notes.value = '  Control  post ';
    notes.dispatchEvent(new Event('input'));
    await save();

    const takenDate = clinicToday();
    expect(service.complete).toHaveBeenCalledWith('p1', 'x1', {
      takenDate,
      toothNumbers: [36],
      notes: 'Control post',
    });
    expect(service.complete).toHaveBeenCalledWith('p1', 'x2', {
      takenDate,
      toothNumbers: [],
      notes: undefined,
    });
    expect(saved).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.upload')).toBeNull();
    expect(toast()).toBe('Se guardaron 2 radiografías.');
  });

  it('manda la miniatura si el navegador pudo generarla, y la muestra', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 10, height: 10, close: vi.fn() }),
    );
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const toBlob = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((done, type) => done(new Blob(['mini'], { type })));
    const { add, service, root } = setup();

    await add(jpg());

    expect(service.uploadFile).toHaveBeenCalledWith('mini:1', expect.any(Blob), 'image/jpeg');
    expect(root.querySelector<HTMLImageElement>('.upload__preview img')?.src).toBe('blob:mini');
    context.mockRestore();
    toBlob.mockRestore();
  });

  it('un archivo no admitido lo dice en su fila y no se sube', async () => {
    const { add, service, root, button, fixture, component } = setup();

    await add(new File(['x'], 'video.mp4', { type: 'video/mp4' }));

    expect(service.startUploads).not.toHaveBeenCalled();
    expect(root.querySelector('.upload__error')?.textContent).toContain('Usa JPG, PNG, WebP o PDF');
    expect(root.querySelector('.upload__btn--primary')).toBeNull();
    expect(component.hasUnsavedChanges()).toBe(false);
    button('Cerrar').click();
    fixture.detectChanges();
    expect(root.querySelector('.upload')).toBeNull();
  });

  it('muestra el avance; Guardar espera a que termine y no se repite', async () => {
    const { add, service, root, settle, save, fixture, component } = setup();
    const upload = new Subject<number>();
    service.uploadFile.mockReturnValue(upload);

    await add(pdf());
    upload.next(45);
    fixture.detectChanges();
    expect(root.querySelector('.upload__status')?.textContent).toBe('45 %');

    await save();
    expect(root.querySelector('.upload__btn--primary')?.textContent?.trim()).toBe('Guardando...');
    await save();
    // Mientras guarda no se suman otras.
    component.add([jpg()]);
    expect(service.complete).not.toHaveBeenCalled();

    upload.complete();
    await settle();
    expect(service.complete).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.upload')).toBeNull();
  });

  it('si una falla, guarda las demás y dice cuántas faltan; Reintentar la vuelve a subir', async () => {
    const { add, service, root, save, saved, button, settle, toast } = setup();
    service.uploadFile.mockImplementation((url: string) =>
      url === 'put:2' ? throwError(() => new Error('sin conexión')) : of(100),
    );

    await add(pdf(), pdf(), pdf());
    expect(root.querySelector('.upload__error')?.textContent).toContain('No se pudo subir');
    // Al guardar vuelve a intentar la que falló: otra vez sin suerte.
    service.startUploads.mockReturnValueOnce(throwError(() => new Error('sin conexión')));
    await save();

    expect(root.querySelector('output')?.textContent).toBe('Se guardaron 2. Falta 1.');
    expect(saved).toHaveBeenCalledTimes(1);

    button('Reintentar').click();
    await settle();
    expect(root.textContent).toContain('Lista para guardar');
    await save();
    expect(toast()).toBe('Radiografía guardada.');
    expect(root.querySelector('.upload')).toBeNull();
  });

  it('si la API rechaza el archivo hay que subirlo de nuevo; si falló la conexión, solo guardar', async () => {
    const { add, service, root, save, button, fixture } = setup();
    await add(pdf());

    service.complete.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })));
    await save();
    expect(root.querySelector('output')?.textContent).toBe('No se pudo guardar.');
    button('Reintentar').click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Lista para guardar');
    expect(service.startUploads).toHaveBeenCalledTimes(1);

    service.complete.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 422 })));
    await save();
    expect(root.querySelector('.upload__error')?.textContent).toContain(
      'no es una imagen o un PDF válido',
    );
    await save();
    expect(service.startUploads).toHaveBeenCalledTimes(2);
    expect(root.querySelector('.upload')).toBeNull();
  });

  it('si la limpieza ya borró la subida, Guardar la sube otra vez', async () => {
    const { add, service, root, save } = setup();
    await add(pdf());
    service.complete.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 404 })));
    await save();
    expect(root.querySelector('.upload__error')?.textContent).toContain('Pasó mucho tiempo');
    await save();
    expect(service.startUploads).toHaveBeenCalledTimes(2);
    expect(root.querySelector('.upload')).toBeNull();
  });

  it('con una fecha futura, una pieza a medias o HTML en la nota no guarda', async () => {
    const { add, service, root, save, fixture } = setup();
    await add(pdf());
    const date = root.querySelector<HTMLInputElement>('#xray-upload-date')!;
    const setDate = (value: string) => {
      date.value = value;
      date.dispatchEvent(new Event('input'));
    };

    setDate('2999-01-01');
    await save();
    expect(root.querySelector('#xray-upload-date-error')?.textContent?.trim()).toBe(
      'La fecha no puede ser futura.',
    );

    setDate('2026-10-12');
    const teeth = fixture.debugElement.query(By.directive(ToothNumbersInputComponent))
      .componentInstance as ToothNumbersInputComponent;
    teeth.problem.set('La pieza 19 no existe.');
    await save();
    teeth.problem.set(null);

    const notes = root.querySelector<HTMLInputElement>('input[id^="xray-notes-"]')!;
    notes.value = '<b>x</b>';
    notes.dispatchEvent(new Event('input'));
    await save();

    expect(service.complete).not.toHaveBeenCalled();
  });

  it('quitar una corta su subida; Cancelar las quita todas', async () => {
    const { add, service, root, fixture, button } = setup();
    let cancelled = 0;
    service.uploadFile.mockImplementation(
      () =>
        new Observable<number>((subscriber) => {
          subscriber.next(10);
          return () => {
            cancelled += 1;
          };
        }),
    );

    await add(pdf(), pdf());
    root.querySelector<HTMLButtonElement>('[aria-label="Quitar informe.pdf"]')!.click();
    fixture.detectChanges();
    expect(cancelled).toBe(1);
    expect(root.querySelectorAll('.upload__item')).toHaveLength(1);

    button('Cancelar').click();
    fixture.detectChanges();
    expect(cancelled).toBe(2);
    expect(root.querySelector('.upload')).toBeNull();
  });

  it('desde una pedida, cada archivo arranca con sus piezas', async () => {
    const { component, root, settle, fixture } = setup();
    const picker = root.querySelector<HTMLInputElement>('input[type="file"]')!;
    const click = vi.spyOn(picker, 'click').mockImplementation(() => undefined);

    component.pick([36]);
    expect(click).toHaveBeenCalled();
    Object.defineProperty(picker, 'files', { value: [pdf()] });
    picker.dispatchEvent(new Event('change'));
    await settle();

    const teeth = fixture.debugElement.query(By.directive(ToothNumbersInputComponent));
    expect((teeth.componentInstance as ToothNumbersInputComponent).teeth()).toEqual([36]);
  });

  it('más de 20 archivos se piden en tandas', async () => {
    const { add, service } = setup();

    await add(...Array.from({ length: 21 }, pdf));

    expect(service.startUploads.mock.calls.map(([, files]) => files.length)).toEqual([20, 1]);
  });

  it('al pasar a otro paciente no queda nada del anterior', async () => {
    const { add, fixture, component } = setup();
    await add(pdf());

    fixture.componentRef.setInput('patientId', 'p2');
    fixture.detectChanges();

    expect(component.hasUnsavedChanges()).toBe(false);
  });
});
