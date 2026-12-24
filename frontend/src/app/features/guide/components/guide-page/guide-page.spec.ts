import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { GuidePageComponent } from './guide-page';
import { AuthService } from '../../../../auth/application/auth.service';
import type { AuthenticatedUser } from '../../../../auth/models/authenticated-user.model';
import { ToastService } from '../../../../shared/services/toast.service';
import { PatientsService } from '../../../patients/services/patients.service';
import { DoctorProfileService } from '../../../settings/services/doctor-profile.service';
import { PushNotificationsService, type PushFailure, type PushStatus } from '../../../pwa/services/push-notifications.service';
import { PwaInstallService } from '../../../pwa/services/pwa-install.service';

interface Options {
  user?: Partial<AuthenticatedUser>;
  url?: string;
  push?: PushStatus;
  /** Sin esto, una computadora. */
  device?: { isIos?: boolean; standalone?: boolean; canPrompt?: boolean; browser?: string };
}

async function setup(options: Options = {}) {
  const currentUser = signal<Partial<AuthenticatedUser>>({
    role: 'patient',
    displayName: 'María Quispe',
    phone: '+59171234567',
    phoneShared: false,
    loginPhone: null,
    guideSeenAt: null,
    ...options.user,
  });
  const auth = {
    currentUser,
    markGuideSeen: vi.fn(async () => currentUser.update((u) => ({ ...u, guideSeenAt: '2026-12-24T10:00:00Z' }))),
    setPhone: vi.fn((phone: string | null) => currentUser.update((u) => ({ ...u, phone, phoneShared: false }))),
  };
  const patients = { updateMyContact: vi.fn((data: { phone?: string }) => of(data)) };
  const doctors = { updateMine: vi.fn((data: { phone?: string }) => of(data)) };
  const status = signal<PushStatus>(options.push ?? 'unavailable');
  const push = {
    status,
    busy: signal(false),
    failure: signal<PushFailure | null>(null),
    enable: vi.fn(async () => status.set('on')),
  };
  const device = options.device;
  const install = {
    isIos: device?.isIos ?? false,
    isHandheld: !!device,
    isStandalone: signal(device?.standalone ?? false),
    canPromptInstall: signal(device?.canPrompt ?? false),
    deviceName: device?.isIos ? 'iPhone' : 'celular',
    browser: device?.browser ?? 'chrome',
    promptInstall: vi.fn(async () => undefined),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter(
        [
          { path: 'dashboard/guia', component: GuidePageComponent },
          { path: 'dashboard', children: [] },
        ],
        withComponentInputBinding(),
      ),
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: AuthService, useValue: auth },
      { provide: PatientsService, useValue: patients },
      { provide: DoctorProfileService, useValue: doctors },
      { provide: PushNotificationsService, useValue: push },
      { provide: PwaInstallService, useValue: install },
    ],
  });
  const harness = await RouterTestingHarness.create(options.url ?? '/dashboard/guia');
  const root = harness.fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await harness.fixture.whenStable();
    harness.detectChanges();
  };
  const text = (selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  const click = async (label: string) => {
    [...root.querySelectorAll<HTMLElement>('button, .btn')].find((b) => b.textContent?.trim().includes(label))!.click();
    await settle();
  };
  const type = (digits: string) => {
    const input = root.querySelector<HTMLInputElement>('.phone-input__national')!;
    input.value = digits;
    input.dispatchEvent(new Event('input'));
    harness.detectChanges();
  };
  await settle();
  return { root, auth, patients, doctors, push, install, text, click, type, settle, url: () => TestBed.inject(Router).url };
}

const DOCTOR = { role: 'odontologist' } as const;
const SEEN = { guideSeenAt: '2026-12-01T10:00:00Z' };

