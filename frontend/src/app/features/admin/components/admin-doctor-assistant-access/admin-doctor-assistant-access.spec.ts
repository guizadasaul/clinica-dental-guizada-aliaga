import { TestBed } from '@angular/core/testing';
import { Observable, Subject, of, throwError } from 'rxjs';
import { ToastService } from '../../../../shared/services/toast.service';
import type { AssistantAdminAccessStatus } from '../../models/admin-doctor.model';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { AdminDoctorAssistantAccessComponent } from './admin-doctor-assistant-access';

const WITHOUT: AssistantAdminAccessStatus = { enabled: false };
const WITH: AssistantAdminAccessStatus = { enabled: true };
const GIVE = 'Dar permiso de administrador';
const TAKE = 'Quitar permiso de administrador';

async function setup(initial: AssistantAdminAccessStatus = WITHOUT) {
  const service = {
    getAssistantAdminAccess: vi.fn().mockReturnValue(of(initial)),
    setAssistantAdminAccess: vi.fn(
      (_id: string, enabled: boolean): Observable<AssistantAdminAccessStatus> => of({ enabled }),
    ),
  };
  TestBed.configureTestingModule({
    imports: [AdminDoctorAssistantAccessComponent],
    providers: [{ provide: AdminDoctorsService, useValue: service }],
  });
  const fixture = TestBed.createComponent(AdminDoctorAssistantAccessComponent);
  fixture.componentRef.setInput('doctorId', 'doctor-1');
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  await settle();
  const root = fixture.nativeElement as HTMLElement;
  const text = (selector: string) =>
    root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  const toggle = () => root.querySelector<HTMLButtonElement>('[data-action="toggle"]')!;
  const click = async (target: HTMLElement | null) => {
    target!.click();
    await settle();
  };
  return { fixture, root, service, settle, text, toggle, click };
}

