import { TestBed } from '@angular/core/testing';
import { ToastHostComponent } from './toast-host';
import { ToastService } from '../../services/toast.service';

describe('ToastHostComponent', () => {
  it('muestra el aviso con Deshacer y lo cierra', async () => {
    const fixture = TestBed.createComponent(ToastHostComponent);
    const toasts = TestBed.inject(ToastService);
    const undo = vi.fn();

    toasts.show('Comentario oculto', { undo });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Comentario oculto');

    (el.querySelector('.toast__undo') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(el.querySelector('.toast')).toBeNull();
  });

  it('la X cierra sin deshacer', () => {
    const fixture = TestBed.createComponent(ToastHostComponent);
    const toasts = TestBed.inject(ToastService);
    const undo = vi.fn();
    toasts.show('Pago registrado', { undo });
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('.toast__close') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(undo).not.toHaveBeenCalled();
    expect(toasts.current()).toBeNull();
  });
});
