import { Component } from '@angular/core';
import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { AdminDoctorsComponent } from './admin-doctors';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { ToastService } from '../../../../shared/services/toast.service';
import { UNSAVED_CHANGES_MESSAGE, unsavedChangesGuard } from '../../../../core/guards/unsaved-changes.guard';
import type { AdminDoctorSummary } from '../../models/admin-doctor.model';
import { doctorDetail, doctorSummary } from '../../testing/admin-doctor.fixtures';

const LIST_URL = '/dashboard/doctores';
const ACTIVE = doctorSummary();
const PENDING = doctorSummary({
  id: 'doctor-2',
  displayName: 'Dra. Ana Rojas',
  registrationStatus: 'pending',
  isBookable: false,
  specialty: null,
  phone: null,
});
const HIDDEN = doctorSummary({ id: 'doctor-3', displayName: 'Dr. Luis Soto', isBookable: false });
const INACTIVE = doctorSummary({ id: 'doctor-4', displayName: 'Dr. Raúl Vega', isActive: false, email: null, phone: null });

@Component({ selector: 'app-blank', template: 'otra pantalla' })
class BlankComponent {}

async function setup(url = LIST_URL, doctors: AdminDoctorSummary[] = [ACTIVE, PENDING, HIDDEN, INACTIVE]) {
  const created = doctorDetail({ id: 'doctor-9', displayName: 'Dra. Eva Luna', registrationStatus: 'pending' });
  const service = {
    getAll: vi.fn().mockReturnValue(of(doctors)),
    getById: vi.fn((id: string) => of(doctorDetail(doctors.find((d) => d.id === id)))),
    create: vi.fn(() => {
      service.getAll.mockReturnValue(of([...doctors, created]));
      return of({ doctor: created });
    }),
    update: vi.fn((id: string, changes: object) => of(doctorDetail({ id, ...changes }))),
    createInvite: vi.fn().mockReturnValue(of({})),
    getWhatsappAssistant: vi.fn().mockReturnValue(of({ enabled: true, link: null })),
    getAssistantAdminAccess: vi.fn().mockReturnValue(of({ enabled: false })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter(
        [
          {
            path: 'dashboard/doctores',
            component: AdminDoctorsComponent,
            canDeactivate: [unsavedChangesGuard],
            runGuardsAndResolvers: 'paramsOrQueryParamsChange',
          },
          { path: 'dashboard/agenda', component: BlankComponent },
        ],
        withComponentInputBinding(),
      ),
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: AdminDoctorsService, useValue: service },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const settle = async () => {
    harness.detectChanges();
    await harness.fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
  };
  await harness.navigateByUrl(url);
  await settle();
  const root = harness.fixture.nativeElement as HTMLElement;
  const el = <T extends Element>(selector: string) => root.querySelector(selector) as T;
  const link = (text: string, within: Element = root) =>
    [...within.querySelectorAll<HTMLElement>('a, button')].find((e) => e.textContent?.includes(text));
  const click = async (target: HTMLElement | undefined) => {
    target!.click();
    await settle();
  };
  const type = (selector: string, value: string) => {
    const field = el<HTMLInputElement>(selector);
    field.value = value;
    field.dispatchEvent(new Event('input'));
  };
  const component = () => harness.routeDebugElement!.componentInstance as AdminDoctorsComponent;
  const router = TestBed.inject(Router);
  return { harness, service, settle, root, el, link, click, type, component, router };
}

const rowsOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.doctors__row')];

describe('AdminDoctorsComponent', () => {
  afterEach(() => vi.restoreAllMocks());

  describe('la lista', () => {
    it('muestra cada doctor con su especialidad, su contacto y su estado', async () => {
      const { root } = await setup();

      expect(root.querySelector('.page-header__subtitle')?.textContent).toContain('4 doctores');
      const [active, pending, hidden, inactive] = rowsOf(root);
      expect(active.textContent).toContain('Dr. Juan Pérez');
      expect(active.textContent).toContain('Ortodoncia');
      expect(active.textContent).toContain('juan@example.com');
      expect(active.textContent).toContain('+591 70011122');
      expect([active, pending, hidden, inactive].map((r) => r.querySelector('.doctors__badge')?.textContent)).toEqual([
        'Activo',
        'Pendiente de registro',
        'Oculto en la web',
        'Dado de baja',
      ]);
      expect(inactive.textContent).toContain('Sin contacto');
    });

    it('el nombre y «Ficha» abren la ficha; «Agenda», la agenda de ese doctor', async () => {
      const { root, link } = await setup();
      const row = rowsOf(root)[0];

      expect(row.querySelector('.doctors__name')?.getAttribute('href')).toBe(`${LIST_URL}?vista=editar&doctor=doctor-1`);
      expect(link('Ficha', row)?.getAttribute('href')).toBe(`${LIST_URL}?vista=editar&doctor=doctor-1`);
      expect(link('Agenda', row)?.getAttribute('href')).toBe('/dashboard/agenda?doctor=doctor-1');
    });

    it('«Enviar invitación» está solo en quien falta que se registre', async () => {
      const { root, link } = await setup();

      expect(rowsOf(root).map((row) => !!link('Enviar invitación', row))).toEqual([false, true, false, false]);
    });

    it('sin doctores, dice por dónde empezar', async () => {
      const { root } = await setup(LIST_URL, []);

      expect(root.textContent).toContain('Todavía no hay doctores');
    });

    it('si no carga, se puede reintentar', async () => {
      const { root, service, settle, link, click, router } = await setup();
      service.getAll.mockReturnValueOnce(throwError(() => new Error('500')));
      // Salir y volver a entrar pide la lista otra vez.
      await router.navigateByUrl('/dashboard/agenda');
      await router.navigateByUrl(LIST_URL);
      await settle();

      expect(root.querySelector('[role="alert"]')?.textContent).toContain('No pudimos cargar la lista de doctores');
      await click(link('Reintentar'));
      expect(rowsOf(root)).toHaveLength(4);
    });
  });

  describe('la pantalla abierta va en la URL', () => {
    it('abrir la ficha desde la lista y volver usa el historial', async () => {
      const { root, click, link, router } = await setup();
      const back = vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => undefined);

      await click(link('Ficha', rowsOf(root)[0]));
      expect(router.url).toBe(`${LIST_URL}?vista=editar&doctor=doctor-1`);
      expect(root.querySelector('app-admin-doctor-file h1')?.textContent).toContain('Dr. Juan Pérez');

      await click(link('Volver a doctores'));
      expect(back).toHaveBeenCalled();
    });

    it('si se entra directo a la ficha, volver lleva a la lista', async () => {
      const { root, click, link, router } = await setup(`${LIST_URL}?vista=editar&doctor=doctor-1`);
      const back = vi.spyOn(TestBed.inject(Location), 'back');

      await click(link('Volver a doctores'));

      expect(back).not.toHaveBeenCalled();
      expect(router.url).toBe(LIST_URL);
      expect(rowsOf(root)).toHaveLength(4);
    });

    it('un enlace viejo a la agenda de un doctor lleva a «Agenda»', async () => {
      const { router } = await setup(`${LIST_URL}?vista=agenda&doctor=doctor-1`);

      expect(router.url).toBe('/dashboard/agenda?doctor=doctor-1');
    });

    it('la pestaña de la ficha también', async () => {
      const { router, click, link } = await setup(`${LIST_URL}?vista=editar&doctor=doctor-1`);
      vi.spyOn(router, 'navigate').mockResolvedValue(true);

      await click(link('Pacientes'));

      expect(router.navigate).toHaveBeenCalledWith([], {
        queryParams: { pestana: 'pacientes' },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    });

    it('una vista que pide un doctor y no lo trae muestra la lista', async () => {
      const { root } = await setup(`${LIST_URL}?vista=editar`);

      expect(rowsOf(root)).toHaveLength(4);
    });
  });

  it('lo que cambia en la ficha se ve en la lista sin recargarla', async () => {
    const { root, click, link, service, component } = await setup(`${LIST_URL}?vista=editar&doctor=doctor-1`);
    vi.spyOn(globalThis, 'confirm').mockReturnValue(true);

    await click(root.querySelector<HTMLElement>('[data-toggle="isBookable"]')!);
    expect(service.update).toHaveBeenCalledWith('doctor-1', { isBookable: false });
    expect(component().hasUnsavedChanges()).toBe(false);
    await click(link('Volver a doctores'));

    expect(rowsOf(root)[0].querySelector('.doctors__badge')?.textContent).toBe('Oculto en la web');
    expect(service.getAll).toHaveBeenCalledTimes(1);
  });

  describe('alta', () => {
    it('al crear, sigue la invitación del doctor nuevo', async () => {
      const { root, el, type, click, link, service, router } = await setup();
      await click(link('Nuevo doctor'));

      el<HTMLInputElement>('input[value="Dra."]').click();
      type('#doctor-first-name', 'Eva');
      type('#doctor-paternal', 'Luna');
      type('#doctor-email', 'eva@example.com');
      await click(link('Crear doctor'));

      expect(service.create).toHaveBeenCalledWith(expect.objectContaining({ displayName: 'Dra. Eva Luna' }));
      expect(router.url).toBe(`${LIST_URL}?vista=invitar&doctor=doctor-9`);
      expect(root.querySelector('app-admin-doctor-invite-panel')?.textContent).toContain('Dra. Eva Luna');
    });

    it('salir con lo escrito pregunta una sola vez, por «Volver» o por Atrás', async () => {
      const { el, type, click, link, router, settle, component } = await setup(`${LIST_URL}?vista=nuevo`);
      const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
      type('#doctor-first-name', 'Eva');
      await settle();
      expect(component().hasUnsavedChanges()).toBe(true);

      await click(link('Volver a doctores'));
      await router.navigateByUrl(LIST_URL);
      await settle();
      expect(confirm.mock.calls).toEqual([[UNSAVED_CHANGES_MESSAGE], [UNSAVED_CHANGES_MESSAGE]]);
      expect(router.url).toContain('vista=nuevo');
      expect(el<HTMLInputElement>('#doctor-first-name').value).toBe('Eva');

      confirm.mockReturnValue(true);
      confirm.mockClear();
      await router.navigateByUrl(LIST_URL);
      await settle();
      expect(confirm).toHaveBeenCalledTimes(1);
      await click(link('Nuevo doctor'));
      expect(el<HTMLInputElement>('#doctor-first-name').value).toBe('');
    });
  });

  it('con una fila de la ficha a medio cambiar, Atrás y «Volver» preguntan una sola vez', async () => {
    const { root, type, click, link, router, settle } = await setup(`${LIST_URL}?vista=editar&doctor=doctor-1`);
    const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
    await click(root.querySelector<HTMLElement>('[data-toggle="email"]')!);
    type('#email', 'otro@example.com');

    await router.navigateByUrl(LIST_URL);
    await settle();
    expect(router.url).toContain('vista=editar');

    confirm.mockReturnValue(true);
    confirm.mockClear();
    await click(link('Volver a doctores'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(router.url).toBe(LIST_URL);
  });

  describe('invitación', () => {
    it('al enviarla, avisa y vuelve a la lista', async () => {
      const { root, click, router, service } = await setup(`${LIST_URL}?vista=invitar&doctor=doctor-2`);

      await click(root.querySelector<HTMLElement>('.invite-panel__btn--email')!);

      expect(service.createInvite).toHaveBeenCalledWith('doctor-2', 'email');
      expect(TestBed.inject(ToastService).current()?.message).toBe('Invitación enviada por correo.');
      expect(router.url).toBe(LIST_URL);
    });

    it('desde ahí se corrige el contacto en su ficha', async () => {
      const { root, click, router } = await setup(`${LIST_URL}?vista=invitar&doctor=doctor-2`);

      await click(root.querySelector<HTMLElement>('.invite-panel__link')!);

      expect(router.url).toBe(`${LIST_URL}?vista=editar&doctor=doctor-2`);
    });

    it('si ese doctor no existe, lo dice', async () => {
      const { root } = await setup(`${LIST_URL}?vista=invitar&doctor=otro`);

      expect(root.textContent).toContain('No encontramos a ese doctor');
    });
  });
});
