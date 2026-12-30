import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { Observable, Subject, of, throwError } from 'rxjs';
import { DoctorProfileComponent } from './doctor-profile';
import { DoctorCardComponent } from '../doctor-card/doctor-card';
import { DoctorRowsComponent } from '../doctor-rows/doctor-rows';
import { DoctorProfileService } from '../../services/doctor-profile.service';
import { WhatsappAssistantService } from '../../services/whatsapp-assistant.service';
import type { DoctorProfile, UpdateDoctorProfileRequest } from '../../models/doctor-profile.model';
import { AuthService } from '../../../../auth/application/auth.service';
import { UNSAVED_CHANGES_MESSAGE } from '../../../../core/guards/unsaved-changes.guard';
import { PushNotificationsService } from '../../../pwa/services/push-notifications.service';
import { PwaInstallService } from '../../../pwa/services/pwa-install.service';

const PROFILE: DoctorProfile = {
  id: 'doctor-1',
  displayName: 'Dr. Saul Guizada',
  firstName: 'Saul',
  lastNamePaternal: 'Guizada',
  lastNameMaternal: null,
  email: 'saul@clinica.test',
  phone: '+59171234567',
  specialty: 'General',
  photoUrl: null,
  isBookable: true,
  bio: null,
  color: '#2563eb',
  scheduleBlocks: [{ weekday: 1, start: '08:00', end: '12:00' }],
};

type RowId = 'displayName' | 'specialty' | 'names' | 'bio' | 'phone' | 'color' | 'schedule';

interface SetupOptions {
  getMine?: Observable<DoctorProfile>;
  /** Lo que responde el PATCH; por defecto, el perfil con el cambio aplicado. */
  updateMine?: Observable<DoctorProfile>;
  /** El navegador de una computadora, no el celular. */
  computer?: boolean;
}

