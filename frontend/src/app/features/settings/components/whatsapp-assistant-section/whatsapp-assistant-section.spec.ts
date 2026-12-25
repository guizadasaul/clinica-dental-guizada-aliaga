import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Observable, Subject, of, throwError } from 'rxjs';
import type {
  WhatsappAssistantAudience,
  WhatsappAssistantStatus,
  WhatsappLinkCode,
} from '../../models/whatsapp-assistant.model';
import { WhatsappAssistantService } from '../../services/whatsapp-assistant.service';
import { LINK_CHECK_MS, WhatsappAssistantSectionComponent } from './whatsapp-assistant-section';

const NOW = new Date('2026-12-24T18:00:00.000Z');
const EXPIRES = '2026-12-24T18:10:00.000Z';
const LINK = {
  id: 'link-1',
  channel: 'whatsapp' as const,
  number: '•••• 4567',
  verifiedAt: '2026-12-20T15:00:00.000Z',
};
const UNLINKED: WhatsappAssistantStatus = { enabled: true, link: null };
const LINKED: WhatsappAssistantStatus = { enabled: true, link: LINK };
const DISABLED: WhatsappAssistantStatus = { enabled: false, link: null };
const CODE: WhatsappLinkCode = {
  code: '123456',
  expiresAt: EXPIRES,
  command: 'VINCULAR 123456',
  sendTo: '+591 577 44250',
};

async function setup(
  initial: Observable<WhatsappAssistantStatus> = of(UNLINKED),
  audience?: WhatsappAssistantAudience,
) {
  const service = {
    getStatus: vi.fn((): Observable<WhatsappAssistantStatus> => initial),
    requestCode: vi.fn((): Observable<WhatsappLinkCode> => of(CODE)),
    unlink: vi.fn((): Observable<void> => of(undefined)),
  };
  TestBed.configureTestingModule({
    imports: [WhatsappAssistantSectionComponent],
    providers: [{ provide: WhatsappAssistantService, useValue: service }],
  });
  const fixture = TestBed.createComponent(WhatsappAssistantSectionComponent);
  if (audience) {
    fixture.componentRef.setInput('audience', audience);
  }
  const root = fixture.nativeElement as HTMLElement;
  // El reloj de la espera es falso; este `setTimeout` sigue siendo el real.
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  await settle();
  const text = (selector = 'section') =>
    root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const action = (name: 'link' | 'unlink' | 'retry') =>
    root.querySelector<HTMLButtonElement>(`[data-action="${name}"]`);
  const click = async (target: HTMLElement | null | undefined) => {
    target!.click();
    await settle();
  };
  const button = (label: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === label,
    );
  /** Pasa el tiempo de una vuelta de la espera. */
  const tick = async (ms = LINK_CHECK_MS) => {
    vi.advanceTimersByTime(ms);
    await settle();
  };
  const notice = () => text('output');
  return { fixture, root, service, settle, text, action, click, button, tick, notice };
}

