import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { AuthService } from '../../../../auth/application/auth.service';
import type { AuthenticatedUser, UserRole } from '../../../../auth/models/authenticated-user.model';
import { ChatbotService, type ChatbotReply } from '../../services/chatbot.service';
import {
  ChatActionEvents,
  type ChatActionSettled,
} from '../../services/chat-action-events.service';
import { FinancesService } from '../../../finances/services/finances.service';
import { QuotesService } from '../../../quotes/services/quotes.service';
import type {
  ChatActionOutcome,
  ChatActionProposal,
  ChatActionsState,
  ChatAttachment,
  ChatQrPayment,
} from '../../models/chat.model';
import {
  CHAT_MESSAGE_MAX_LENGTH,
  ChatWidgetComponent,
  isOwnUrl,
  isWhatsappUrl,
  toSegments,
} from './chat-widget';

const ORIGIN = globalThis.location.origin;

function user(role: UserRole | null): AuthenticatedUser {
  return {
    uid: 'uid-1',
    id: 'user-1',
    email: null,
    displayName: null,
    photoURL: null,
    phone: null,
    phoneShared: false,
    loginPhone: null,
    role,
  };
}

const NO_ACTIONS: ChatActionsState = { enabled: false, pending: [] };

function setup(
  currentUser: AuthenticatedUser | null = null,
  guest = false,
  // Se pide al crear el chat: tiene que estar listo antes del primer render.
  actionsState: () => Observable<ChatActionsState> = () => of(NO_ACTIONS),
) {
  const chatbot = {
    send: vi.fn().mockReturnValue(of({ reply: 'Respuesta', links: [], attachments: [] })),
    clear: vi.fn().mockReturnValue(of(undefined)),
    actionsState: vi.fn(actionsState),
    confirmAction: vi.fn(),
    discardAction: vi.fn(),
  };
  const quotes = {
    verifyMyQrCharge: vi.fn(),
    cancelMyQrCharge: vi.fn(),
  };
  const finances = {
    verifyQrCharge: vi.fn(),
    cancelQrCharge: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [ChatWidgetComponent],
    providers: [
      provideRouter([]),
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: ChatbotService, useValue: chatbot },
      { provide: QuotesService, useValue: quotes },
      { provide: FinancesService, useValue: finances },
      { provide: AuthService, useValue: { currentUser: signal(currentUser) } },
    ],
  });
  const fixture = TestBed.createComponent(ChatWidgetComponent);
  if (guest) {
    fixture.componentRef.setInput('guest', true);
  }
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const q = <T extends Element>(selector: string) => root.querySelector<T>(selector);
  const render = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const openPanel = async () => {
    q<HTMLButtonElement>('.chat-launcher')!.click();
    await render();
  };
  const type = async (text: string) => {
    const input = q<HTMLTextAreaElement>('.chat-panel__input')!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await render();
  };
  const sendMessage = async (text: string) => {
    await type(text);
    q<HTMLFormElement>('.chat-panel__form')!.dispatchEvent(new Event('submit'));
    await render();
  };
  const bubbles = () => [...root.querySelectorAll<HTMLElement>('.chat-msg')];
  return {
    fixture,
    root,
    q,
    chatbot,
    quotes,
    finances,
    render,
    openPanel,
    type,
    sendMessage,
    bubbles,
  };
}

describe('isWhatsappUrl', () => {
  it('solo https://wa.me, con el número y el mensaje que traiga', () => {
    expect(isWhatsappUrl('https://wa.me/59170012345?text=Hola%20Ana')).toBe(true);
    expect(isWhatsappUrl('https://wa.me/59170012345')).toBe(true);
  });

  it.each([
    'http://wa.me/59170012345',
    'https://wa.me.evil.example.com/59170012345',
    'https://evil.example.com/wa.me/59170012345',
    'https://evil.example.com/?next=https://wa.me/59170012345',
    'https://api.whatsapp.com/send?phone=59170012345',
    'javascript:alert(1)//wa.me',
    'wa.me/59170012345',
    'no es una url',
    '',
  ])('"%s" no pasa', (url) => {
    expect(isWhatsappUrl(url)).toBe(false);
  });
});

describe('isOwnUrl / toSegments', () => {
  it('solo acepta links del propio origen', () => {
    expect(isOwnUrl(`${ORIGIN}/reservar?slot=1`, ORIGIN)).toBe(true);
    expect(isOwnUrl('https://evil.example.com/reservar', ORIGIN)).toBe(false);
    expect(isOwnUrl('no es una url', ORIGIN)).toBe(false);
  });

  it('parte el texto en tramos y marca como link solo los propios', () => {
    expect(
      toSegments(`Reservá en ${ORIGIN}/reservar?slot=1 o mirá https://otro.com/x`, ORIGIN),
    ).toEqual([
      { text: 'Reservá en ', href: null },
      { text: `${ORIGIN}/reservar?slot=1`, href: `${ORIGIN}/reservar?slot=1` },
      { text: ' o mirá ', href: null },
      { text: 'https://otro.com/x', href: null },
    ]);
  });
});

