import { TestBed } from '@angular/core/testing';
import { Observable, Subject, of, throwError } from 'rxjs';
import { ToastService } from '../../../../shared/services/toast.service';
import type { WhatsappAssistantStatus } from '../../../settings/models/whatsapp-assistant.model';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { AdminDoctorWhatsappComponent } from './admin-doctor-whatsapp';

const LINK = {
  id: 'link-1',
  channel: 'whatsapp' as const,
  number: '•••• 4567',
  verifiedAt: '2026-12-20T15:00:00.000Z',
};
const ON: WhatsappAssistantStatus = { enabled: true, link: null };
const ON_LINKED: WhatsappAssistantStatus = { enabled: true, link: LINK };
const OFF: WhatsappAssistantStatus = { enabled: false, link: null };

async function setup(initial: WhatsappAssistantStatus = ON) {
  const service = {
    getWhatsappAssistant: vi.fn().mockReturnValue(of(initial)),
    setWhatsappAssistant: vi.fn(
      (_id: string, enabled: boolean): Observable<WhatsappAssistantStatus> =>
        of({ enabled, link: null }),
    ),
  };
  TestBed.configureTestingModule({
    imports: [AdminDoctorWhatsappComponent],
    providers: [{ provide: AdminDoctorsService, useValue: service }],
  });
  const fixture = TestBed.createComponent(AdminDoctorWhatsappComponent);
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

describe('AdminDoctorWhatsappComponent', () => {
  it('pide el estado del asistente de ese doctor', async () => {
    const { service, root } = await setup();

    expect(service.getWhatsappAssistant).toHaveBeenCalledWith('doctor-1');
    expect(root.querySelector('h2')?.textContent).toContain('Asistente por WhatsApp');
  });

  it.each([
    [ON, 'Activado. Todavía no vinculó su WhatsApp.'],
    [ON_LINKED, 'Activado. Vinculó el número •••• 4567.'],
    [OFF, 'Desactivado. El asistente no le responde por WhatsApp. En su panel lo sigue usando.'],
  ])('dice el estado en palabras (%o)', async (status, expected) => {
    const { text } = await setup(status);

    expect(text('.switch__state')).toBe(expected);
  });

  it('activado: avisa qué pasa al desactivar y el botón nombra la acción', async () => {
    const { text, toggle } = await setup(ON_LINKED);

    expect(text('.switch__text')).toContain(
      'deja de responderle por WhatsApp y pierde el número vinculado',
    );
    expect(text('.switch__text')).toContain('En su panel lo sigue usando');
    expect(toggle().textContent?.trim()).toBe('Desactivar el asistente por WhatsApp');
  });

  it('desactivado: avisa que tendrá que vincular de nuevo y el botón es «Activar…»', async () => {
    const { text, toggle } = await setup(OFF);

    expect(text('.switch__text')).toContain(
      'tendrá que vincular su WhatsApp de nuevo desde «Mi perfil»',
    );
    expect(toggle().textContent?.trim()).toBe('Activar el asistente por WhatsApp');
  });

  it('desactivar lo manda al servidor, cambia el estado en el lugar y lo confirma', async () => {
    const { click, toggle, service, text } = await setup(ON_LINKED);

    await click(toggle());

    expect(service.setWhatsappAssistant).toHaveBeenCalledWith('doctor-1', false);
    expect(text('.switch__state')).toContain('Desactivado.');
    expect(toggle().textContent?.trim()).toBe('Activar el asistente por WhatsApp');
    expect(TestBed.inject(ToastService).current()?.message).toBe(
      'Asistente por WhatsApp desactivado.',
    );
  });

  it('activar lo manda al servidor y lo confirma', async () => {
    const { click, toggle, service, text } = await setup(OFF);

    await click(toggle());

    expect(service.setWhatsappAssistant).toHaveBeenCalledWith('doctor-1', true);
    expect(text('.switch__state')).toBe('Activado. Todavía no vinculó su WhatsApp.');
    expect(TestBed.inject(ToastService).current()?.message).toBe(
      'Asistente por WhatsApp activado.',
    );
  });

  it('mientras guarda, el botón lo dice y un segundo toque no manda nada más', async () => {
    const { toggle, service, settle } = await setup(ON);
    const pending = new Subject<WhatsappAssistantStatus>();
    service.setWhatsappAssistant.mockReturnValue(pending);

    toggle().click();
    toggle().click();
    await settle();

    expect(toggle().disabled).toBe(true);
    expect(toggle().textContent?.trim()).toBe('Desactivando...');
    expect(service.setWhatsappAssistant).toHaveBeenCalledTimes(1);

    pending.next(OFF);
    pending.complete();
    await settle();
    expect(toggle().disabled).toBe(false);
  });

  it.each([
    [ON, 'No pudimos desactivar el asistente por WhatsApp'],
    [OFF, 'No pudimos activar el asistente por WhatsApp'],
  ])(
    'si falla, lo dice, no cambia el estado y se puede reintentar (%o)',
    async (status, message) => {
      const { click, toggle, service, root, text } = await setup(status);
      const before = text('.switch__state');
      service.setWhatsappAssistant.mockReturnValueOnce(throwError(() => new Error('500')));

      await click(toggle());

      expect(root.querySelector('[role="alert"]')?.textContent).toContain(message);
      expect(text('.switch__state')).toBe(before);
      expect(toggle().disabled).toBe(false);
      expect(TestBed.inject(ToastService).current()).toBeNull();

      await click(toggle());
      expect(root.querySelector('[role="alert"]')).toBeNull();
    },
  );

  it('si el estado no carga, lo dice y «Reintentar» lo vuelve a pedir', async () => {
    const service = {
      getWhatsappAssistant: vi.fn().mockReturnValueOnce(throwError(() => new Error('500'))),
      setWhatsappAssistant: vi.fn(),
    };
    service.getWhatsappAssistant.mockReturnValue(of(ON));
    TestBed.configureTestingModule({
      imports: [AdminDoctorWhatsappComponent],
      providers: [{ provide: AdminDoctorsService, useValue: service }],
    });
    const fixture = TestBed.createComponent(AdminDoctorWhatsappComponent);
    fixture.componentRef.setInput('doctorId', 'doctor-1');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'No pudimos cargar el asistente por WhatsApp de este doctor',
    );
    expect(root.querySelector('[data-action="toggle"]')).toBeNull();

    root.querySelector<HTMLButtonElement>('[data-action="retry"]')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(service.getWhatsappAssistant).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[data-action="toggle"]')).not.toBeNull();
  });

  it('mientras carga lo dice, y al cambiar de doctor pide el del nuevo y descarta una respuesta vieja', async () => {
    const first = new Subject<WhatsappAssistantStatus>();
    const service = {
      getWhatsappAssistant: vi.fn().mockReturnValueOnce(first).mockReturnValue(of(OFF)),
      setWhatsappAssistant: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [AdminDoctorWhatsappComponent],
      providers: [{ provide: AdminDoctorsService, useValue: service }],
    });
    const fixture = TestBed.createComponent(AdminDoctorWhatsappComponent);
    fixture.componentRef.setInput('doctorId', 'doctor-1');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Cargando...');

    fixture.componentRef.setInput('doctorId', 'doctor-2');
    fixture.detectChanges();
    await fixture.whenStable();
    // La respuesta del primer doctor llega tarde: no pisa la del segundo.
    first.next(ON_LINKED);
    first.error(new Error('tarde'));
    fixture.detectChanges();

    expect(service.getWhatsappAssistant).toHaveBeenLastCalledWith('doctor-2');
    expect(root.querySelector('.switch__state')?.textContent).toContain('Desactivado.');
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });
});
