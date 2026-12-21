import { TestBed } from '@angular/core/testing';
import { ToastService } from './toast.service';

describe('ToastService', () => {
  let service: ToastService;

  beforeEach(() => {
    vi.useFakeTimers();
    service = TestBed.inject(ToastService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('muestra el aviso y lo cierra solo', () => {
    service.show('Comentario aprobado', { durationMs: 1000 });
    expect(service.current()?.message).toBe('Comentario aprobado');
    expect(service.current()?.canUndo).toBe(false);

    vi.advanceTimersByTime(1000);
    expect(service.current()).toBeNull();
  });

  it('un aviso nuevo reemplaza al anterior y su temporizador', () => {
    service.show('Primero', { durationMs: 1000 });
    vi.advanceTimersByTime(800);
    service.show('Segundo', { durationMs: 1000 });
    vi.advanceTimersByTime(500);
    expect(service.current()?.message).toBe('Segundo');
  });

  it('deshacer corre una sola vez aunque se toque dos veces', async () => {
    const undo = vi.fn();
    service.show('Comentario rechazado', { undo });
    expect(service.current()?.canUndo).toBe(true);

    await Promise.all([service.undo(), service.undo()]);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(service.current()).toBeNull();
  });
});