describe('ChatWidgetComponent', () => {
  afterEach(() => vi.restoreAllMocks());

  it('arranca cerrado y el botón abre y cierra el panel', async () => {
    const { q, openPanel, render } = setup();

    expect(q('.chat-panel')).toBeNull();
    expect(q('.chat-launcher')?.getAttribute('aria-expanded')).toBe('false');

    await openPanel();
    expect(q('.chat-panel')).not.toBeNull();
    expect(q('.chat-launcher')?.getAttribute('aria-expanded')).toBe('true');
    expect(q('.chat-panel__messages')?.getAttribute('aria-live')).toBe('polite');

    q<HTMLButtonElement>('.chat-launcher')!.click();
    await render();
    expect(q('.chat-panel')).toBeNull();
  });

  it('Esc cierra el panel', async () => {
    const { q, openPanel, render } = setup();
    await openPanel();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await render();

    expect(q('.chat-panel')).toBeNull();
  });

  it('Esc con el panel cerrado no hace nada', async () => {
    const { q, render } = setup();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await render();

    expect(q('.chat-panel')).toBeNull();
  });

  it.each<[UserRole | null, string]>([
    [null, 'chatbot.welcome.guest'],
    ['patient', 'chatbot.welcome.patient'],
    ['odontologist', 'chatbot.welcome.doctor'],
    ['admin', 'chatbot.welcome.admin'],
  ])('la bienvenida depende del rol (%s)', async (role, key) => {
    const { bubbles, openPanel } = setup(role ? user(role) : null);
    await openPanel();

    expect(bubbles()[0].textContent?.trim()).toBe(key);
  });

  it('envía el mensaje con el idioma actual y muestra la respuesta', async () => {
    const { chatbot, bubbles, openPanel, sendMessage, q } = setup();
    TestBed.inject(TranslateService).use('en');
    await openPanel();

    await sendMessage('  ¿Qué horario tienen?  ');

    expect(chatbot.send).toHaveBeenCalledWith('¿Qué horario tienen?', 'en', 'account');
    const texts = bubbles().map((b) => b.textContent?.trim());
    expect(texts.slice(1)).toEqual(['¿Qué horario tienen?', 'Respuesta']);
    expect(q<HTMLTextAreaElement>('.chat-panel__input')!.value).toBe('');
  });

  it('Enter envía y Shift+Enter no', async () => {
    const { chatbot, openPanel, type, q, render } = setup();
    await openPanel();
    await type('Hola');
    const input = q<HTMLTextAreaElement>('.chat-panel__input')!;

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    await render();
    expect(chatbot.send).not.toHaveBeenCalled();

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await render();
    // Sin idioma elegido todavía, el backend usa el suyo por defecto.
    expect(chatbot.send).toHaveBeenCalledWith('Hola', undefined, 'account');
  });

  it('no envía un mensaje vacío y deshabilita el botón', async () => {
    const { chatbot, openPanel, sendMessage, q } = setup();
    await openPanel();

    await sendMessage('   ');

    expect(chatbot.send).not.toHaveBeenCalled();
    expect(q<HTMLButtonElement>('.chat-panel__send')!.disabled).toBe(true);
  });

  it('muestra "escribiendo…" y no deja mandar otro mientras espera', async () => {
    const { chatbot, openPanel, sendMessage, q, render } = setup();
    const pending = new Subject<ChatbotReply>();
    chatbot.send.mockReturnValue(pending);
    await openPanel();

    await sendMessage('Hola');
    expect(q('.chat-msg--typing')?.textContent?.trim()).toBe('chatbot.typing');
    await sendMessage('Otra');
    expect(chatbot.send).toHaveBeenCalledTimes(1);

    pending.next({ reply: 'Listo', links: [], attachments: [] });
    pending.complete();
    await render();
    expect(q('.chat-msg--typing')).toBeNull();
  });

  it('limita el mensaje a 1000 caracteres y muestra el contador', async () => {
    const { openPanel, type, q } = setup();
    await openPanel();

    await type('abc');

    expect(q<HTMLTextAreaElement>('.chat-panel__input')!.maxLength).toBe(CHAT_MESSAGE_MAX_LENGTH);
    expect(q('.chat-panel__counter')?.textContent?.trim()).toBe(`3/${CHAT_MESSAGE_MAX_LENGTH}`);
  });

  it('muestra la respuesta como texto plano, sin interpretar HTML', async () => {
    const { chatbot, openPanel, sendMessage, bubbles, root } = setup();
    chatbot.send.mockReturnValue(
      of({ reply: '<img src=x onerror="alert(1)"><b>hola</b>', links: [], attachments: [] }),
    );
    await openPanel();

    await sendMessage('Hola');

    expect(root.querySelector('.chat-panel img, .chat-panel b')).toBeNull();
    expect(bubbles().at(-1)?.textContent?.trim()).toBe('<img src=x onerror="alert(1)"><b>hola</b>');
  });

  it('un link propio es clicable y navega dentro de la app; uno externo queda como texto', async () => {
    const { chatbot, openPanel, sendMessage, root, q, render } = setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    chatbot.send.mockReturnValue(
      of({
        reply: `Mirá https://otro.com/x o ${ORIGIN}/reservar?slot=a`,
        links: [
          {
            label: 'Reservar el lunes',
            url: `${ORIGIN}/reservar?slot=2026-09-28T10:00&doctorId=d1`,
          },
          { label: 'Otro sitio', url: 'https://evil.example.com/reservar' },
        ],
      }),
    );
    await openPanel();
    await sendMessage('Quiero reservar');

    const anchors = [...root.querySelectorAll<HTMLAnchorElement>('.chat-panel a')];
    expect(anchors.map((a) => a.getAttribute('href'))).toEqual([
      `${ORIGIN}/reservar?slot=a`,
      `${ORIGIN}/reservar?slot=2026-09-28T10:00&doctorId=d1`,
    ]);
    expect(q('.chat-msg__link-text')?.textContent?.trim()).toBe(
      'Otro sitio: https://evil.example.com/reservar',
    );
    expect(root.querySelector('a[href^="https://otro.com"]')).toBeNull();

    q<HTMLAnchorElement>('.chat-msg__link')!.click();
    await render();

    expect(navigate).toHaveBeenCalledWith('/reservar?slot=2026-09-28T10:00&doctorId=d1');
    expect(q('.chat-panel')).toBeNull();
  });

  it.each([
    [409, 'chatbot.errors.busy'],
    [429, 'chatbot.errors.limit'],
    [503, 'chatbot.errors.unavailable'],
    [500, 'chatbot.errors.generic'],
    [0, 'chatbot.errors.generic'],
  ])('un error %s muestra un mensaje amable', async (status, key) => {
    const { chatbot, openPanel, sendMessage, q } = setup();
    chatbot.send.mockReturnValue(throwError(() => new HttpErrorResponse({ status })));
    await openPanel();

    await sendMessage('Hola');

    expect(q('.chat-msg--error')?.textContent?.trim()).toBe(key);
  });

  it('un error que no es HTTP también muestra el mensaje genérico', async () => {
    const { chatbot, openPanel, sendMessage, q } = setup();
    chatbot.send.mockReturnValue(throwError(() => new Error('x')));
    await openPanel();

    await sendMessage('Hola');

    expect(q('.chat-msg--error')?.textContent?.trim()).toBe('chatbot.errors.generic');
  });

  it('"Borrar conversación" vacía el historial', async () => {
    const { chatbot, openPanel, sendMessage, bubbles, q, render } = setup(user('patient'));
    await openPanel();
    const clearButton = () => q<HTMLButtonElement>('.chat-panel__icon-btn')!;
    expect(clearButton().disabled).toBe(true);
    await sendMessage('Hola');

    clearButton().click();
    await render();

    expect(chatbot.clear).toHaveBeenCalledWith('account');
    expect(bubbles()).toHaveLength(1);
  });

  it('si borrar falla, lo avisa y conserva el historial', async () => {
    const { chatbot, openPanel, sendMessage, q, render, bubbles } = setup(user('patient'));
    chatbot.clear.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    await openPanel();
    await sendMessage('Hola');

    q<HTMLButtonElement>('.chat-panel__icon-btn')!.click();
    await render();

    expect(bubbles()).toHaveLength(4);
    expect(q('.chat-msg--error')?.textContent?.trim()).toBe('chatbot.errors.clear');
  });

  it('el botón de cerrar del encabezado cierra el panel', async () => {
    const { q, openPanel, render } = setup();
    await openPanel();

    q<HTMLButtonElement>('.chat-panel__icon-btn:last-of-type')!.click();
    await render();

    expect(q('.chat-panel')).toBeNull();
  });

  describe('modo invitado (la landing)', () => {
    it('con sesión de paciente igual saluda como visitante y chatea como invitado', async () => {
      const { chatbot, bubbles, openPanel, sendMessage, q, render } = setup(user('patient'), true);
      await openPanel();

      expect(bubbles()[0].textContent?.trim()).toBe('chatbot.welcome.guest');
      await sendMessage('¿Horarios?');
      expect(chatbot.send).toHaveBeenCalledWith('¿Horarios?', undefined, 'guest');

      q<HTMLButtonElement>('.chat-panel__icon-btn')!.click();
      await render();
      expect(chatbot.clear).toHaveBeenCalledWith('guest');
    });
  });
});

