import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SwUpdate, type VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { AppUpdateService } from './app-update.service';
import { RELOAD_PAGE } from '../pwa.tokens';

function setup(isEnabled = true) {
  const versionUpdates = new Subject<VersionEvent>();
  const unrecoverable = new Subject<{ type: 'UNRECOVERABLE_STATE'; reason: string }>();
  const swUpdate = {
    isEnabled,
    versionUpdates,
    unrecoverable,
    checkForUpdate: vi.fn().mockResolvedValue(false),
    activateUpdate: vi.fn().mockResolvedValue(true),
  };
  const reload = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: SwUpdate, useValue: swUpdate },
      { provide: RELOAD_PAGE, useValue: reload },
    ],
  });
  const service = TestBed.inject(AppUpdateService);
  return { service, swUpdate, versionUpdates, unrecoverable, reload };
}

const versionReady: VersionEvent = {
  type: 'VERSION_READY',
  currentVersion: { hash: 'a' },
  latestVersion: { hash: 'b' },
};

describe('AppUpdateService', () => {
  afterEach(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('marca la versión nueva solo cuando ya está lista, no mientras se descarga', () => {
    const { service, versionUpdates } = setup();

    versionUpdates.next({ type: 'VERSION_DETECTED', version: { hash: 'b' } });
    expect(service.updateReady()).toBe(false);

    versionUpdates.next(versionReady);
    expect(service.updateReady()).toBe(true);
  });

  it('actualizar activa la versión nueva y recarga la página', async () => {
    const { service, swUpdate, reload } = setup();

    await service.applyUpdate();

    expect(swUpdate.activateUpdate).toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('si activar falla, recarga igual: al recargar entra la versión nueva', async () => {
    const { service, swUpdate, reload } = setup();
    swUpdate.activateUpdate.mockRejectedValueOnce(new Error('sin red'));

    await expect(service.applyUpdate()).rejects.toThrow('sin red');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('cerrar el aviso lo oculta sin recargar', () => {
    const { service, versionUpdates, reload } = setup();
    versionUpdates.next(versionReady);

    service.dismiss();

    expect(service.updateReady()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('con el caché roto recarga la página', () => {
    const { unrecoverable, reload } = setup();

    unrecoverable.next({ type: 'UNRECOVERABLE_STATE', reason: 'faltan archivos' });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('al volver a la app busca si hubo un deploy mientras estaba en segundo plano', () => {
    const { swUpdate } = setup();
    const doc = TestBed.inject(DOCUMENT);

    Object.defineProperty(doc, 'visibilityState', { value: 'hidden', configurable: true });
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(swUpdate.checkForUpdate).not.toHaveBeenCalled();

    Object.defineProperty(doc, 'visibilityState', { value: 'visible', configurable: true });
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(swUpdate.checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('sin service worker (ng serve, navegador viejo) no escucha nada', () => {
    const { service, versionUpdates, swUpdate } = setup(false);

    versionUpdates.next(versionReady);
    document.dispatchEvent(new Event('visibilitychange'));

    expect(service.updateReady()).toBe(false);
    expect(swUpdate.checkForUpdate).not.toHaveBeenCalled();
  });
});
