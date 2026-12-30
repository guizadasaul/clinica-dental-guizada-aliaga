import { TestBed } from '@angular/core/testing';
import { PwaInstallService } from '../../services/pwa-install.service';
import { LogoutDialogComponent } from './logout-dialog';

function setup() {
  TestBed.configureTestingModule({
    imports: [LogoutDialogComponent],
    providers: [{ provide: PwaInstallService, useValue: { deviceName: 'iPhone' } }],
  });
  const fixture = TestBed.createComponent(LogoutDialogComponent);
  const answers: boolean[] = [];
  fixture.componentInstance.answered.subscribe((leave) => answers.push(leave));
  fixture.detectChanges();
  return { root: fixture.nativeElement as HTMLElement, answers };
}

describe('LogoutDialogComponent', () => {
  it('dice qué se pierde y en qué aparato', () => {
    const { root } = setup();

    expect(root.textContent).toContain('dejas de recibir avisos en este iPhone');
  });

  it('cada botón responde lo que dice', () => {
    const { root, answers } = setup();

    root.querySelector<HTMLButtonElement>('.logout__leave')!.click();
    root.querySelector<HTMLButtonElement>('.logout__stay')!.click();

    expect(answers).toEqual([true, false]);
  });

  it('Escape y tocar afuera dejan la sesión abierta; tocar la ventana no hace nada', () => {
    const { root, answers } = setup();
    const backdrop = root.querySelector<HTMLElement>('.logout')!;

    root.querySelector<HTMLElement>('.logout__panel')!.click();
    expect(answers).toEqual([]);

    backdrop.click();
    backdrop.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(answers).toEqual([false, false]);
  });
});