describe('ChatWidgetComponent: QR de pago (CLI-237)', () => {
  const QR: ChatQrPayment = {
    type: 'qr_payment',
    chargeId: 'charge-1',
    amountBob: 1050,
    imageBase64: 'iVBORw0KGgoQR',
    lines: [
      { treatment: 'Resina simple', amountBob: 250 },
      { treatment: 'Endodoncia', amountBob: 800 },
    ],
  };

  async function withQr() {
    const ctx = setup(user('patient'));
    ctx.chatbot.send.mockReturnValue(
      of({ reply: 'Aquí tienes tu QR.', links: [], attachments: [QR] } satisfies ChatbotReply),
    );
    await ctx.openPanel();
    await ctx.sendMessage('quiero pagar');
    return ctx;
  }

  afterEach(() => vi.restoreAllMocks());

  it('muestra el texto y, en su propia burbuja, la tarjeta con la imagen, el monto y lo que cubre', async () => {
    const { q, root } = await withQr();

    expect(root.textContent).toContain('Aquí tienes tu QR.');
    const image = q<HTMLImageElement>('.chat-qr__image')!;
    expect(image.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgoQR');
    expect(image.getAttribute('alt')).toBeTruthy();
    expect(
      [...root.querySelectorAll('.chat-qr__lines li')].map((line) => line.textContent?.trim()),
    ).toEqual(['Resina simple: Bs. 250,00', 'Endodoncia: Bs. 800,00']);
    expect(q<HTMLAnchorElement>('.chat-qr a[download]')?.getAttribute('href')).toBe(
      'data:image/png;base64,iVBORw0KGgoQR',
    );
  });

  it('usa los textos del paciente, con el monto como en el resto del sistema', async () => {
    const ctx = setup(user('patient'));
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', {
      chatbot: {
        qr: {
          title: 'QR de pago por Bs. {{amount}}',
          alt: 'Código QR para pagar Bs. {{amount}}',
          paidMessage: '¡Listo! Recibimos tu pago de Bs. {{amount}}. Gracias.',
        },
      },
    });
    translate.use('es');
    ctx.chatbot.send.mockReturnValue(
      of({ reply: 'Aquí tienes tu QR.', links: [], attachments: [QR] } satisfies ChatbotReply),
    );
    ctx.quotes.verifyMyQrCharge.mockReturnValue(of({ status: 'paid', quote: {} }));
    await ctx.openPanel();
    await ctx.sendMessage('quiero pagar');

    expect(ctx.q('.chat-qr__title')?.textContent?.trim()).toBe('QR de pago por Bs. 1.050,00');
    expect(ctx.q('.chat-qr__image')?.getAttribute('alt')).toBe('Código QR para pagar Bs. 1.050,00');
    // Solo la indicación de cómo pagar: la regla de no reembolso es del QR del doctor.
    expect(
      [...ctx.root.querySelectorAll('.chat-qr__hint')].map((hint) => hint.textContent?.trim()),
    ).toEqual(['chatbot.qr.expires']);
    expect(ctx.q('.chat-qr__btn--primary')?.textContent?.trim()).toBe('chatbot.qr.check');
    expect(ctx.q('.chat-qr__btn--ghost')?.textContent?.trim()).toBe('chatbot.qr.cancel');

    ctx.q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
    await ctx.render();

    expect(ctx.bubbles().at(-1)?.textContent?.trim()).toBe(
      '¡Listo! Recibimos tu pago de Bs. 1.050,00. Gracias.',
    );
  });

  it('el QR del paciente nunca pasa por los endpoints del doctor ni avisa al panel', async () => {
    const { q, quotes, finances, render } = await withQr();
    const settled: ChatActionSettled[] = [];
    const subscription = TestBed.inject(ChatActionEvents).settled$.subscribe((event) =>
      settled.push(event),
    );
    onTestFinished(() => subscription.unsubscribe());
    quotes.verifyMyQrCharge.mockReturnValue(of({ status: 'paid', quote: {} }));

    q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
    await render();

    expect(finances.verifyQrCharge).not.toHaveBeenCalled();
    expect(finances.cancelQrCharge).not.toHaveBeenCalled();
    expect(settled).toEqual([]);
  });

  it('"Ya pagué" verifica ese cobro y, si se pagó, lo marca pagado y agradece', async () => {
    const { q, quotes, render, root } = await withQr();
    quotes.verifyMyQrCharge.mockReturnValue(of({ status: 'paid', quote: {} }));

    q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
    await render();

    expect(quotes.verifyMyQrCharge).toHaveBeenCalledWith('charge-1');
    expect(q('.chat-qr')?.getAttribute('data-state')).toBe('paid');
    expect(q('.chat-qr__image')).toBeNull();
    expect(root.querySelectorAll('.chat-msg--assistant').length).toBeGreaterThanOrEqual(4);
  });

  it('si el banco todavía no acredita, sigue mostrando el QR con el aviso', async () => {
    const { q, quotes, render } = await withQr();
    quotes.verifyMyQrCharge.mockReturnValue(of({ status: 'pending' }));

    q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
    await render();

    expect(q('.chat-qr')?.getAttribute('data-state')).toBe('waiting');
    expect(q('.chat-qr__image')).not.toBeNull();
    expect(q('.chat-qr output')).not.toBeNull();
  });

  it('"Anular" anula el cobro y saca el QR', async () => {
    const { q, quotes, render } = await withQr();
    quotes.cancelMyQrCharge.mockReturnValue(of({ status: 'cancelled' }));

    q<HTMLButtonElement>('.chat-qr__btn--ghost')!.click();
    await render();

    expect(quotes.cancelMyQrCharge).toHaveBeenCalledWith('charge-1');
    expect(q('.chat-qr')?.getAttribute('data-state')).toBe('cancelled');
    expect(q('.chat-qr__image')).toBeNull();
  });

  it('si al anular el banco dice que ya estaba pagado, queda como pagado', async () => {
    const { q, quotes, render } = await withQr();
    quotes.cancelMyQrCharge.mockReturnValue(of({ status: 'paid', quote: {} }));

    q<HTMLButtonElement>('.chat-qr__btn--ghost')!.click();
    await render();

    expect(q('.chat-qr')?.getAttribute('data-state')).toBe('paid');
  });

  it('un error al verificar se avisa y deja reintentar', async () => {
    const { q, quotes, render } = await withQr();
    quotes.verifyMyQrCharge.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );

    q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
    await render();

    expect(q('.chat-qr [role="alert"]')).not.toBeNull();
    expect(q<HTMLButtonElement>('.chat-qr__btn--primary')!.disabled).toBe(false);
  });

  it('mientras verifica no deja apretar dos veces', async () => {
    const { q, quotes, render } = await withQr();
    const pending = new Subject<{ status: 'pending' }>();
    quotes.verifyMyQrCharge.mockReturnValue(pending);

    q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
    await render();

    expect(q<HTMLButtonElement>('.chat-qr__btn--primary')!.disabled).toBe(true);
    q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
    expect(quotes.verifyMyQrCharge).toHaveBeenCalledTimes(1);
    pending.next({ status: 'pending' });
    pending.complete();
  });
});

