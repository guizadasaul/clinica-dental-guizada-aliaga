import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PwaSheetHostComponent } from './pwa-sheet-host';
import { PwaSheetService } from '../../services/pwa-sheet.service';
import { PushNotificationsService } from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { ScrollLockService } from '../../../../shared/services/scroll-lock.service';

describe('PwaSheetHostComponent', () => {
  function setup() {
    TestBed.configureTestingModule({
      imports: [PwaSheetHostComponent],
      providers: [
        {
          provide: PushNotificationsService,
          useValue: { status: signal('off'), busy: signal(false), failure: signal(null) },
        },
        {
          provide: PwaInstallService,
          useValue: {
            isIos: true,
            deviceName: 'iPhone',
            browser: 'safari',
            isStandalone: signal(false),
          },
        },
        { provide: ScrollLockService, useValue: { lock: vi.fn(), unlock: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(PwaSheetHostComponent);
    fixture.detectChanges();
    return {
      fixture,
      root: fixture.nativeElement as HTMLElement,
      sheet: TestBed.inject(PwaSheetService),
    };
  }

  it('sin hoja pedida no dibuja nada', () => {
    expect(setup().root.querySelector('app-pwa-sheet')).toBeNull();
  });

  it('dibuja la hoja pedida y la cierra desde la propia hoja', () => {
    const { fixture, root, sheet } = setup();

    sheet.open('install');
    fixture.detectChanges();
    expect(root.querySelector('app-pwa-sheet h2')?.textContent).toContain('Instala la app');

    root.querySelector<HTMLButtonElement>('.sheet__close')!.click();
    fixture.detectChanges();
    expect(sheet.mode()).toBeNull();
    expect(root.querySelector('app-pwa-sheet')).toBeNull();
  });

  it('cambia a la hoja de notificaciones', () => {
    const { fixture, root, sheet } = setup();

    sheet.open('notifications');
    fixture.detectChanges();

    expect(root.querySelector('app-pwa-sheet h2')?.textContent).toContain('Notificaciones');
  });
});