describe('GuidePageComponent', () => {
  describe('abrirla, saltarla y retomarla', () => {
    it('la primera vez: empieza por el teléfono y ya queda como vista', async () => {
      const { auth, text } = await setup();

      expect(text('h1')).toBe('Primeros pasos');
      expect(text('h2')).toBe('¿Este es tu WhatsApp?');
      expect(auth.markGuideSeen).toHaveBeenCalledTimes(1);
    });

    it('«Más tarde» va a Inicio y dice dónde quedó', async () => {
      const { click, url } = await setup();

      await click('Más tarde');

      expect(url()).toBe('/dashboard');
      expect(TestBed.inject(ToastService).current()?.message).toContain('está en Mis datos');
    });

    it('al volver se llama «Guía de uso», empieza por el panel y no repite el aviso', async () => {
      const { text, click, url } = await setup({ user: { ...DOCTOR, ...SEEN } });
      expect(text('h1')).toBe('Guía de uso');
      expect(text('h2')).toBe('Qué puedes hacer en tu panel');

      await click('Ir a Inicio');

      expect(url()).toBe('/dashboard');
      expect(TestBed.inject(ToastService).current()).toBeNull();
    });

    it('al volver sin teléfono, empieza por el teléfono', async () => {
      const { text } = await setup({ user: { ...DOCTOR, ...SEEN, phone: null } });

      expect(text('h2')).toBe('¿Cuál es tu WhatsApp?');
    });

    it('los pasos van en la dirección, y al cambiar el foco va a lo nuevo', async () => {
      const { root, text, click, url, settle } = await setup();
      expect(document.activeElement).not.toBe(root.querySelector('.guide__body'));

      await click('Siguiente: Tu panel');
      expect(url()).toBe('/dashboard/guia?paso=panel');
      expect(text('[aria-current="step"] .guide__label')).toBe('Tu panel');

      root.querySelector<HTMLAnchorElement>('.guide__tab[href$="paso=avisos"]')!.click();
      await settle();
      expect(url()).toBe('/dashboard/guia?paso=avisos');

      await click('Anterior');
      expect(url()).toBe('/dashboard/guia?paso=app');
    });

    it('un paso que no existe abre el primero', async () => {
      const { text } = await setup({ url: '/dashboard/guia?paso=otro' });

      expect(text('h2')).toBe('¿Este es tu WhatsApp?');
    });

    it('el último paso termina en Inicio', async () => {
      const { click, url } = await setup({ url: '/dashboard/guia?paso=avisos' });

      await click('Terminar');

      expect(url()).toBe('/dashboard');
    });

    it('marca lo que ya está hecho', async () => {
      const { root } = await setup({ device: { standalone: true }, push: 'on' });

      const done = [...root.querySelectorAll('.guide__tab')].map((tab) => !!tab.querySelector('.guide__mark--done'));
      expect(done).toEqual([true, false, true, true]);
    });

    it('un solo botón naranja a la vista: si el paso tiene el suyo, «Siguiente» va blanco', async () => {
      const main = (root: HTMLElement) => !!root.querySelector('.guide__btn--main');
      expect(main((await setup()).root)).toBe(false);
      TestBed.resetTestingModule();
      expect(main((await setup({ url: '/dashboard/guia?paso=panel' })).root)).toBe(true);
      TestBed.resetTestingModule();
      const app = await setup({ url: '/dashboard/guia?paso=app', device: { canPrompt: true } });
      expect(main(app.root)).toBe(false);
      TestBed.resetTestingModule();
      const push = await setup({ url: '/dashboard/guia?paso=avisos', device: {}, push: 'off' });
      expect(main(push.root)).toBe(false);
    });
  });

  describe('tu teléfono', () => {
    it('«Sí, es este» sigue sin volver a guardar', async () => {
      const { text, click, patients, url } = await setup();
      expect(text('.number')).toBe('+591 71234567');

      await click('Sí, es este');

      expect(patients.updateMyContact).not.toHaveBeenCalled();
      expect(url()).toBe('/dashboard/guia?paso=panel');
    });

    it('si falta, el paciente lo escribe aquí y la sesión se entera', async () => {
      const { click, type, patients, auth, url } = await setup({ user: { phone: null } });

      type('70099887');
      await click('Guardar número');

      expect(patients.updateMyContact).toHaveBeenCalledWith({ phone: '+59170099887' });
      expect(auth.setPhone).toHaveBeenCalledWith('+59170099887');
      expect(url()).toBe('/dashboard/guia?paso=panel');
    });

    it('el doctor lo guarda en su perfil', async () => {
      const { click, type, doctors } = await setup({ user: { ...DOCTOR, phone: null } });

      type('70099887');
      await click('Guardar número');

      expect(doctors.updateMine).toHaveBeenCalledWith({ phone: '+59170099887' });
    });

    it('vacío o a medias no se manda', async () => {
      const { click, type, text, patients } = await setup({ user: { phone: null } });

      await click('Guardar número');
      expect(text('[role="alert"]')).toBe('Escribe tu número.');
      type('7123');
      await click('Guardar número');
      expect(text('[role="alert"]')).toContain('no está completo');

      expect(patients.updateMyContact).not.toHaveBeenCalled();
    });

    it('si ya está en otra ficha, lo dice y ofrece escribirle a la clínica', async () => {
      const { root, click, type, text, patients, url } = await setup();
      const message = 'Ese número ya está en otra ficha. Escríbele a la clínica para corregirlo.';
      patients.updateMyContact.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 409, error: { message } })),
      );

      await click('Cambiar');
      type('70099887');
      await click('Guardar número');

      expect(text('[role="alert"]')).toBe(message);
      expect(root.querySelector('a.btn')?.getAttribute('href')).toContain('wa.me');
      expect(url()).toBe('/dashboard/guia');

      await click('Cancelar');
      expect(text('.number')).toBe('+591 71234567');
      expect(text('[role="alert"]')).toBeUndefined();
    });

    it('sin conexión, pide intentarlo de nuevo', async () => {
      const { click, text, patients } = await setup({ user: { phone: null, loginPhone: '+59171234567' } });
      patients.updateMyContact.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 0 })));

      await click('Sí, es este');

      expect(text('[role="alert"]')).toContain('Intenta de nuevo');
    });

    it('si entra a su cuenta con ese número, no lo cambia aquí; si su ficha no lo tiene, lo guarda', async () => {
      const { root, click, text, patients } = await setup({ user: { phone: null, loginPhone: '+59171234567' } });
      expect(root.textContent).not.toContain('Cambiar');
      expect(text('.note')).toContain('Entras a tu cuenta con este número');

      await click('Sí, es este');

      expect(patients.updateMyContact).toHaveBeenCalledWith({ phone: '+59171234567' });
    });

    it.each([
      ['patient', 'pídele a la clínica'],
      ['odontologist', 'avísale al administrador'],
    ] as const)('repetido en otra ficha (%s): explica por qué no lo reconocen', async (role, hint) => {
      const { text, click } = await setup({ user: { role, phoneShared: true } });

      expect(text('h2')).toBe('Tu número está repetido');
      expect(text('.lead')).toContain(hint);
      await click('Poner otro número');
      expect(text('h2')).toBe('¿Cuál es tu WhatsApp?');
    });
  });

  describe('tu panel', () => {
    it.each([
      ['odontologist', ['Agenda', 'Pacientes', 'Finanzas', 'Mi perfil', 'Asistente'], 'Agendar una cita'],
      ['patient', ['Citas', 'Tratamientos', 'Pagos', 'Mis datos', 'Asistente'], 'Ver tu próxima cita'],
    ] as const)('a %s le explica su panel, con los pasos plegados', async (role, topics, firstTask) => {
      const { root } = await setup({ user: { role }, url: '/dashboard/guia?paso=panel' });

      expect([...root.querySelectorAll('.topic__title')].map((t) => t.textContent)).toEqual([...topics]);
      const task = root.querySelector<HTMLDetailsElement>('details.task')!;
      expect(task.open).toBe(false);
      expect(task.querySelector('summary')?.textContent).toContain(firstTask);
      expect(task.querySelectorAll('.steps__item').length).toBeGreaterThan(1);
      expect(task.querySelector('.steps__number')?.textContent).toBe('1');
    });
  });

  describe('la app', () => {
    const url = '/dashboard/guia?paso=app';

    it('en la computadora no ofrece instalarla: dice cómo desde el celular', async () => {
      const { root, text } = await setup({ url });

      expect(text('h2')).toBe('Instala la app desde tu celular');
      expect(root.querySelector('app-guide-on-phone')?.textContent).toContain(`${location.host}/dashboard`);
      expect(root.querySelector('app-pwa-install-steps')).toBeNull();
    });

    it('instala con un toque donde el navegador lo permite', async () => {
      const { click, install } = await setup({ url, device: { canPrompt: true } });

      await click('Instalar');

      expect(install.promptInstall).toHaveBeenCalledTimes(1);
    });

    it('si no, los pasos de ese navegador', async () => {
      const { root, text } = await setup({ url, device: { isIos: true, browser: 'safari' } });

      expect(text('h2')).toBe('Instala la app en este iPhone');
      expect(root.querySelector('app-pwa-install-steps')?.textContent).toContain('Agregar a Inicio');
    });

    it('ya instalada, lo dice', async () => {
      const { text } = await setup({ url, device: { standalone: true } });

      expect(text('h2')).toBe('Ya tienes la app instalada');
    });
  });

  describe('avisos', () => {
    const url = '/dashboard/guia?paso=avisos';

    it('en la computadora no los ofrece, ni aunque el navegador pueda', async () => {
      const { text, root } = await setup({ url, push: 'off' });

      expect(text('h2')).toBe('Activa los avisos desde tu celular');
      expect(root.textContent).not.toContain('Activar avisos');
    });

    it('los activa y deja mandar uno de prueba', async () => {
      const { click, push, text, root } = await setup({ url, device: {}, push: 'off' });

      await click('Activar avisos');

      expect(push.enable).toHaveBeenCalledTimes(1);
      expect(text('h2')).toBe('Los avisos están activados');
      expect(root.querySelector('.push__test button')?.textContent).toContain('Enviar aviso de prueba');
    });

    it('si no se pudieron activar, dice por qué', async () => {
      const { push, text, settle } = await setup({ url, device: {}, push: 'off' });

      push.failure.set('enable');
      await settle();

      expect(text('[role="alert"]')).toContain('No se pudieron activar');
    });

    it('en el iPhone sin instalar manda al paso de la app', async () => {
      const { root, text, settle, url: current } = await setup({ url, device: { isIos: true }, push: 'needs-install' });
      expect(text('.lead')).toContain('En el iPhone se activan desde la app');

      root.querySelector<HTMLAnchorElement>('a.btn')!.click();
      await settle();

      expect(current()).toBe('/dashboard/guia?paso=app');
    });

    it.each([
      ['blocked', {}, 'Los avisos están bloqueados'],
      ['needs-update', { isIos: true }, 'Actualiza tu iPhone'],
      ['checking', {}, 'Avisos'],
      ['unavailable', {}, 'Aquí no se pueden activar los avisos'],
    ] as const)('estado %s', async (push, device, title) => {
      const { text } = await setup({ url, device, push });

      expect(text('h2')).toBe(title);
    });

    it('en el navegador de otra app, manda a Chrome', async () => {
      const { text } = await setup({ url, device: { browser: 'embedded' }, push: 'unavailable' });

      expect(text('.lead')).toContain('Abre la página en Chrome');
    });
  });
});