describe('ChatWidgetComponent: el doctor y las propuestas del asistente', () => {
  const ACTION_ID = '0b9d2c0e-5a43-4f0e-9d27-1f6b6f1f2a11';
  const DOCTOR = user('odontologist');
  const AGENDA_LINK = {
    label: 'Ver en la agenda',
    url: `${ORIGIN}/dashboard/agenda?dia=2026-12-29&cita=appt-9`,
  };
  const DONE: ChatActionOutcome = {
    status: 'done',
    message: 'Cita agendada: martes, 29 de diciembre, 10:30 · Ana Rojas',
    links: [AGENDA_LINK],
  };

  function proposal(overrides: Partial<ChatActionProposal> = {}): ChatActionProposal {
    return {
      type: 'action',
      actionId: ACTION_ID,
      kind: 'appointment_create',
      title: 'Cita nueva',
      lines: [
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Día y hora', value: 'martes, 29 de diciembre, 10:30' },
      ],
      note: 'Se le avisa al paciente si tiene activados los avisos.',
      confirmLabel: 'Agendar cita',
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      ...overrides,
    };
  }

  const enabled =
    (pending: ChatActionProposal[] = []) =>
    () =>
      of({ enabled: true, pending });

  /** El doctor pidió algo y el asistente dejó su tarjeta. */
  async function withProposal(card: ChatActionProposal = proposal()) {
    const ctx = setup(DOCTOR, false, enabled());
    ctx.chatbot.send.mockReturnValue(
      of({
        reply: 'Revisa los datos y confirma.',
        links: [],
        attachments: [card],
      } satisfies ChatbotReply),
    );
    const settled: ChatActionSettled[] = [];
    const subscription = TestBed.inject(ChatActionEvents).settled$.subscribe((event) =>
      settled.push(event),
    );
    onTestFinished(() => subscription.unsubscribe());
    await ctx.openPanel();
    await ctx.sendMessage('agenda a Ana Rojas mañana a las 10:30');
    const status = () => ctx.q<HTMLElement>('.action-card')?.dataset['status'];
    const press = async (selector: string) => {
      ctx.q<HTMLButtonElement>(selector)!.click();
      await ctx.render();
    };
    const confirm = () => press('.action-card__confirm');
    const discard = () => press('.action-card__discard');
    const cardText = (selector: string) =>
      ctx.q(selector)?.textContent?.trim().replace(/\s+/g, ' ');
    return { ...ctx, settled, status, confirm, discard, cardText };
  }

  afterEach(() => vi.restoreAllMocks());

  describe('al cargar el panel', () => {
    it('el doctor pregunta una sola vez si hay acciones y qué dejó sin confirmar', async () => {
      const { chatbot, openPanel, render, q } = setup(DOCTOR, false, enabled());
      await render();

      expect(chatbot.actionsState).toHaveBeenCalledTimes(1);

      await openPanel();
      q<HTMLButtonElement>('.chat-launcher')!.click();
      await render();
      await openPanel();
      expect(chatbot.actionsState).toHaveBeenCalledTimes(1);
    });

    it('el administrador no lo pregunta ni recibe tarjetas: él no cambia nada desde el chat', async () => {
      const { chatbot, openPanel, q } = setup(user('admin'), false, enabled([proposal()]));
      await openPanel();

      expect(chatbot.actionsState).not.toHaveBeenCalled();
      expect(q('app-chat-action-card')).toBeNull();
    });

    it.each<[string, AuthenticatedUser | null, boolean]>([
      ['un visitante', null, false],
      ['el administrador en la landing (modo invitado)', user('admin'), true],
      ['un doctor en la landing (modo invitado)', DOCTOR, true],
      ['un paciente en la landing (modo invitado)', user('patient'), true],
    ])('%s no lo pregunta ni ve atajos', async (_who, currentUser, guest) => {
      const { chatbot, openPanel, q } = setup(currentUser, guest, enabled([proposal()]));
      await openPanel();

      expect(chatbot.actionsState).not.toHaveBeenCalled();
      expect(q('.chat-suggestions')).toBeNull();
      expect(q('app-chat-action-card')).toBeNull();
    });

    it('un paciente no lo pregunta ni recibe tarjetas: él no cambia nada desde el chat', async () => {
      const { chatbot, openPanel, q } = setup(user('patient'), false, enabled([proposal()]));
      await openPanel();

      expect(chatbot.actionsState).not.toHaveBeenCalled();
      expect(q('app-chat-action-card')).toBeNull();
    });

    it('con las acciones encendidas el saludo dice que puede agendar', async () => {
      const { openPanel, bubbles } = setup(DOCTOR, false, enabled());
      await openPanel();

      expect(bubbles()[0].textContent?.trim()).toBe('chatbot.welcome.doctorActions');
    });

    describe('con el permiso de administrador en el asistente', () => {
      const withAccess = (actions: boolean) => () =>
        of<ChatActionsState>({ enabled: actions, pending: [], adminAccess: true });
      const words = (text: string | null | undefined) => text?.replace(/\s+/g, ' ').trim();

      it('la bienvenida suma una línea: también le pregunta por lo de la clínica', async () => {
        const { openPanel, bubbles } = setup(DOCTOR, false, withAccess(false));
        await openPanel();

        expect(words(bubbles()[0].textContent)).toBe(
          'chatbot.welcome.doctor chatbot.welcome.clinicAccess',
        );
      });

      it('con las acciones encendidas la suma a la bienvenida que dice que puede agendar', async () => {
        const { openPanel, bubbles } = setup(DOCTOR, false, withAccess(true));
        await openPanel();

        expect(words(bubbles()[0].textContent)).toBe(
          'chatbot.welcome.doctorActions chatbot.welcome.clinicAccess',
        );
      });

      it('suma un atajo a los cobros de la clínica, entre sus consultas y lo que deja listo para confirmar', async () => {
        const { openPanel, root } = setup(DOCTOR, false, withAccess(true));
        await openPanel();

        expect(
          [...root.querySelectorAll('.chat-suggestion')].map((b) => b.textContent?.trim()),
        ).toEqual([
          'chatbot.suggestions.today',
          'chatbot.suggestions.debts',
          'chatbot.suggestions.payments',
          'chatbot.suggestions.clinicCollectedMonth',
          'chatbot.suggestions.schedule',
          'chatbot.suggestions.charge',
          'chatbot.suggestions.record',
        ]);
      });

      it('ese atajo se envía tal cual', async () => {
        const { openPanel, root, chatbot, render } = setup(DOCTOR, false, withAccess(false));
        TestBed.inject(TranslateService).use('es');
        await openPanel();

        [...root.querySelectorAll<HTMLButtonElement>('.chat-suggestion')]
          .find((b) => b.textContent?.trim() === 'chatbot.suggestions.clinicCollectedMonth')!
          .click();
        await render();

        expect(chatbot.send).toHaveBeenCalledWith(
          'chatbot.suggestions.clinicCollectedMonth',
          'es',
          'account',
        );
      });

      it('sin el permiso no hay línea ni atajo', async () => {
        const { openPanel, bubbles, root } = setup(DOCTOR, false, enabled());
        await openPanel();

        expect(bubbles()[0].textContent).not.toContain('chatbot.welcome.clinicAccess');
        expect(root.textContent).not.toContain('chatbot.suggestions.clinicCollectedMonth');
      });
    });

    it('si no se pudo preguntar, el chat sigue sirviendo para consultar', async () => {
      const { openPanel, bubbles, sendMessage, q } = setup(DOCTOR, false, () =>
        throwError(() => new HttpErrorResponse({ status: 500 })),
      );
      await openPanel();

      expect(bubbles()[0].textContent?.trim()).toBe('chatbot.welcome.doctor');
      expect(q('.chat-msg--error')).toBeNull();
      await sendMessage('¿Qué tengo hoy?');
      expect(bubbles().at(-1)?.textContent?.trim()).toBe('Respuesta');
    });

    it('lo que quedó sin confirmar vuelve a la conversación, con una línea que lo explica', async () => {
      const second = proposal({
        actionId: 'b2',
        title: 'Cancelar una cita',
        confirmLabel: 'Cancelar cita',
      });
      const { openPanel, bubbles, root } = setup(DOCTOR, false, enabled([proposal(), second]));
      await openPanel();

      expect(bubbles()[1].textContent?.trim()).toBe('chatbot.action.restored');
      const titles = [...root.querySelectorAll('.action-card__title')].map((t) => t.textContent);
      expect(titles).toEqual(['Cita nueva', 'Cancelar una cita']);
      expect(root.querySelectorAll('.action-card[data-status="pending"]')).toHaveLength(2);
    });
  });

  describe('atajos del chat vacío', () => {
    const labels = (root: HTMLElement) =>
      [...root.querySelectorAll('.chat-suggestion')].map((b) => b.textContent?.trim());

    it('con acciones: lo que más pide y lo que puede dejar listo para confirmar', async () => {
      const { openPanel, root, q } = setup(DOCTOR, false, enabled());
      await openPanel();

      expect(labels(root)).toEqual([
        'chatbot.suggestions.today',
        'chatbot.suggestions.debts',
        'chatbot.suggestions.payments',
        'chatbot.suggestions.schedule',
        'chatbot.suggestions.charge',
        'chatbot.suggestions.record',
      ]);
      expect(q('.chat-suggestions')?.getAttribute('aria-label')).toBe('chatbot.suggestions.label');
    });

    it('sin acciones no ofrece agendar, cobrar ni registrar', async () => {
      const { openPanel, root } = setup(DOCTOR);
      await openPanel();

      expect(labels(root)).toEqual([
        'chatbot.suggestions.today',
        'chatbot.suggestions.debts',
        'chatbot.suggestions.payments',
      ]);
    });

    it('el paciente tiene los suyos: lo que más pregunta, y ninguno que cambie algo', async () => {
      const { openPanel, root, q } = setup(user('patient'), false, enabled());
      await openPanel();

      expect(labels(root)).toEqual([
        'chatbot.suggestions.myNextAppointment',
        'chatbot.suggestions.myBalance',
        'chatbot.suggestions.payQr',
        'chatbot.suggestions.changeAppointment',
      ]);
      expect(q('.chat-suggestions')?.getAttribute('aria-label')).toBe('chatbot.suggestions.label');
    });

    it('el administrador tiene los suyos: solo consultas, ninguno que cambie algo', async () => {
      const { openPanel, root, q } = setup(user('admin'), false, enabled());
      await openPanel();

      expect(labels(root)).toEqual([
        'chatbot.suggestions.clinicToday',
        'chatbot.suggestions.clinicCollected',
        'chatbot.suggestions.clinicDoctors',
        'chatbot.suggestions.assistantCost',
      ]);
      expect(q('.chat-suggestions')?.getAttribute('aria-label')).toBe('chatbot.suggestions.label');
    });

    it('un atajo del administrador se envía con un toque, sin dejar nada a medio escribir', async () => {
      const { chatbot, openPanel, root, render, q } = setup(user('admin'));
      TestBed.inject(TranslateService).use('es');
      await openPanel();

      [...root.querySelectorAll<HTMLButtonElement>('.chat-suggestion')]
        .find((b) => b.textContent?.trim() === 'chatbot.suggestions.clinicCollected')!
        .click();
      await render();

      expect(chatbot.send).toHaveBeenCalledWith(
        'chatbot.suggestions.clinicCollected',
        'es',
        'account',
      );
      expect(q('.chat-suggestions')).toBeNull();
    });

    it('un atajo del paciente se envía con un toque, sin dejar nada a medio escribir', async () => {
      const { chatbot, openPanel, root, render, q } = setup(user('patient'));
      TestBed.inject(TranslateService).use('es');
      await openPanel();

      [...root.querySelectorAll<HTMLButtonElement>('.chat-suggestion')]
        .find((b) => b.textContent?.trim() === 'chatbot.suggestions.changeAppointment')!
        .click();
      await render();

      expect(chatbot.send).toHaveBeenCalledWith(
        'chatbot.suggestions.changeAppointment',
        'es',
        'account',
      );
      expect(q('.chat-suggestions')).toBeNull();
    });

    it('un atajo de consulta se envía con un toque y los atajos desaparecen', async () => {
      const { chatbot, openPanel, root, q, render, bubbles } = setup(DOCTOR, false, enabled());
      TestBed.inject(TranslateService).use('es');
      await openPanel();

      q<HTMLButtonElement>('.chat-suggestion')!.click();
      await render();

      expect(chatbot.send).toHaveBeenCalledWith('chatbot.suggestions.today', 'es', 'account');
      expect(bubbles().map((b) => b.textContent?.trim())).toEqual([
        'chatbot.welcome.doctorActions',
        'chatbot.suggestions.today',
        'Respuesta',
      ]);
      expect(labels(root)).toEqual([]);
    });

    it.each([
      ['chatbot.suggestions.schedule', 'chatbot.suggestions.scheduleDraft'],
      ['chatbot.suggestions.charge', 'chatbot.suggestions.chargeDraft'],
      ['chatbot.suggestions.record', 'chatbot.suggestions.recordDraft'],
    ])(
      '«%s» deja la frase empezada y el cursor en el campo, sin enviar nada',
      async (label, draft) => {
        const { chatbot, openPanel, root, q, render } = setup(DOCTOR, false, enabled());
        await openPanel();

        [...root.querySelectorAll<HTMLButtonElement>('.chat-suggestion')]
          .find((chip) => chip.textContent?.trim() === label)!
          .click();
        await render();

        const field = q<HTMLTextAreaElement>('.chat-panel__input')!;
        expect(chatbot.send).not.toHaveBeenCalled();
        expect(field.value).toBe(draft);
        expect(document.activeElement).toBe(field);
        expect(field.selectionStart).toBe(field.value.length);
        // Sigue sin haber escrito nada: los atajos no se van.
        expect(labels(root)).toHaveLength(6);
      },
    );

    it('mientras el asistente responde, un atajo no manda otro mensaje', async () => {
      const { chatbot, openPanel, root, sendMessage } = setup(DOCTOR, false, enabled([proposal()]));
      const pending = new Subject<ChatbotReply>();
      chatbot.send.mockReturnValue(pending);
      await openPanel();
      // Con una tarjeta recuperada y nada escrito, los atajos siguen a la vista.
      const first = root.querySelector<HTMLButtonElement>('.chat-suggestion')!;
      first.click();
      first.click();
      await sendMessage('otra');

      expect(chatbot.send).toHaveBeenCalledTimes(1);
      pending.complete();
    });
  });

  describe('la tarjeta', () => {
    it('va en su propia burbuja, debajo del texto, con los datos exactos', async () => {
      const { bubbles, cardText, status } = await withProposal();

      expect(bubbles().at(-2)?.textContent?.trim()).toBe('Revisa los datos y confirma.');
      expect(bubbles().at(-1)?.classList.contains('chat-msg--card')).toBe(true);
      expect(status()).toBe('pending');
      expect(cardText('.action-card__title')).toBe('Cita nueva');
      expect(cardText('.action-card__lines')).toContain('Ana Rojas');
    });

    it('confirmar manda solo el id, muestra lo que quedó guardado y avisa a la agenda', async () => {
      const { chatbot, confirm, status, cardText, settled, q } = await withProposal();
      chatbot.confirmAction.mockReturnValue(of(DONE));

      await confirm();

      expect(chatbot.confirmAction).toHaveBeenCalledTimes(1);
      expect(chatbot.confirmAction).toHaveBeenCalledWith(ACTION_ID);
      expect(status()).toBe('done');
      expect(cardText('.action-card__result')).toContain('Cita agendada: martes, 29 de diciembre');
      expect(q('.action-card__confirm')).toBeNull();
      expect(settled).toEqual([{ kind: 'appointment_create' }]);
    });

    it('el botón «Ver en la agenda» queda debajo y navega dentro del panel', async () => {
      const { chatbot, confirm, q, render } = await withProposal();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      chatbot.confirmAction.mockReturnValue(of(DONE));
      await confirm();

      const link = q<HTMLAnchorElement>('.chat-msg--card .chat-msg__link')!;
      expect(link.textContent).toContain('Ver en la agenda');
      expect(link.querySelector('.material-symbols-outlined')?.textContent).toBe('event_available');
      link.click();
      await render();

      expect(navigate).toHaveBeenCalledWith('/dashboard/agenda?dia=2026-12-29&cita=appt-9');
      expect(q('.chat-panel')).toBeNull();
    });

    it('cinco toques seguidos guardan una sola vez', async () => {
      const { chatbot, q, render, status } = await withProposal();
      const saving = new Subject<ChatActionOutcome>();
      chatbot.confirmAction.mockReturnValue(saving);

      for (let i = 0; i < 5; i++) {
        q<HTMLButtonElement>('.action-card__confirm')!.click();
        await render();
      }

      expect(chatbot.confirmAction).toHaveBeenCalledTimes(1);
      expect(status()).toBe('confirming');
      // Tampoco se puede descartar ni borrar la conversación a mitad de camino.
      q<HTMLButtonElement>('.action-card__discard')!.click();
      await render();
      expect(chatbot.discardAction).not.toHaveBeenCalled();
      expect(q<HTMLButtonElement>('.chat-panel__icon-btn')!.disabled).toBe(true);

      saving.next(DONE);
      saving.complete();
      await render();
      expect(status()).toBe('done');
      expect(q<HTMLButtonElement>('.chat-panel__icon-btn')!.disabled).toBe(false);
    });

    it('si el servicio la rechaza, dice el motivo, deja el botón para hacerlo a mano y recarga la agenda', async () => {
      const { chatbot, confirm, status, cardText, q, settled } = await withProposal();
      chatbot.confirmAction.mockReturnValue(
        of({
          status: 'failed',
          message: 'Ya tienes una cita en ese horario. No se guardó nada.',
          links: [{ label: 'Abrir la agenda', url: `${ORIGIN}/dashboard/agenda?dia=2026-12-29` }],
        } satisfies ChatActionOutcome),
      );

      await confirm();

      expect(status()).toBe('failed');
      expect(cardText('.action-card__result')).toContain('No se guardó nada.');
      expect(cardText('.action-card__title')).toBe('Cita nueva');
      expect(q('.chat-msg--card .chat-msg__link')?.textContent).toContain('Abrir la agenda');
      expect(settled).toEqual([{ kind: 'appointment_create' }]);
    });

    describe('la invitación por WhatsApp', () => {
      const WHATSAPP = 'https://wa.me/59170012345?text=Hola%20Ana%2C%20crea%20tu%20cuenta';
      const INVITE = proposal({
        kind: 'patient_invite_send',
        title: 'Invitación para crear su cuenta',
        lines: [
          { label: 'Paciente', value: 'Ana Rojas' },
          { label: 'Por', value: 'WhatsApp' },
        ],
        confirmLabel: 'Preparar invitación',
      });

      it('al confirmar deja un botón que abre WhatsApp en otra pestaña, y el chat sigue abierto', async () => {
        const { chatbot, confirm, q, status } = await withProposal(INVITE);
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
        chatbot.confirmAction.mockReturnValue(
          of({
            status: 'done',
            message: 'Invitación lista: Ana Rojas · ábrela en WhatsApp y envíala',
            links: [{ label: 'Abrir WhatsApp', url: WHATSAPP }],
          } satisfies ChatActionOutcome),
        );

        await confirm();

        const link = q<HTMLAnchorElement>('.chat-msg--card .chat-msg__link')!;
        expect(status()).toBe('done');
        expect(link.getAttribute('href')).toBe(WHATSAPP);
        expect(link.target).toBe('_blank');
        expect(link.rel).toBe('noopener noreferrer');
        expect(link.textContent?.trim()).toBe('Abrir WhatsApp');
        expect(link.querySelector('app-whatsapp-icon')).not.toBeNull();
        expect(link.querySelector('.material-symbols-outlined')).toBeNull();
        // No es una pantalla del panel: ni navega adentro ni cierra el chat.
        expect(navigate).not.toHaveBeenCalled();
        expect(q('.chat-panel')).not.toBeNull();
        expect(q('.chat-msg__link-text')).toBeNull();
      });

      it('cualquier otro link de fuera que llegue con el resultado queda como texto', async () => {
        const { chatbot, confirm, q, root } = await withProposal(INVITE);
        chatbot.confirmAction.mockReturnValue(
          of({
            status: 'done',
            message: 'Invitación lista.',
            links: [{ label: 'Abrir WhatsApp', url: 'https://wa.me.evil.example.com/59170012345' }],
          } satisfies ChatActionOutcome),
        );

        await confirm();

        expect(q('.chat-msg--card .chat-msg__link')).toBeNull();
        expect(root.querySelector('a[href*="evil.example.com"]')).toBeNull();
        expect(q('.chat-msg__link-text')?.textContent?.trim()).toBe(
          'Abrir WhatsApp: https://wa.me.evil.example.com/59170012345',
        );
      });
    });

    it('«Descartar» la descarta en el servidor y no toca la agenda', async () => {
      const { chatbot, discard, status, cardText, settled } = await withProposal();
      chatbot.discardAction.mockReturnValue(
        of({ status: 'discarded', message: 'Descartada.', links: [] } satisfies ChatActionOutcome),
      );

      await discard();

      expect(chatbot.discardAction).toHaveBeenCalledWith(ACTION_ID);
      expect(chatbot.confirmAction).not.toHaveBeenCalled();
      expect(status()).toBe('discarded');
      expect(cardText('.action-card__result')).toBe('Cita nueva · Descartada.');
      expect(settled).toEqual([]);
    });

    it('si el servidor dice que ya venció, la tarjeta lo dice', async () => {
      const { chatbot, confirm, status, cardText, settled } = await withProposal();
      chatbot.confirmAction.mockReturnValue(
        of({
          status: 'expired',
          message: 'Esta propuesta venció. Pídemela otra vez.',
          links: [],
        } satisfies ChatActionOutcome),
      );

      await confirm();

      expect(status()).toBe('expired');
      expect(cardText('.action-card__result')).toBe('Esta propuesta venció. Pídemela otra vez.');
      expect(settled).toEqual([]);
    });

    it('si el servidor contesta que sigue pendiente, la deja lista para volver a tocar', async () => {
      const { chatbot, confirm, status, cardText } = await withProposal();
      chatbot.confirmAction.mockReturnValue(
        of({
          status: 'pending',
          message: 'Falta que confirmes.',
          links: [],
        } satisfies ChatActionOutcome),
      );

      await confirm();

      expect(status()).toBe('pending');
      expect(cardText('.action-card__problem')).toBe('Falta que confirmes.');
    });

    it('una tarjeta que cambia de estado no manda la conversación al final; un mensaje nuevo sí', async () => {
      const { chatbot, confirm, q, sendMessage, status } = await withProposal();
      chatbot.confirmAction.mockReturnValue(of(DONE));
      const list = q<HTMLElement>('.chat-panel__messages')!;
      // El doctor subió a leer algo de más arriba (jsdom: el alto del contenido es 0).
      list.scrollTop = 120;

      await confirm();
      expect(status()).toBe('done');
      expect(list.scrollTop).toBe(120);

      chatbot.send.mockReturnValue(of({ reply: 'Listo.', links: [], attachments: [] }));
      await sendMessage('gracias');
      expect(list.scrollTop).toBe(list.scrollHeight);
    });

    it('el estado sobrevive a cerrar y abrir el chat', async () => {
      const { chatbot, confirm, status, q, render, openPanel } = await withProposal();
      chatbot.confirmAction.mockReturnValue(of(DONE));
      await confirm();

      q<HTMLButtonElement>('.chat-launcher')!.click();
      await render();
      expect(q('.action-card')).toBeNull();
      await openPanel();

      expect(status()).toBe('done');
      expect(chatbot.confirmAction).toHaveBeenCalledTimes(1);
    });

    it('un adjunto que esta versión no conoce no rompe el chat', async () => {
      const { chatbot, openPanel, sendMessage, bubbles } = setup(DOCTOR, false, enabled());
      chatbot.send.mockReturnValue(
        of({
          reply: 'Listo.',
          links: [],
          attachments: [{ type: 'holograma' } as unknown as ChatAttachment],
        }),
      );
      await openPanel();

      await sendMessage('Hola');

      expect(bubbles().at(-1)?.textContent?.trim()).toBe('Listo.');
    });

    it('un botón que abre una pantalla (no una fecha) no lleva el ícono del calendario', async () => {
      const { chatbot, openPanel, sendMessage, q } = setup(DOCTOR, false, enabled());
      chatbot.send.mockReturnValue(
        of({
          reply: 'Ana Rojas debe Bs 400.',
          links: [{ label: 'Ver sus pagos', url: `${ORIGIN}/dashboard/finanzas?paciente=p1` }],
          attachments: [],
        }),
      );
      await openPanel();

      await sendMessage('¿Cuánto debe Ana Rojas?');

      expect(q('.chat-msg__link .material-symbols-outlined')?.textContent).toBe('arrow_forward');
    });
  });

  describe('cobrar con QR', () => {
    const CHARGE_QR: ChatQrPayment = {
      type: 'qr_payment',
      chargeId: 'charge-9',
      amountBob: 1250,
      imageBase64: 'iVBORw0KGgoQR',
      lines: [
        { treatment: 'Endodoncia (pieza 16)', amountBob: 800 },
        { treatment: 'Resina simple (pieza 24)', amountBob: 450 },
      ],
      origin: 'doctor',
      payer: 'Ana Rojas',
    };
    const CHARGED: ChatActionOutcome = {
      status: 'done',
      message: 'QR generado: Bs. 1.250,00 · Ana Rojas',
      links: [],
      attachments: [CHARGE_QR],
    };
    const QR_TEXTS = {
      chatbot: {
        qr: {
          doctor: {
            title: 'Cobro a {{payer}}: Bs. {{amount}}',
            paidMessage: 'Pago registrado: Bs. {{amount}} de {{payer}}.',
          },
        },
      },
    };

    /** El doctor pidió cobrar, confirmó la tarjeta y el QR quedó a la vista. */
    async function withChargeQr() {
      const ctx = await withProposal(
        proposal({
          kind: 'qr_charge_create',
          title: 'Cobro con QR',
          confirmLabel: 'Generar QR de Bs. 1.250,00',
        }),
      );
      ctx.chatbot.confirmAction.mockReturnValue(of(CHARGED));
      await ctx.confirm();
      const qrState = () => ctx.q<HTMLElement>('.chat-qr')?.dataset['state'];
      const texts = (selector: string) =>
        [...ctx.root.querySelectorAll(selector)].map((node) => node.textContent?.trim());
      return { ...ctx, qrState, texts };
    }

    it('al confirmar, el QR queda como lo último del chat, debajo de la tarjeta ya resuelta', async () => {
      const { bubbles, status, q, qrState, settled } = await withChargeQr();

      expect(status()).toBe('done');
      expect(bubbles().at(-1)?.querySelector('.chat-qr')).not.toBeNull();
      expect(bubbles().at(-2)?.classList.contains('chat-msg--card')).toBe(true);
      expect(qrState()).toBe('pending');
      expect(q<HTMLImageElement>('.chat-qr__image')?.getAttribute('src')).toBe(
        'data:image/png;base64,iVBORw0KGgoQR',
      );
      expect(settled).toEqual([{ kind: 'qr_charge_create' }]);
    });

    it('dice a quién se le cobra y cuánto, qué cubre y que no hay reembolsos', async () => {
      const { q, texts, render } = await withChargeQr();
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('es', QR_TEXTS);
      translate.use('es');
      await render();

      expect(q('.chat-qr__title')?.textContent?.trim()).toBe('Cobro a Ana Rojas: Bs. 1.250,00');
      expect(texts('.chat-qr__lines li')).toEqual([
        'Endodoncia (pieza 16): Bs. 800,00',
        'Resina simple (pieza 24): Bs. 450,00',
      ]);
      expect(texts('.chat-qr__hint')).toEqual([
        'chatbot.qr.doctor.expires',
        'chatbot.qr.doctor.noRefund',
      ]);
      expect(q('.chat-qr__btn--primary')?.textContent?.trim()).toBe('chatbot.qr.doctor.check');
      expect(q('.chat-qr__btn--ghost')?.textContent?.trim()).toBe('chatbot.qr.doctor.cancel');
      expect(q('.chat-qr a[download]')).not.toBeNull();
    });

    it('«Verificar pago» pregunta por ese cobro con el endpoint del doctor; pagado, lo dice y avisa al panel', async () => {
      const { q, finances, quotes, render, qrState, bubbles, settled } = await withChargeQr();
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('es', QR_TEXTS);
      translate.use('es');
      finances.verifyQrCharge.mockReturnValue(of({ status: 'paid', quote: {} }));

      q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
      await render();

      expect(finances.verifyQrCharge).toHaveBeenCalledTimes(1);
      expect(finances.verifyQrCharge).toHaveBeenCalledWith('charge-9');
      expect(quotes.verifyMyQrCharge).not.toHaveBeenCalled();
      expect(qrState()).toBe('paid');
      expect(q('.chat-qr__image')).toBeNull();
      expect(bubbles().at(-1)?.textContent?.trim()).toBe(
        'Pago registrado: Bs. 1.250,00 de Ana Rojas.',
      );
      expect(settled).toEqual([{ kind: 'qr_charge_create' }, { kind: 'qr_charge_paid' }]);
    });

    it('si el pago todavía no llegó, el QR sigue a la vista con el aviso del doctor y el panel no se recarga', async () => {
      const { q, finances, render, qrState, settled } = await withChargeQr();
      finances.verifyQrCharge.mockReturnValue(of({ status: 'pending' }));

      q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
      await render();

      expect(qrState()).toBe('waiting');
      expect(q('.chat-qr__image')).not.toBeNull();
      expect(q('.chat-qr output')?.textContent?.trim()).toBe('chatbot.qr.doctor.stillPending');
      expect(settled).toEqual([{ kind: 'qr_charge_create' }]);
    });

    it('si al verificar el banco ya lo anuló (venció), lo dice', async () => {
      const { q, finances, render, qrState } = await withChargeQr();
      finances.verifyQrCharge.mockReturnValue(of({ status: 'cancelled' }));

      q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
      await render();

      expect(qrState()).toBe('cancelled');
      expect(q('.chat-qr__image')).toBeNull();
    });

    it('«Anular QR» lo anula con el endpoint del doctor y saca el QR', async () => {
      const { q, finances, quotes, render, qrState, settled } = await withChargeQr();
      finances.cancelQrCharge.mockReturnValue(of({ status: 'cancelled' }));

      q<HTMLButtonElement>('.chat-qr__btn--ghost')!.click();
      await render();

      expect(finances.cancelQrCharge).toHaveBeenCalledWith('charge-9');
      expect(quotes.cancelMyQrCharge).not.toHaveBeenCalled();
      expect(qrState()).toBe('cancelled');
      expect(q('.chat-qr__image')).toBeNull();
      expect(settled).toEqual([{ kind: 'qr_charge_create' }]);
    });

    it('si al anular el banco dice que ya estaba pagado, queda pagado y el panel se entera', async () => {
      const { q, finances, render, qrState, settled } = await withChargeQr();
      finances.cancelQrCharge.mockReturnValue(of({ status: 'paid', quote: {} }));

      q<HTMLButtonElement>('.chat-qr__btn--ghost')!.click();
      await render();

      expect(qrState()).toBe('paid');
      expect(settled).toEqual([{ kind: 'qr_charge_create' }, { kind: 'qr_charge_paid' }]);
    });

    it('un error al verificar se avisa y deja reintentar', async () => {
      const { q, finances, render, qrState } = await withChargeQr();
      finances.verifyQrCharge.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 500 })),
      );

      q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
      await render();

      expect(qrState()).toBe('error');
      expect(q('.chat-qr [role="alert"]')).not.toBeNull();
      expect(q<HTMLButtonElement>('.chat-qr__btn--primary')!.disabled).toBe(false);
    });

    it('mientras verifica no deja apretar dos veces', async () => {
      const { q, finances, render } = await withChargeQr();
      const checking = new Subject<{ status: 'pending' }>();
      finances.verifyQrCharge.mockReturnValue(checking);

      q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
      await render();
      q<HTMLButtonElement>('.chat-qr__btn--primary')!.click();
      q<HTMLButtonElement>('.chat-qr__btn--ghost')!.click();

      expect(finances.verifyQrCharge).toHaveBeenCalledTimes(1);
      expect(finances.cancelQrCharge).not.toHaveBeenCalled();
      checking.next({ status: 'pending' });
      checking.complete();
    });

    it('si el cobro no se pudo generar, no aparece ningún QR', async () => {
      const { chatbot, confirm, status, q } = await withProposal(
        proposal({ kind: 'qr_charge_create', title: 'Cobro con QR' }),
      );
      chatbot.confirmAction.mockReturnValue(
        of({
          status: 'failed',
          message: 'El saldo cambió mientras tanto. Pídemelo otra vez. No se guardó nada.',
          links: [],
        } satisfies ChatActionOutcome),
      );

      await confirm();

      expect(status()).toBe('failed');
      expect(q('.chat-qr')).toBeNull();
    });

    it('una acción que no deja adjuntos no agrega burbujas', async () => {
      const { chatbot, confirm, bubbles } = await withProposal();
      const before = bubbles().length;
      chatbot.confirmAction.mockReturnValue(of({ ...DONE, attachments: [] }));

      await confirm();

      expect(bubbles()).toHaveLength(before);
    });
  });

  describe('cuando confirmar o descartar no llega a tener respuesta', () => {
    it('un corte al confirmar deja la tarjeta con el aviso y reintentar funciona', async () => {
      const { chatbot, confirm, status, cardText, settled } = await withProposal();
      chatbot.confirmAction.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 0 })),
      );
      chatbot.confirmAction.mockReturnValueOnce(of(DONE));

      await confirm();
      expect(status()).toBe('pending');
      expect(cardText('.action-card__problem')).toBe('chatbot.action.errors.confirm');
      expect(settled).toEqual([]);

      await confirm();
      expect(status()).toBe('done');
      expect(chatbot.confirmAction).toHaveBeenCalledTimes(2);
    });

    it.each([
      [429, 'pending', 'chatbot.action.errors.limit'],
      [503, 'pending', 'chatbot.action.errors.unavailable'],
      [500, 'pending', 'chatbot.action.errors.confirm'],
    ])('confirmar con un %s: sigue %s y lo explica', async (httpStatus, expected, key) => {
      const { chatbot, confirm, status, cardText } = await withProposal();
      chatbot.confirmAction.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: httpStatus })),
      );

      await confirm();

      expect(status()).toBe(expected);
      expect(cardText('.action-card__problem')).toBe(key);
    });

    it.each(['confirm', 'discard'] as const)(
      'si la propuesta ya no existe (404 al %s), la tarjeta se cierra y lo dice',
      async (step) => {
        const ctx = await withProposal();
        const gone = throwError(() => new HttpErrorResponse({ status: 404 }));
        ctx.chatbot.confirmAction.mockReturnValue(gone);
        ctx.chatbot.discardAction.mockReturnValue(gone);

        await ctx[step]();

        expect(ctx.status()).toBe('expired');
        expect(ctx.cardText('.action-card__result')).toBe('chatbot.action.gone');
        expect(ctx.q('.action-card__confirm')).toBeNull();
      },
    );

    it.each([
      [0, 'chatbot.action.errors.discard'],
      [503, 'chatbot.action.errors.discard'],
      [429, 'chatbot.action.errors.limit'],
    ])('descartar con un %s: sigue pendiente y lo explica', async (httpStatus, key) => {
      const { chatbot, discard, status, cardText } = await withProposal();
      chatbot.discardAction.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: httpStatus })),
      );

      await discard();

      expect(status()).toBe('pending');
      expect(cardText('.action-card__problem')).toBe(key);
    });

    it('un error que no es HTTP también deja reintentar', async () => {
      const { chatbot, confirm, status, cardText } = await withProposal();
      chatbot.confirmAction.mockReturnValue(throwError(() => new Error('x')));

      await confirm();

      expect(status()).toBe('pending');
      expect(cardText('.action-card__problem')).toBe('chatbot.action.errors.confirm');
    });
  });

  describe('otra petición la está guardando (otra pestaña, o un reintento tras un corte)', () => {
    const EXECUTING: ChatActionOutcome = { status: 'executing', message: 'Guardando…', links: [] };

    /** Sin esperar el segundo y medio real entre una pregunta y la otra. */
    function withoutWaiting() {
      const realSetTimeout = globalThis.setTimeout;
      vi.spyOn(globalThis, 'setTimeout').mockImplementation(((handler: () => void) =>
        realSetTimeout(handler, 0)) as typeof setTimeout);
    }

    it('vuelve a preguntar hasta saber cómo terminó', async () => {
      const { chatbot, q, render, status, settled } = await withProposal();
      withoutWaiting();
      chatbot.confirmAction.mockReturnValueOnce(of(EXECUTING)).mockReturnValueOnce(of(DONE));

      q<HTMLButtonElement>('.action-card__confirm')!.click();
      await vi.waitFor(async () => {
        await render();
        expect(status()).toBe('done');
      });

      expect(chatbot.confirmAction).toHaveBeenCalledTimes(2);
      expect(settled).toEqual([{ kind: 'appointment_create' }]);
    });

    it('si no se llega a saber, no afirma nada: manda a revisar el panel', async () => {
      const { chatbot, q, render, status, cardText, settled } = await withProposal();
      withoutWaiting();
      chatbot.confirmAction.mockReturnValue(of(EXECUTING));

      q<HTMLButtonElement>('.action-card__confirm')!.click();
      await vi.waitFor(async () => {
        await render();
        expect(status()).toBe('pending');
      });

      expect(chatbot.confirmAction).toHaveBeenCalledTimes(3);
      expect(cardText('.action-card__problem')).toBe('chatbot.action.errors.unknown');
      expect(settled).toEqual([]);
    });
  });

  describe('vencimiento', () => {
    it('al pasar la hora la tarjeta se marca vencida sola, sin esperar a que la toquen', async () => {
      const { status, cardText, q, render, chatbot } = await withProposal(
        proposal({ expiresAt: new Date(Date.now() + 40).toISOString() }),
      );
      expect(status()).toBe('pending');

      await vi.waitFor(async () => {
        await render();
        expect(status()).toBe('expired');
      });

      expect(cardText('.action-card__result')).toBe('chatbot.action.expired');
      expect(q('.action-card__confirm')).toBeNull();
      expect(chatbot.confirmAction).not.toHaveBeenCalled();
    });

    it('con dos pendientes vence cada una a su hora', async () => {
      const soon = proposal({ actionId: 'a1', expiresAt: new Date(Date.now() + 40).toISOString() });
      const later = proposal({ actionId: 'a2', title: 'Horario reservado' });
      const { openPanel, root, render } = setup(DOCTOR, false, enabled([soon, later]));
      await openPanel();
      const statuses = () =>
        [...root.querySelectorAll<HTMLElement>('.action-card')].map((c) => c.dataset['status']);

      await vi.waitFor(async () => {
        await render();
        expect(statuses()).toEqual(['expired', 'pending']);
      });
    });

    it('una que ya llegó vencida no se puede confirmar', async () => {
      const { status, render } = await withProposal(
        proposal({ expiresAt: new Date(Date.now() - 1000).toISOString() }),
      );

      await vi.waitFor(async () => {
        await render();
        expect(status()).toBe('expired');
      });
    });

    it('una fecha ilegible no la vence ni rompe nada: decide el servidor al tocar', async () => {
      const { status, render } = await withProposal(proposal({ expiresAt: 'no-es-una-fecha' }));
      await new Promise((resolve) => setTimeout(resolve, 30));
      await render();

      expect(status()).toBe('pending');
    });
  });

  describe('borrar la conversación', () => {
    it('se lleva las tarjetas y vuelven los atajos', async () => {
      const { chatbot, q, render, root } = await withProposal();
      expect(q('.chat-suggestions')).toBeNull();

      q<HTMLButtonElement>('.chat-panel__icon-btn')!.click();
      await render();

      expect(chatbot.clear).toHaveBeenCalledWith('account');
      expect(q('app-chat-action-card')).toBeNull();
      expect(root.querySelectorAll('.chat-suggestion')).toHaveLength(6);
    });
  });
});