function setup(options: SetupOptions = {}) {
  const loaded = options.getMine ?? of(PROFILE);
  const profile = {
    getMine: vi.fn().mockReturnValue(loaded),
    updateMine: vi.fn(
      (changes: UpdateDoctorProfileRequest): Observable<DoctorProfile> =>
        options.updateMine ?? of({ ...PROFILE, ...changes }),
    ),
  };
  const auth = {
    currentUser: signal({ displayName: 'Dr. Saul Guizada', role: 'odontologist' }),
    setDisplayName: vi.fn(),
    setPhone: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
  };
  const canPromptInstall = signal(false);
  TestBed.configureTestingModule({
    imports: [DoctorProfileComponent],
    providers: [
      provideRouter([]),
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: DoctorProfileService, useValue: profile },
      {
        provide: WhatsappAssistantService,
        useValue: { getStatus: () => of({ enabled: true, link: null }) },
      },
      { provide: AuthService, useValue: auth },
      {
        provide: PushNotificationsService,
        useValue: { status: signal('unavailable'), busy: signal(false), receivesHere: () => false },
      },
      {
        provide: PwaInstallService,
        useValue: {
          isIos: false,
          isHandheld: !options.computer,
          isStandalone: signal(false),
          canPromptInstall,
          needsManualInstall: signal(false),
          canInstall: computed(() => canPromptInstall()),
          promptInstall: vi.fn(async () => true),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(DoctorProfileComponent);
  const root = fixture.nativeElement as HTMLElement;
  const el = <T extends Element>(selector: string) => root.querySelector(selector) as T;
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  const type = (selector: string, value: string) => {
    const input = el<HTMLInputElement>(selector);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const toggle = (row: RowId) => el<HTMLButtonElement>(`[data-toggle="${row}"]`);
  const editor = (row: RowId) => el<HTMLElement>(`[data-editor="${row}"]`);
  /** Deja llegar el perfil (la primera vez) y abre la fila. */
  const open = async (row: RowId) => {
    await settle();
    toggle(row).click();
    await settle();
  };
  const save = async () => {
    el<HTMLButtonElement>('[data-action="save"]').click();
    await settle();
  };
  const cancel = async () => {
    el<HTMLButtonElement>('[data-action="cancel"]').click();
    await settle();
  };
  /** Lo que se lee en la fila cerrada, sin el nombre de los íconos. */
  const value = (row: RowId | 'email') => {
    const copy = el<HTMLElement>(`[data-row="${row}"] .row__value`)?.cloneNode(true) as
      HTMLElement | undefined;
    copy?.querySelectorAll('.material-symbols-outlined').forEach((icon) => icon.remove());
    return copy?.textContent?.replace(/\s+/g, ' ').trim();
  };
  return {
    fixture,
    root,
    profile,
    auth,
    el,
    settle,
    type,
    toggle,
    editor,
    open,
    save,
    cancel,
    value,
  };
}

/** Las reglas compiladas del perfil, su tarjeta y sus filas, con los espacios normalizados. */
function compiledCss(): string {
  return [DoctorProfileComponent, DoctorCardComponent, DoctorRowsComponent]
    .flatMap((type) => (type as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles)
    .join('\n')
    .replaceAll(/\s+/g, ' ');
}

describe('DoctorProfileComponent («Mi perfil» del doctor)', () => {
  describe('carga', () => {
    it('muestra la tarjeta de identidad y cada dato en su fila, sin ningún campo abierto', async () => {
      const { root, el, settle, value } = setup();
      await settle();

      expect(el('h1').textContent?.replace(/\s+/g, ' ').trim()).toBe('Mi perfil: Dr. Saul Guizada');
      expect(el('.who__avatar').textContent?.trim()).toBe('SG');
      expect(el('.who__specialty').textContent).toContain('General');
      expect(el('.who__state').textContent).toContain(
        'Los pacientes te ven en la web para reservar',
      );
      expect([...root.querySelectorAll('.group__title')].map((h) => h.textContent?.trim())).toEqual(
        ['Cómo te ven los pacientes', 'Tus datos', 'Tu agenda'],
      );
      expect(value('displayName')).toBe('Dr. Saul Guizada');
      expect(value('specialty')).toBe('General');
      expect(value('names')).toBe('Saul Guizada');
      expect(value('phone')).toBe('+591 71234567');
      expect(value('color')).toBe('Azul');
      expect(value('schedule')).toBe('Lunes · 08:00 a 12:00');
      expect(root.querySelector('input, textarea')).toBeNull();
    });

    it('el correo es solo lectura: dice con qué entra y no tiene botón', async () => {
      const { root, settle, value } = setup();
      await settle();

      expect(value('email')).toBe(
        'saul@clinica.test Con este correo entras; lo cambia el administrador.',
      );
      expect(root.querySelector('[data-row="email"] button')).toBeNull();
      expect(root.querySelector('input[type="email"]')).toBeNull();
    });

    it('lo que falta se dice en la fila y el botón pasa a «Agregar»', async () => {
      const { settle, toggle, value } = setup({
        getMine: of({
          ...PROFILE,
          email: null,
          phone: null,
          specialty: null,
          firstName: null,
          lastNamePaternal: null,
          color: '#123456',
          scheduleBlocks: [],
        }),
      });
      await settle();

      expect(value('email')).toBe('Sin correo');
      expect(value('phone')).toBe('Todavía no lo registraste');
      expect(toggle('phone').textContent?.replace(/\s+/g, ' ').trim()).toBe('Agregar teléfono');
      expect(value('specialty')).toBe('Todavía no la registraste');
      expect(value('names')).toBe('Todavía no los registraste');
      expect(value('bio')).toBe('Todavía no la registraste');
      expect(value('color')).toBe('Color a medida');
      expect(value('schedule')).toBe('Todavía no cargaste tu horario de atención.');
      expect(toggle('displayName').textContent?.replace(/\s+/g, ' ').trim()).toBe(
        'Cambiar nombre público',
      );
    });

    it('si el administrador no lo tiene como reservable, la tarjeta lo dice', async () => {
      const { el, settle } = setup({ getMine: of({ ...PROFILE, isBookable: false }) });
      await settle();

      expect(el('.who__state').textContent).toContain(
        'No apareces en la web para reservar. Lo activa el administrador.',
      );
      expect(el('.who__state--on')).toBeNull();
    });

    it('mientras carga lo dice; si falla, «Reintentar» vuelve a pedirlo', async () => {
      const loading = setup({ getMine: new Observable<DoctorProfile>(() => undefined) });
      loading.fixture.detectChanges();
      expect(loading.root.textContent).toContain('Cargando tu perfil');
      // El nombre de la tarjeta sale de la sesión mientras llega el perfil.
      expect(loading.el('h1').textContent).toContain('Dr. Saul Guizada');

      TestBed.resetTestingModule();
      const failing = setup({ getMine: throwError(() => new Error('500')) });
      await failing.settle();
      expect(failing.el('[role="alert"]').textContent).toContain('No pudimos cargar tu perfil');

      failing.profile.getMine.mockReturnValue(of(PROFILE));
      failing.el<HTMLButtonElement>('[data-action="retry"]').click();
      await failing.settle();
      expect(failing.value('displayName')).toBe('Dr. Saul Guizada');
    });

    it('en el celular, «La app en este dispositivo» está siempre: cargando, con error y con el perfil', async () => {
      const loading = setup({ getMine: new Observable<DoctorProfile>(() => undefined) });
      loading.fixture.detectChanges();
      expect(loading.root.querySelector('app-pwa-device-section h2')?.textContent).toContain(
        'La app en este dispositivo',
      );

      TestBed.resetTestingModule();
      const failing = setup({ getMine: throwError(() => new Error('500')) });
      await failing.settle();
      expect(failing.root.querySelector('app-pwa-device-section')).not.toBeNull();

      TestBed.resetTestingModule();
      const ready = setup();
      await ready.settle();
      expect(ready.root.querySelectorAll('app-pwa-device-section .device__row')).toHaveLength(2);
    });

    it('«Asistente por WhatsApp» va después de los datos y antes de la app, también en la computadora', async () => {
      const { root, settle } = setup({ computer: true });
      await settle();

      const section = root.querySelector('app-whatsapp-assistant-section');
      expect(section?.querySelector('h2')?.textContent).toContain('Asistente por WhatsApp');
      expect(section?.textContent).toContain('Vincular mi WhatsApp');
      expect(section?.previousElementSibling?.tagName.toLowerCase()).toBe('app-doctor-rows');
    });

    it('en el navegador de la computadora no habla de instalar la app ni de notificaciones', async () => {
      const { root, settle } = setup({ computer: true });
      await settle();

      expect(root.querySelector('.device')).toBeNull();
      expect(root.textContent).not.toMatch(/Instal|Notificaciones/);
    });
  });

  describe('abrir una fila', () => {
    it('«Cambiar» abre el campo en la misma fila, con lo guardado y el foco adentro', async () => {
      const { root, el, open, editor } = setup();
      await open('displayName');

      const input = el<HTMLInputElement>('#displayName');
      expect(editor('displayName').contains(input)).toBe(true);
      expect(input.value).toBe('Dr. Saul Guizada');
      expect(document.activeElement).toBe(input);
      expect(root.querySelectorAll('[data-editor]')).toHaveLength(1);
      // Los dos botones de la fila son nativos y están dentro de ella.
      const buttons = [...editor('displayName').querySelectorAll('button')].map((b) =>
        b.textContent?.trim(),
      );
      expect(buttons).toEqual(['Guardar', 'Cancelar']);
    });

    it.each([
      ['specialty', '#specialty'],
      ['names', '#firstName'],
      ['bio', '#bio'],
      ['phone', '.phone-input__national'],
      ['color', '.color-picker__swatch--active'],
      ['schedule', '.schedule__row select'],
    ] as const)('al abrir «%s» el foco va a su primer campo', async (row, selector) => {
      const { el, open } = setup();
      await open(row);

      expect(el(selector)).not.toBeNull();
      expect(document.activeElement).toBe(el(selector));
    });

    it('sin bloques de horario, el foco va a «Agregar bloque»', async () => {
      const { el, open } = setup({ getMine: of({ ...PROFILE, scheduleBlocks: [] }) });
      await open('schedule');

      expect(document.activeElement).toBe(el('.schedule__add'));
    });

    it('solo hay una abierta a la vez: abrir otra sin haber escrito cierra la primera', async () => {
      const { root, open, editor, toggle, settle } = setup();
      await open('displayName');

      toggle('specialty').click();
      await settle();

      expect(editor('displayName')).toBeNull();
      expect(editor('specialty')).not.toBeNull();
      expect(root.querySelectorAll('[data-editor]')).toHaveLength(1);
    });

    it('si hay algo escrito sin guardar, no lo pierde: avisa en la fila abierta y vuelve a ella', async () => {
      const { el, open, editor, toggle, type, settle } = setup();
      await open('displayName');
      type('#displayName', 'Dra. Ana Pérez');

      toggle('specialty').click();
      await settle();

      expect(editor('specialty')).toBeNull();
      expect(el<HTMLInputElement>('#displayName').value).toBe('Dra. Ana Pérez');
      expect(editor('displayName').querySelector('.editor__error')?.textContent).toContain(
        'Guarda o cancela este cambio antes de cambiar otro dato.',
      );
      expect(document.activeElement).toBe(el('#displayName'));
    });
  });

  describe('llegar con ?editar=horario («Cargar mi horario» del Inicio)', () => {
    // jsdom no implementa scrollIntoView.
    const original = Element.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    beforeEach(() => {
      scrollIntoView.mockClear();
      Element.prototype.scrollIntoView = scrollIntoView;
    });
    afterEach(() => {
      Element.prototype.scrollIntoView = original;
    });

    it('abre el horario cuando el perfil termina de cargar, lo trae a la vista y limpia la URL', async () => {
      const loaded = new Subject<DoctorProfile>();
      const { el, editor, settle } = setup({ getMine: loaded });
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/?editar=horario');
      const navigate = vi.spyOn(router, 'navigate');

      await settle();
      expect(el('.profile__muted').textContent).toContain('Cargando tu perfil');
      expect(editor('schedule')).toBeNull();

      loaded.next(PROFILE);
      loaded.complete();
      await settle();

      expect(editor('schedule')).not.toBeNull();
      expect(document.activeElement).toBe(el('.schedule__row select'));
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
      expect(scrollIntoView.mock.contexts).toEqual([el('[data-row="schedule"]')]);
      expect(navigate).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: { editar: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        }),
      );
      expect(router.url).toBe('/');
    });

    it('si la carga falla, lo abre después de «Reintentar»', async () => {
      const { profile, el, editor, settle } = setup({ getMine: throwError(() => new Error('500')) });
      await TestBed.inject(Router).navigateByUrl('/?editar=horario');
      await settle();
      expect(editor('schedule')).toBeNull();

      profile.getMine.mockReturnValue(of(PROFILE));
      el<HTMLButtonElement>('[data-action="retry"]').click();
      await settle();

      expect(editor('schedule')).not.toBeNull();
      expect(TestBed.inject(Router).url).toBe('/');
    });

    it('con otro valor en «editar» no abre nada ni toca la URL', async () => {
      const { root, settle } = setup();
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/?editar=otra');
      const navigate = vi.spyOn(router, 'navigate');
      await settle();

      expect(root.querySelector('[data-editor]')).toBeNull();
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      expect(router.url).toBe('/?editar=otra');
    });
  });

  describe('guardar', () => {
    it('el nombre público manda solo ese campo, la fila se cierra con el valor nuevo y el menú se entera', async () => {
      const { profile, auth, open, type, save, editor, toggle, value } = setup();
      await open('displayName');

      type('#displayName', '  dra.   ana  pérez ');
      await save();

      expect(profile.updateMine).toHaveBeenCalledTimes(1);
      expect(profile.updateMine).toHaveBeenCalledWith({ displayName: 'Dra. Ana Pérez' });
      expect(editor('displayName')).toBeNull();
      expect(value('displayName')).toBe('Dra. Ana Pérez Guardado');
      expect(auth.setDisplayName).toHaveBeenCalledWith('Dra. Ana Pérez');
      // El teclado vuelve al botón de esa fila.
      expect(document.activeElement).toBe(toggle('displayName'));
    });

    it('la tarjeta de identidad muestra el nombre nuevo y lo anuncia a lectores de pantalla', async () => {
      const { el, open, type, save } = setup();
      await open('displayName');

      type('#displayName', 'Dra. Ana Pérez');
      await save();

      expect(el('h1').textContent).toContain('Dra. Ana Pérez');
      expect(el('.who__avatar').textContent?.trim()).toBe('AP');
      expect(el('output').textContent).toBe('Guardado: Nombre público.');
    });

    it('la especialidad y la presentación mandan cada una lo suyo, normalizado', async () => {
      const { profile, auth, open, type, save, value } = setup();
      await open('specialty');
      type('#specialty', ' ortodoncia ');
      await save();
      expect(profile.updateMine).toHaveBeenLastCalledWith({ specialty: 'Ortodoncia' });
      expect(value('specialty')).toBe('Ortodoncia Guardado');

      await open('bio');
      type('#bio', '  Atiendo   adultos. ');
      await save();
      expect(profile.updateMine).toHaveBeenLastCalledWith({ bio: 'Atiendo adultos.' });
      expect(profile.updateMine).toHaveBeenCalledTimes(2);
      // Solo el nombre público cambia el nombre del menú.
      expect(auth.setDisplayName).not.toHaveBeenCalled();
    });

    it('nombre y apellidos van en una fila y se manda solo lo que cambió', async () => {
      const { profile, open, type, save, value } = setup();
      await open('names');

      type('#lastNameMaternal', ' rojas ');
      await save();

      expect(profile.updateMine).toHaveBeenCalledWith({ lastNameMaternal: 'Rojas' });
      expect(value('names')).toBe('Saul Guizada Rojas Guardado');
    });

    it('el teléfono manda solo el número nuevo', async () => {
      const { profile, open, type, save, value } = setup();
      await open('phone');

      type('.phone-input__national', '70000000');
      await save();

      expect(profile.updateMine).toHaveBeenCalledWith({ phone: '+59170000000' });
      expect(value('phone')).toBe('+591 70000000 Guardado');
    });

    it('el color manda solo el color y la fila dice su nombre', async () => {
      const { profile, el, open, save, value, fixture } = setup();
      await open('color');

      el<HTMLButtonElement>('button.color-picker__swatch:nth-of-type(3)').click();
      fixture.detectChanges();
      expect(el('[data-editor="color"] .editor__hint').textContent).toContain('Elegido: Verde.');
      await save();

      expect(profile.updateMine).toHaveBeenCalledWith({ color: '#16a34a' });
      expect(value('color')).toBe('Verde Guardado');
    });

    it('el horario manda solo los bloques y la fila muestra el resumen nuevo', async () => {
      const { profile, el, open, save, value, fixture } = setup();
      await open('schedule');

      const end = el<HTMLInputElement>('.schedule__row input[type="time"]:last-of-type');
      end.value = '13:30';
      end.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      await save();

      expect(profile.updateMine).toHaveBeenCalledWith({
        scheduleBlocks: [{ weekday: 1, start: '08:00', end: '13:30' }],
      });
      expect(value('schedule')).toBe('Lunes · 08:00 a 13:30 Guardado');
    });

    it('con Enter en un campo de texto también se guarda', async () => {
      const { profile, el, open, type, settle } = setup();
      await open('specialty');

      type('#specialty', 'Endodoncia');
      el<HTMLInputElement>('#specialty').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter' }),
      );
      await settle();

      expect(profile.updateMine).toHaveBeenCalledWith({ specialty: 'Endodoncia' });
    });

    it('guardar sin haber cambiado nada cierra la fila sin llamar a la API', async () => {
      const { profile, open, save, editor, value } = setup();
      await open('specialty');

      await save();

      expect(profile.updateMine).not.toHaveBeenCalled();
      expect(editor('specialty')).toBeNull();
      expect(value('specialty')).toBe('General');
    });

    it('mientras guarda, los botones de la fila no se pueden tocar dos veces', async () => {
      const pending = new Subject<DoctorProfile>();
      const { profile, el, open, type, save, settle, editor } = setup({ updateMine: pending });
      await open('specialty');
      type('#specialty', 'Endodoncia');

      await save();
      const button = el<HTMLButtonElement>('[data-action="save"]');
      expect(button.textContent).toContain('Guardando...');
      expect(button.disabled).toBe(true);
      expect(el<HTMLButtonElement>('[data-action="cancel"]').disabled).toBe(true);
      button.click();
      expect(profile.updateMine).toHaveBeenCalledTimes(1);

      pending.next({ ...PROFILE, specialty: 'Endodoncia' });
      pending.complete();
      await settle();
      expect(editor('specialty')).toBeNull();
    });

    it('al abrir otra fila se va la marca «Guardado» de la anterior', async () => {
      const { open, type, save, value } = setup();
      await open('specialty');
      type('#specialty', 'Endodoncia');
      await save();
      expect(value('specialty')).toContain('Guardado');

      await open('bio');

      expect(value('specialty')).toBe('Endodoncia');
    });
  });

  describe('cancelar', () => {
    it('«Cancelar» descarta lo escrito, no llama a la API y devuelve el foco al botón de la fila', async () => {
      const { profile, open, type, cancel, editor, toggle, value } = setup();
      await open('displayName');
      type('#displayName', 'Otro Nombre');

      await cancel();

      expect(profile.updateMine).not.toHaveBeenCalled();
      expect(editor('displayName')).toBeNull();
      expect(value('displayName')).toBe('Dr. Saul Guizada');
      expect(document.activeElement).toBe(toggle('displayName'));
    });

    it('con Escape también se cancela', async () => {
      const { el, open, type, editor, toggle, settle } = setup();
      await open('specialty');
      type('#specialty', 'Endodoncia');

      el<HTMLInputElement>('#specialty').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      await settle();

      expect(editor('specialty')).toBeNull();
      expect(document.activeElement).toBe(toggle('specialty'));
    });

    it('Escape en el buscador de países solo cierra la lista: la fila del teléfono sigue abierta con lo escrito', async () => {
      const { el, open, type, editor, settle } = setup();
      await open('phone');
      type('.phone-input__national', '76543210');
      el<HTMLButtonElement>('.phone-input__trigger').click();
      await settle();
      const search = el<HTMLInputElement>('.phone-input__search');
      search.focus();

      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await settle();

      expect(el('.phone-input__dropdown')).toBeNull();
      expect(editor('phone')).not.toBeNull();
      expect(el<HTMLInputElement>('.phone-input__national').value).toBe('76543210');
      expect(document.activeElement).toBe(el('.phone-input__trigger'));

      // Con la lista cerrada, el siguiente Escape sí cancela la fila.
      el('.phone-input__trigger').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      await settle();
      expect(editor('phone')).toBeNull();
    });

    it('al volver a abrir la fila, parte otra vez de lo guardado', async () => {
      const { el, open, type, cancel } = setup();
      await open('specialty');
      type('#specialty', 'Endodoncia');
      await cancel();

      await open('specialty');

      expect(el<HTMLInputElement>('#specialty').value).toBe('General');
    });
  });

  describe('errores', () => {
    it('el motivo de la API queda dentro de la fila, que sigue abierta con lo escrito', async () => {
      const { el, open, type, save, editor } = setup({
        updateMine: throwError(() => ({
          error: { message: ['phone inválido', 'color inválido'] },
        })),
      });
      await open('specialty');
      type('#specialty', 'Endodoncia');

      await save();

      const error = editor('specialty').querySelector('.editor__error');
      expect(error?.getAttribute('role')).toBe('alert');
      expect(error?.textContent).toContain('phone inválido color inválido');
      expect(el<HTMLInputElement>('#specialty').value).toBe('Endodoncia');
      expect(document.activeElement).toBe(el('[data-action="save"]'));
    });

    it('si la API no dice el motivo, uno genérico que deja reintentar', async () => {
      const { open, type, save, editor } = setup({
        updateMine: throwError(() => new Error('red')),
      });
      await open('specialty');
      type('#specialty', 'Endodoncia');

      await save();

      expect(editor('specialty').querySelector('.editor__error')?.textContent).toContain(
        'No pudimos guardar el cambio. Lo que escribiste sigue aquí',
      );
    });

    it('el nombre público vacío no se manda: lo marca y lleva el foco al campo', async () => {
      const { profile, el, open, type, save } = setup();
      await open('displayName');

      type('#displayName', '');
      await save();

      expect(profile.updateMine).not.toHaveBeenCalled();
      expect(el('#displayName-err').textContent).toContain('obligatorio');
      expect(el('#displayName').getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(el('#displayName'));
    });

    it('un nombre con números bloquea el guardado de esa fila', async () => {
      const { profile, el, open, type, save } = setup();
      await open('names');

      type('#firstName', 'M4ria');
      await save();

      expect(profile.updateMine).not.toHaveBeenCalled();
      expect(el('#firstName-err').textContent).toContain('solo puede tener letras');
    });

    it('un dato ya cargado no se puede dejar vacío: lo dice en la fila en vez de cerrarla', async () => {
      const { profile, el, open, type, save, cancel, editor } = setup();
      await open('specialty');

      type('#specialty', '');
      await save();

      expect(profile.updateMine).not.toHaveBeenCalled();
      expect(editor('specialty')).not.toBeNull();
      expect(el('#specialty-err').textContent).toContain('La especialidad no se puede dejar vacía');
      await cancel();

      await open('names');
      type('#firstName', '');
      await save();

      expect(profile.updateMine).not.toHaveBeenCalled();
      expect(el('#firstName-err').textContent).toContain('El nombre no se puede dejar vacío');
      // El apellido materno nunca se cargó: vacío no es un error.
      expect(el('#lastNameMaternal-err')).toBeNull();
    });

    it('un dato que nunca se cargó puede quedar vacío: la fila se cierra sin llamar a la API', async () => {
      const { profile, open, save, editor, value } = setup({
        getMine: of({ ...PROFILE, specialty: null }),
      });
      await open('specialty');

      await save();

      expect(profile.updateMine).not.toHaveBeenCalled();
      expect(editor('specialty')).toBeNull();
      expect(value('specialty')).toBe('Todavía no la registraste');
    });

    it('un teléfono incompleto o borrado no se manda', async () => {
      const { profile, el, open, type, save, editor } = setup();
      await open('phone');

      type('.phone-input__national', '7');
      await save();
      expect(editor('phone').querySelector('.editor__error')?.textContent).toContain(
        'no parece un teléfono válido',
      );
      expect(document.activeElement).toBe(el('.phone-input__national'));

      type('.phone-input__national', '');
      await save();
      expect(editor('phone').querySelector('.editor__error')?.textContent).toContain(
        'El teléfono no se puede dejar vacío',
      );
      expect(profile.updateMine).not.toHaveBeenCalled();
    });

    it('un horario con el inicio después del fin no se manda', async () => {
      const { profile, el, open, save, editor, fixture } = setup();
      await open('schedule');

      const end = el<HTMLInputElement>('.schedule__row input[type="time"]:last-of-type');
      end.value = '07:00';
      end.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      await save();

      expect(profile.updateMine).not.toHaveBeenCalled();
      expect(editor('schedule').querySelector('.schedule__error')?.textContent).toContain('inicio');
    });

    it('al salir de un campo corto lo deja con mayúscula inicial y un solo espacio', async () => {
      const { el, open, type, fixture } = setup();
      await open('names');

      type('#firstName', '  maría   josé ');
      el<HTMLInputElement>('#firstName').dispatchEvent(new Event('blur'));
      fixture.detectChanges();

      expect(el<HTMLInputElement>('#firstName').value).toBe('María José');
    });
  });

  describe('cambios sin guardar (unsavedChangesGuard)', () => {
    it('solo cuenta una fila abierta con un borrador distinto de lo guardado', async () => {
      const { fixture, open, type, save, cancel } = setup();
      const component = fixture.componentInstance;
      expect(component.hasUnsavedChanges()).toBe(false);

      await open('displayName');
      expect(component.hasUnsavedChanges()).toBe(false);

      type('#displayName', 'Dra. Ana Pérez');
      expect(component.hasUnsavedChanges()).toBe(true);

      type('#displayName', 'Dr. Saul Guizada');
      expect(component.hasUnsavedChanges()).toBe(false);

      type('#displayName', 'Dra. Ana Pérez');
      await cancel();
      expect(component.hasUnsavedChanges()).toBe(false);

      await open('displayName');
      type('#displayName', 'Dra. Ana Pérez');
      await save();
      expect(component.hasUnsavedChanges()).toBe(false);
    });

    it('también cuentan el color, el horario y el teléfono', async () => {
      const { fixture, el, open, type, cancel } = setup();
      const component = fixture.componentInstance;

      await open('color');
      el<HTMLButtonElement>('button.color-picker__swatch:nth-of-type(3)').click();
      expect(component.hasUnsavedChanges()).toBe(true);
      await cancel();

      await open('schedule');
      el<HTMLButtonElement>('.schedule__add').click();
      expect(component.hasUnsavedChanges()).toBe(true);
      await cancel();

      await open('phone');
      expect(component.hasUnsavedChanges()).toBe(false);
      type('.phone-input__national', '70000000');
      expect(component.hasUnsavedChanges()).toBe(true);
    });
  });

  describe('cerrar sesión (en el celular va al final del perfil)', () => {
    it('cierra la sesión y lleva al ingreso', async () => {
      const { auth, el, settle } = setup();
      await settle();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      el<HTMLButtonElement>('.profile__logout').click();
      await settle();

      expect(auth.logout).toHaveBeenCalledTimes(1);
      expect(navigate).toHaveBeenCalledWith(['/auth/login']);
    });

    it('con un cambio sin guardar pregunta antes, y si se queda no cierra la sesión', async () => {
      const { fixture, auth, el, open, type, settle } = setup();
      await open('displayName');
      type('#displayName', 'Dra. Ana Pérez');
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);

      el<HTMLButtonElement>('.profile__logout').click();
      await settle();

      expect(confirm).toHaveBeenCalledWith(UNSAVED_CHANGES_MESSAGE);
      expect(auth.logout).not.toHaveBeenCalled();
      expect(el<HTMLInputElement>('#displayName').value).toBe('Dra. Ana Pérez');

      confirm.mockReturnValue(true);
      el<HTMLButtonElement>('.profile__logout').click();
      await settle();

      expect(auth.logout).toHaveBeenCalledTimes(1);
      expect(navigate).toHaveBeenCalledWith(['/auth/login']);
      // La fila quedó descartada: el guard de la ruta no vuelve a preguntar.
      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
      confirm.mockRestore();
    });
  });

  // jsdom no evalúa @media ni @container: se revisan las reglas compiladas del componente.
  describe('según el ancho', () => {
    it('la tarjeta va al lado de las secciones recién desde 1280 px; más angosto, una columna', () => {
      const css = compiledCss();

      expect(css).toMatch(
        /@media ?\(max-width: ?1279px\) ?\{ ?\.profile(?![\w-])[^{]*\{ ?grid-template-columns: ?minmax\(0, ?1fr\)/,
      );
      expect(css).toMatch(/@media ?\(max-width: ?1279px\) ?\{ ?\[_nghost[^{]*\{ ?position: ?static/);
      expect(css).not.toMatch(/@media ?\(max-width: ?1023px\) ?\{ ?\.(?:profile|who)(?![\w-])/);
    });

    it('con la lista de filas más angosta que 34rem, las filas y el editor abierto toman la forma del celular', () => {
      const css = compiledCss();

      expect(css).toMatch(/\.rows(?![\w-])[^{]*\{ ?container: ?settings-rows ?\/ ?inline-size/);
      expect(css).toMatch(
        /@container settings-rows \(max-width: ?34rem\) ?\{ ?\.row(?![\w-])[^{]*\{ ?grid-template-columns: ?minmax\(0, ?1fr\) auto/,
      );
      expect(css).toMatch(
        /@container settings-rows \(max-width: ?34rem\) ?\{ ?\.row__editor(?![\w-])[^{]*\{ ?grid-column: ?1 ?\/ ?-1/,
      );
    });
  });
});
