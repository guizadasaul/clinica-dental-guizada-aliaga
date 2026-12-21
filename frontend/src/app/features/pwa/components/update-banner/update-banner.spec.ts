import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UpdateBannerComponent } from './update-banner';
import { AppUpdateService } from '../../services/app-update.service';

function setup(ready: boolean) {
  const updates = {
    updateReady: signal(ready),
    applyUpdate: vi.fn().mockReturnValue(new Promise<void>(() => undefined)),
    dismiss: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [UpdateBannerComponent],
    providers: [{ provide: AppUpdateService, useValue: updates }],
  });
  const fixture = TestBed.createComponent(UpdateBannerComponent);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, updates };
}

describe('UpdateBannerComponent', () => {
  it('sin versión nueva no muestra nada', () => {
    const { root } = setup(false);

    expect(root.querySelector('.update')).toBeNull();
  });

  it('con versión nueva la anuncia sin robar el foco', () => {
    const { root } = setup(true);

    // <output>: rol status nativo, se anuncia sin mover el foco.
    const banner = root.querySelector('.update');
    expect(banner?.tagName).toBe('OUTPUT');
    expect(banner?.textContent).toContain('Hay una versión nueva de la app.');
  });

  it('Actualizar responde al primer toque y no se dispara dos veces', () => {
    const { fixture, root, updates } = setup(true);
    const button = root.querySelector<HTMLButtonElement>('.update__btn')!;

    button.click();
    button.click();
    fixture.detectChanges();

    expect(updates.applyUpdate).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain('Actualizando…');
  });

  it('la ✕ cierra el aviso', () => {
    const { root, updates } = setup(true);

    root.querySelector<HTMLButtonElement>('.update__close')!.click();

    expect(updates.dismiss).toHaveBeenCalled();
  });
});