describe('WhatsappAssistantSectionComponent', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('lo que muestra al entrar', () => {
    it('sin número vinculado: explica para qué sirve y ofrece vincularlo', async () => {
      const { root, text, action } = await setup();

      expect(root.querySelector('h2')?.textContent).toContain('Asistente por WhatsApp');
      expect(text('.wa__lead')).toContain(
        'Por ahí solo consultas: los cambios se hacen en el panel',
      );
      expect(text('dt')).toBe('Tu WhatsApp');
      expect(text('[data-state="unlinked"]')).toContain('Sin vincular');
      expect(action('link')?.textContent?.trim()).toBe('Vincular mi WhatsApp');
      // El botón va dentro del <dd>, como en las demás filas del perfil.
      expect(action('link')?.closest('dd')).not.toBeNull();
    });

    it('con el número vinculado: lo muestra enmascarado, desde cuándo y cómo quitarlo', async () => {
      const { text, action } = await setup(of(LINKED));

      expect(text('[data-state="linked"]')).toContain('Vinculado: •••• 4567');
      expect(text('[data-state="linked"]')).toContain('Desde el 20 de diciembre de 2026');
      expect(text('[data-state="linked"]')).toContain('90 días');
      expect(action('unlink')?.textContent?.trim()).toBe('Desvincular');
      expect(action('link')).toBeNull();
    });

    it('desactivado por el administrador: lo dice y no ofrece nada', async () => {
      const { root, text } = await setup(of(DISABLED));

      expect(text('[data-state="disabled"]')).toBe(
        'El administrador desactivó el asistente por WhatsApp para tu cuenta. En el panel lo sigues usando.',
      );
      expect(root.querySelectorAll('button')).toHaveLength(0);
      expect(root.querySelector('.wa__lead')).toBeNull();
    });

    it('sin decir para quién es, le habla al doctor', async () => {
      const { text } = await setup();

      expect(text('.wa__lead')).toBe(
        'Pregúntale por tu agenda, tus pacientes y sus pagos desde WhatsApp. Por ahí solo consultas: los cambios se hacen en el panel.',
      );
      expect(text('[data-state="unlinked"]')).toContain(
        'Vincúlalo una vez para consultar a cualquier paciente.',
      );
    });

    it('mientras carga lo dice', async () => {
      const { text, root } = await setup(new Subject<WhatsappAssistantStatus>());

      expect(text('.wa__muted')).toBe('Cargando...');
      expect(root.querySelectorAll('button')).toHaveLength(0);
    });

    it('si no carga, lo dice y «Reintentar» lo vuelve a pedir', async () => {
      const { root, service, action, click, text } = await setup(
        throwError(() => new Error('500')),
      );

      expect(root.querySelector('[role="alert"]')?.textContent).toContain(
        'No pudimos cargar el asistente por WhatsApp',
      );
      service.getStatus.mockReturnValue(of(UNLINKED));
      await click(action('retry'));

      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(text('[data-state="unlinked"]')).toContain('Sin vincular');
    });
  });

  describe('vincular el número', () => {
    it('muestra el código, cuándo vence y un botón que abre WhatsApp con el mensaje ya escrito', async () => {
      const { root, click, action, text, service } = await setup();

      await click(action('link'));

      expect(service.requestCode).toHaveBeenCalledTimes(1);
      expect(text('.wa__code')).toBe('VINCULAR 123456');
      const open = root.querySelector<HTMLAnchorElement>('a.wa__primary')!;
      expect(open.textContent?.trim()).toBe('Abrir WhatsApp');
      expect(open.getAttribute('href')).toBe('https://wa.me/59157744250?text=VINCULAR%20123456');
      expect(open.target).toBe('_blank');
      expect(open.rel).toBe('noopener');
      const time = new Intl.DateTimeFormat('es', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(EXPIRES));
      expect(text('.wa__hint')).toContain('También puedes escribirlo tú al +591 577 44250');
      expect(text('.wa__hint')).toContain(`El código vence a las ${time}`);
      expect(text('.wa__waiting')).toBe('Esperando tu mensaje...');
      // La fila deja su lugar al código: no quedan dos botones de vincular.
      expect(action('link')).toBeNull();
    });

    it('pasa sola a «Vinculado» cuando el mensaje llega, lo anuncia y deja de preguntar', async () => {
      const { click, action, text, service, tick, notice, root } = await setup();
      await click(action('link'));
      expect(service.getStatus).toHaveBeenCalledTimes(1);

      await tick();
      expect(service.getStatus).toHaveBeenCalledTimes(2);
      expect(text('.wa__code')).toBe('VINCULAR 123456');

      service.getStatus.mockReturnValue(of(LINKED));
      await tick();

      expect(text('[data-state="linked"]')).toContain('Vinculado: •••• 4567');
      expect(root.querySelector('.wa__code')).toBeNull();
      expect(notice()).toBe('Listo: tu WhatsApp quedó vinculado.');

      await tick(LINK_CHECK_MS * 3);
      expect(service.getStatus).toHaveBeenCalledTimes(3);
    });

    it('al volver de WhatsApp comprueba enseguida, sin esperar la próxima vuelta', async () => {
      const { click, action, text, service, settle } = await setup();
      await click(action('link'));
      service.getStatus.mockReturnValue(of(LINKED));

      document.dispatchEvent(new Event('visibilitychange'));
      await settle();

      expect(text('[data-state="linked"]')).toContain('Vinculado: •••• 4567');
    });

    it('sin un código a la vista, volver a la pestaña no pregunta nada', async () => {
      const { service, settle } = await setup();

      document.dispatchEvent(new Event('visibilitychange'));
      await settle();

      expect(service.getStatus).toHaveBeenCalledTimes(1);
    });

    it('si el código vence sin que llegue el mensaje, lo dice y ofrece pedir otro', async () => {
      const { click, action, text, service, tick, root } = await setup();
      await click(action('link'));

      vi.setSystemTime(new Date('2026-12-24T18:10:01.000Z'));
      await tick();

      expect(root.querySelector('.wa__code')).toBeNull();
      expect(text('[data-state="expired"]')).toBe('El código venció sin que llegara tu mensaje.');
      expect(action('link')?.textContent?.trim()).toBe('Pedir otro código');
      const calls = service.getStatus.mock.calls.length;
      await tick(LINK_CHECK_MS * 2);
      expect(service.getStatus).toHaveBeenCalledTimes(calls);

      await click(action('link'));
      expect(service.requestCode).toHaveBeenCalledTimes(2);
      expect(text('.wa__code')).toBe('VINCULAR 123456');
    });

    it('«Cancelar» vuelve a la fila y deja de preguntar', async () => {
      const { click, action, button, text, service, tick } = await setup();
      await click(action('link'));

      await click(button('Cancelar'));

      expect(text('[data-state="unlinked"]')).toContain('Sin vincular');
      await tick(LINK_CHECK_MS * 2);
      expect(service.getStatus).toHaveBeenCalledTimes(1);
    });

    it('un corte de conexión mientras espera no rompe nada: sigue el código y vuelve a preguntar', async () => {
      const { click, action, text, service, tick } = await setup();
      await click(action('link'));
      service.getStatus.mockReturnValueOnce(throwError(() => new Error('sin red')));

      await tick();
      expect(text('.wa__code')).toBe('VINCULAR 123456');

      service.getStatus.mockReturnValue(of(LINKED));
      await tick();
      expect(text('[data-state="linked"]')).toContain('Vinculado');
    });

    it('si el administrador lo desactiva mientras espera, la sección lo muestra', async () => {
      const { click, action, text, service, tick, notice } = await setup();
      await click(action('link'));
      service.getStatus.mockReturnValue(of(DISABLED));

      await tick();

      expect(text('[data-state="disabled"]')).toContain('El administrador desactivó');
      expect(notice()).toBe('');
    });

    it('dos toques seguidos piden un solo código', async () => {
      const { action, service, settle } = await setup();
      const pending = new Subject<WhatsappLinkCode>();
      service.requestCode.mockReturnValue(pending);

      action('link')!.click();
      action('link')!.click();
      await settle();

      expect(service.requestCode).toHaveBeenCalledTimes(1);
      expect(action('link')?.disabled).toBe(true);
      expect(action('link')?.textContent?.trim()).toBe('Generando el código...');
    });

    it.each([
      [new HttpErrorResponse({ status: 429 }), 'Pediste muchos códigos seguidos'],
      [new HttpErrorResponse({ status: 500 }), 'No pudimos generar el código'],
      [new Error('sin red'), 'No pudimos generar el código'],
    ])(
      'si no se puede generar el código, dice por qué y deja reintentar (%o)',
      async (error, message) => {
        const { click, action, service, root } = await setup();
        service.requestCode.mockReturnValueOnce(throwError(() => error));

        await click(action('link'));

        expect(root.querySelector('[role="alert"]')?.textContent).toContain(message);
        expect(action('link')?.disabled).toBe(false);

        await click(action('link'));
        expect(root.querySelector('[role="alert"]')).toBeNull();
        expect(root.querySelector('.wa__code')).not.toBeNull();
      },
    );

    it('si el servidor responde que el administrador lo desactivó, vuelve a leer el estado y lo muestra', async () => {
      const { click, action, service, text } = await setup();
      service.requestCode.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 403 })),
      );
      service.getStatus.mockReturnValue(of(DISABLED));

      await click(action('link'));

      expect(text('[data-state="disabled"]')).toContain('El administrador desactivó');
    });
  });

  describe('desvincular', () => {
    it('quita el número, vuelve a «Sin vincular» y lo anuncia', async () => {
      const { click, action, service, text, notice } = await setup(of(LINKED));

      await click(action('unlink'));

      expect(service.unlink).toHaveBeenCalledWith('link-1');
      expect(text('[data-state="unlinked"]')).toContain('Sin vincular');
      expect(action('link')?.textContent?.trim()).toBe('Vincular mi WhatsApp');
      expect(notice()).toBe('Desvinculaste el número •••• 4567.');
    });

    it('mientras lo quita, el botón lo dice y un segundo toque no manda nada más', async () => {
      const { action, service, settle } = await setup(of(LINKED));
      service.unlink.mockReturnValue(new Subject<void>());

      action('unlink')!.click();
      action('unlink')!.click();
      await settle();

      expect(service.unlink).toHaveBeenCalledTimes(1);
      expect(action('unlink')?.disabled).toBe(true);
      expect(action('unlink')?.textContent?.trim()).toBe('Desvinculando...');
    });

    it('si falla, lo dice y el número sigue vinculado', async () => {
      const { click, action, service, text, root } = await setup(of(LINKED));
      service.unlink.mockReturnValueOnce(throwError(() => new Error('500')));

      await click(action('unlink'));

      expect(root.querySelector('[role="alert"]')?.textContent).toContain(
        'No pudimos desvincular el número',
      );
      expect(text('[data-state="linked"]')).toContain('Vinculado: •••• 4567');
      expect(action('unlink')?.disabled).toBe(false);
    });
  });

  describe('en «Mis datos» del paciente', () => {
    const CLINICAL = { clinicalRecord: true };

    it('sin vincular: dice para qué le sirve, sin hablar de pacientes ni prometer su historia clínica', async () => {
      const { text, action } = await setup(of(UNLINKED), 'patient');

      expect(text('.wa__lead')).toBe(
        'Vincula tu número para que el asistente sepa que eres tú cuando le escribes por WhatsApp, aunque compartas el número con tu familia.',
      );
      expect(text('[data-state="unlinked"]')).toContain(
        'Son dos toques: pedir el código y enviar un mensaje que ya va escrito.',
      );
      expect(text()).not.toContain('paciente');
      expect(text()).not.toContain('historia clínica');
      expect(action('link')?.textContent?.trim()).toBe('Vincular mi WhatsApp');
    });

    it('con la historia clínica encendida, dice que vinculando el número también la puede preguntar', async () => {
      const { text } = await setup(of({ ...UNLINKED, ...CLINICAL }), 'patient');

      expect(text('.wa__lead')).toBe(
        'Vincula tu número para que el asistente te reconozca por WhatsApp y puedas preguntarle también por tu historia clínica.',
      );
    });

    it('ya vinculado: dice qué le puede preguntar, y su historia clínica solo si está encendida', async () => {
      const off = await setup(of(LINKED), 'patient');
      expect(off.text('.wa__lead')).toBe(
        'El asistente te reconoce por WhatsApp: pregúntale por tus citas y tus pagos.',
      );
      expect(off.action('unlink')?.textContent?.trim()).toBe('Desvincular');
      TestBed.resetTestingModule();

      const on = await setup(of({ ...LINKED, ...CLINICAL }), 'patient');
      expect(on.text('.wa__lead')).toBe(
        'El asistente te reconoce por WhatsApp: pregúntale por tus citas, tus pagos y tu historia clínica.',
      );
    });

    it('vincular funciona igual que para el doctor: código, mensaje ya escrito y pasa solo a «Vinculado»', async () => {
      const { root, service, action, click, tick, text, notice } = await setup(
        of(UNLINKED),
        'patient',
      );

      await click(action('link'));

      expect(text('.wa__code')).toBe('VINCULAR 123456');
      expect(root.querySelector<HTMLAnchorElement>('.wa__primary')?.href).toBe(
        'https://wa.me/59157744250?text=VINCULAR%20123456',
      );
      service.getStatus.mockReturnValue(of(LINKED));
      await tick();

      expect(text('[data-state="linked"]')).toContain('Vinculado: •••• 4567');
      expect(notice()).toBe('Listo: tu WhatsApp quedó vinculado.');
      expect(text('.wa__lead')).toContain('El asistente te reconoce por WhatsApp');
    });
  });

  describe('en «Mi perfil» de un doctor con permiso de administrador en el asistente', () => {
    const LEAD =
      'Pregúntale por tu agenda, tus pacientes y sus pagos, y también por los reportes y los cobros de la clínica, desde WhatsApp. Por ahí solo consultas: los cambios se hacen en el panel.';

    it('sin vincular: nombra también lo de la clínica y dice que vincularlo sirve para las dos cosas', async () => {
      const { text, action } = await setup(of({ ...UNLINKED, adminAccess: true }), 'doctor');

      expect(text('.wa__lead')).toBe(LEAD);
      expect(text('[data-state="unlinked"]')).toContain(
        'Vincúlalo una vez para consultar a cualquier paciente y los reportes y los cobros de la clínica.',
      );
      expect(action('link')?.textContent?.trim()).toBe('Vincular mi WhatsApp');
    });

    it('ya vinculado sigue diciendo qué le puede preguntar', async () => {
      const { text } = await setup(of({ ...LINKED, adminAccess: true }), 'doctor');

      expect(text('.wa__lead')).toBe(LEAD);
    });

    it('sin el permiso el doctor lee lo de siempre', async () => {
      const { text } = await setup(of(UNLINKED), 'doctor');

      expect(text('.wa__lead')).not.toContain('reportes');
      expect(text('[data-state="unlinked"]')).toContain(
        'Vincúlalo una vez para consultar a cualquier paciente.',
      );
    });

    it('el dato solo vale para el doctor: al paciente y al administrador no les cambia el texto', async () => {
      const patient = await setup(of({ ...UNLINKED, adminAccess: true }), 'patient');
      expect(patient.text('.wa__lead')).not.toContain('reportes');
      TestBed.resetTestingModule();

      const admin = await setup(of({ ...UNLINKED, adminAccess: true }), 'admin');
      expect(admin.text('.wa__lead')).toBe(
        'Pregúntale por la agenda, los cobros y los reportes de la clínica desde WhatsApp. Por ahí solo consultas: los cambios se hacen en el panel.',
      );
    });
  });

  describe('en «Mi perfil» del administrador', () => {
    it('sin vincular: dice qué consulta por ahí, que no cambia nada y para qué sirve vincularlo', async () => {
      const { text, action } = await setup(of(UNLINKED), 'admin');

      expect(text('.wa__lead')).toBe(
        'Pregúntale por la agenda, los cobros y los reportes de la clínica desde WhatsApp. Por ahí solo consultas: los cambios se hacen en el panel.',
      );
      expect(text('[data-state="unlinked"]')).toContain(
        'Vincúlalo una vez para consultar los cobros y los reportes.',
      );
      expect(text()).not.toContain('paciente');
      expect(text()).not.toContain('historia clínica');
      expect(action('link')?.textContent?.trim()).toBe('Vincular mi WhatsApp');
    });

    it('la historia clínica no es suya: no la nombra aunque esté encendida', async () => {
      const { text } = await setup(of({ ...LINKED, clinicalRecord: true }), 'admin');

      expect(text()).not.toContain('historia clínica');
      expect(text('.wa__lead')).toContain('los cobros y los reportes de la clínica');
    });

    it('vincular y desvincular funcionan igual que para el doctor', async () => {
      const { root, service, action, click, tick, text, notice } = await setup(
        of(UNLINKED),
        'admin',
      );

      await click(action('link'));

      expect(text('.wa__code')).toBe('VINCULAR 123456');
      expect(root.querySelector<HTMLAnchorElement>('.wa__primary')?.href).toBe(
        'https://wa.me/59157744250?text=VINCULAR%20123456',
      );
      service.getStatus.mockReturnValue(of(LINKED));
      await tick();

      expect(text('[data-state="linked"]')).toContain('Vinculado: •••• 4567');
      expect(notice()).toBe('Listo: tu WhatsApp quedó vinculado.');

      await click(action('unlink'));

      expect(service.unlink).toHaveBeenCalledWith('link-1');
      expect(text('[data-state="unlinked"]')).toContain('Sin vincular');
    });
  });

  it('al salir de la pantalla deja de preguntar y de escuchar la pestaña', async () => {
    const { fixture, click, action, service } = await setup();
    await click(action('link'));

    fixture.destroy();
    vi.advanceTimersByTime(LINK_CHECK_MS * 3);
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();

    expect(service.getStatus).toHaveBeenCalledTimes(1);
  });
});