describe('AdminDoctorAssistantAccessComponent', () => {
  it('pide si ese doctor tiene el permiso y pone su título', async () => {
    const { service, root } = await setup();

    expect(service.getAssistantAdminAccess).toHaveBeenCalledWith('doctor-1');
    const title = root.querySelector('h2');
    expect(title?.textContent?.trim()).toBe('Permiso de administrador en el asistente');
    expect(root.querySelector('section')?.getAttribute('aria-labelledby')).toBe(title?.id);
  });

  it('sin permiso: dice qué podrá preguntar, que solo consulta y que su panel no cambia', async () => {
    const { text, toggle, root } = await setup(WITHOUT);

    expect(text('.switch__state')).toBe('Sin permiso.');
    expect(root.querySelector('.switch__state')?.getAttribute('data-state')).toBe('off');
    expect(text('.switch__text')).toBe(
      'Si se lo das, podrá preguntarle al asistente por los reportes, los cobros de toda la clínica, los doctores, los comentarios por aprobar y el gasto del asistente, en su panel y por su WhatsApp vinculado. Solo consulta, y su panel sigue siendo el de doctor.',
    );
    expect(toggle().textContent?.trim()).toBe(GIVE);
  });

  it('con permiso: dice desde cuándo deja de responderle si se lo quitas', async () => {
    const { text, toggle, root } = await setup(WITH);

    expect(text('.switch__state')).toBe('Con permiso.');
    expect(root.querySelector('.switch__state')?.getAttribute('data-state')).toBe('on');
    expect(text('.switch__text')).toBe(
      'Si se lo quitas, el asistente deja de responderle eso desde su siguiente mensaje.',
    );
    expect(toggle().textContent?.trim()).toBe(TAKE);
  });

  it('darlo lo manda al servidor, cambia el estado en el lugar y lo confirma, sin preguntar antes', async () => {
    const { click, toggle, service, text, root } = await setup(WITHOUT);

    await click(toggle());

    expect(service.setAssistantAdminAccess).toHaveBeenCalledTimes(1);
    expect(service.setAssistantAdminAccess).toHaveBeenCalledWith('doctor-1', true);
    expect(text('.switch__state')).toBe('Con permiso.');
    expect(toggle().textContent?.trim()).toBe(TAKE);
    expect(root.querySelector('dialog, [role="dialog"], [role="alertdialog"]')).toBeNull();
    expect(TestBed.inject(ToastService).current()?.message).toBe('Permiso de administrador dado.');
  });

  it('quitarlo lo manda al servidor y lo confirma', async () => {
    const { click, toggle, service, text } = await setup(WITH);

    await click(toggle());

    expect(service.setAssistantAdminAccess).toHaveBeenCalledWith('doctor-1', false);
    expect(text('.switch__state')).toBe('Sin permiso.');
    expect(toggle().textContent?.trim()).toBe(GIVE);
    expect(TestBed.inject(ToastService).current()?.message).toBe(
      'Permiso de administrador quitado.',
    );
  });

  it.each([
    [WITHOUT, 'Dando el permiso...'],
    [WITH, 'Quitando el permiso...'],
  ])(
    'mientras guarda, el botón lo dice y un segundo toque no manda nada más (%o)',
    async (status, label) => {
      const { toggle, service, settle } = await setup(status);
      const pending = new Subject<AssistantAdminAccessStatus>();
      service.setAssistantAdminAccess.mockReturnValue(pending);

      toggle().click();
      toggle().click();
      await settle();

      expect(toggle().disabled).toBe(true);
      expect(toggle().textContent?.trim()).toBe(label);
      expect(service.setAssistantAdminAccess).toHaveBeenCalledTimes(1);

      pending.next({ enabled: !status.enabled });
      pending.complete();
      await settle();
      expect(toggle().disabled).toBe(false);
    },
  );

  it.each([
    [WITHOUT, 'No pudimos dar el permiso de administrador. Inténtalo de nuevo.'],
    [WITH, 'No pudimos quitar el permiso de administrador. Inténtalo de nuevo.'],
  ])(
    'si falla, lo dice, no cambia el estado y se puede reintentar (%o)',
    async (status, message) => {
      const { click, toggle, service, root, text } = await setup(status);
      const before = text('.switch__state');
      service.setAssistantAdminAccess.mockReturnValueOnce(throwError(() => new Error('500')));

      await click(toggle());

      expect(root.querySelector('[role="alert"]')?.textContent?.trim()).toBe(message);
      expect(text('.switch__state')).toBe(before);
      expect(toggle().disabled).toBe(false);
      expect(TestBed.inject(ToastService).current()).toBeNull();

      await click(toggle());
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(text('.switch__state')).not.toBe(before);
    },
  );

  it('si el estado no carga, lo dice y «Reintentar» lo vuelve a pedir', async () => {
    const service = {
      getAssistantAdminAccess: vi.fn().mockReturnValueOnce(throwError(() => new Error('500'))),
      setAssistantAdminAccess: vi.fn(),
    };
    service.getAssistantAdminAccess.mockReturnValue(of(WITH));
    TestBed.configureTestingModule({
      imports: [AdminDoctorAssistantAccessComponent],
      providers: [{ provide: AdminDoctorsService, useValue: service }],
    });
    const fixture = TestBed.createComponent(AdminDoctorAssistantAccessComponent);
    fixture.componentRef.setInput('doctorId', 'doctor-1');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'No pudimos cargar el permiso de administrador de este doctor.',
    );
    expect(root.querySelector('[data-action="toggle"]')).toBeNull();

    root.querySelector<HTMLButtonElement>('[data-action="retry"]')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(service.getAssistantAdminAccess).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[data-action="toggle"]')?.textContent?.trim()).toBe(TAKE);
  });

  it('al cambiar de doctor pide el del nuevo y descarta una respuesta vieja', async () => {
    const first = new Subject<AssistantAdminAccessStatus>();
    const service = {
      getAssistantAdminAccess: vi.fn().mockReturnValueOnce(first).mockReturnValue(of(WITHOUT)),
      setAssistantAdminAccess: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [AdminDoctorAssistantAccessComponent],
      providers: [{ provide: AdminDoctorsService, useValue: service }],
    });
    const fixture = TestBed.createComponent(AdminDoctorAssistantAccessComponent);
    fixture.componentRef.setInput('doctorId', 'doctor-1');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Cargando...');

    fixture.componentRef.setInput('doctorId', 'doctor-2');
    fixture.detectChanges();
    await fixture.whenStable();
    // La respuesta del primer doctor llega tarde: no pisa la del segundo.
    first.next(WITH);
    first.error(new Error('tarde'));
    fixture.detectChanges();

    expect(service.getAssistantAdminAccess).toHaveBeenLastCalledWith('doctor-2');
    expect(root.querySelector('.switch__state')?.textContent).toContain('Sin permiso.');
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });
});
