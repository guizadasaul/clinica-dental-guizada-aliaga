import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  Injector,
  afterNextRender,
  afterRenderEffect,
  booleanAttribute,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../../../auth/application/auth.service';
import { ChatbotService, type ChatMode } from '../../services/chatbot.service';
import { ChatActionEvents, QR_CHARGE_PAID } from '../../services/chat-action-events.service';
import { FinancesService } from '../../../finances/services/finances.service';
import { QuotesService } from '../../../quotes/services/quotes.service';
import { formatAmount } from '../../../../shared/utils/money.util';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';
import type {
  ChatActionOutcome,
  ChatActionProposal,
  ChatAttachment,
  ChatLink,
  ChatQrPayment,
} from '../../models/chat.model';
import type { ChatLocale } from '../../models/chat.request';
import {
  ChatActionCardComponent,
  type ChatActionCardState,
} from '../chat-action-card/chat-action-card';

export const CHAT_MESSAGE_MAX_LENGTH = 1000;
/**
 * Si al confirmar el servidor contesta que otra petición la está guardando
 * (otra pestaña, o un reintento después de un corte), se vuelve a preguntar.
 */
const ACTION_RECHECK_MS = 1500;
const ACTION_RECHECKS = 2;
const LOCALES: ReadonlySet<string> = new Set<ChatLocale>(['es', 'en', 'pt']);
const URL_PATTERN = /(https?:\/\/\S+)/;
/** Los botones que llevan a una fecha: reservar o la agenda. El resto abre una pantalla. */
const CALENDAR_PATH = /^\/(reservar|dashboard\/agenda)(\/|$)/;

/** Un tramo del texto: literal, o un link propio que se puede abrir. */
interface TextSegment {
  text: string;
  href: string | null;
}

/**
 * Estado de la tarjeta del QR (CLI-237). `waiting`: el banco todavía no
 * acreditó el pago cuando se presionó "Ya pagué" o "Verificar pago".
 */
type QrState = 'pending' | 'busy' | 'waiting' | 'paid' | 'cancelled' | 'error';

interface QrCard {
  payment: ChatQrPayment;
  state: QrState;
}

/** Los textos de la tarjeta del QR (claves de i18n), según quién lo generó. */
interface QrTexts {
  title: string;
  hint: string;
  /** Una regla que quien paga tiene que ver junto al QR, o null. */
  rule: string | null;
  check: string;
  cancel: string;
  stillPending: string;
  paidMessage: string;
}

/** El QR que pidió el paciente: lo paga él mismo. */
const PATIENT_QR_TEXTS: QrTexts = {
  title: 'chatbot.qr.title',
  hint: 'chatbot.qr.expires',
  rule: null,
  check: 'chatbot.qr.check',
  cancel: 'chatbot.qr.cancel',
  stillPending: 'chatbot.qr.stillPending',
  paidMessage: 'chatbot.qr.paidMessage',
};

/** El QR que generó el doctor: se lo muestra al paciente y verifica el pago. */
const DOCTOR_QR_TEXTS: QrTexts = {
  title: 'chatbot.qr.doctor.title',
  hint: 'chatbot.qr.doctor.expires',
  rule: 'chatbot.qr.doctor.noRefund',
  check: 'chatbot.qr.doctor.check',
  cancel: 'chatbot.qr.doctor.cancel',
  stillPending: 'chatbot.qr.doctor.stillPending',
  paidMessage: 'chatbot.qr.doctor.paidMessage',
};

function isDoctorQr(payment: ChatQrPayment): boolean {
  return payment.origin === 'doctor';
}

interface ChatEntry {
  id: number;
  role: 'user' | 'assistant' | 'error';
  segments: TextSegment[];
  /** Solo los errores: clave de i18n en vez de texto. */
  errorKey: string | null;
  /** Parámetros de la clave de i18n (ej. el monto pagado). */
  errorParams?: Record<string, unknown>;
  links: ChatLink[];
  qr: QrCard | null;
  /** Una propuesta del asistente que espera (o esperó) la confirmación del doctor. */
  action: ChatActionCardState | null;
}

/** Un atajo del chat vacío. */
interface Suggestion {
  /** Clave de i18n: lo que dice el botón y lo que se envía. */
  key: string;
  /** Si está, en vez de enviar deja ese texto empezado para que el doctor lo termine. */
  draftKey?: string;
}

const DOCTOR_SUGGESTIONS: readonly Suggestion[] = [
  { key: 'chatbot.suggestions.today' },
  { key: 'chatbot.suggestions.debts' },
  { key: 'chatbot.suggestions.payments' },
];
/**
 * Lo que el asistente puede dejar listo para confirmar. Cada uno pide al menos
 * el paciente: enviar el atajo solo gastaría una vuelta, así que deja la frase
 * empezada.
 */
const ACTION_SUGGESTIONS: readonly Suggestion[] = [
  { key: 'chatbot.suggestions.schedule', draftKey: 'chatbot.suggestions.scheduleDraft' },
  { key: 'chatbot.suggestions.charge', draftKey: 'chatbot.suggestions.chargeDraft' },
  { key: 'chatbot.suggestions.record', draftKey: 'chatbot.suggestions.recordDraft' },
];

/**
 * Para el doctor con permiso de administrador en el asistente: lo de la
 * clínica entera que más se mira. Se envía tal cual.
 */
const CLINIC_SUGGESTIONS: readonly Suggestion[] = [
  { key: 'chatbot.suggestions.clinicCollectedMonth' },
];

/**
 * Lo que más pide un paciente. Se envían tal cual: ninguna necesita más
 * datos. «Cambiar una cita» no la cambia: le deja el botón para escribirle a
 * su doctor.
 */
const PATIENT_SUGGESTIONS: readonly Suggestion[] = [
  { key: 'chatbot.suggestions.myNextAppointment' },
  { key: 'chatbot.suggestions.myBalance' },
  { key: 'chatbot.suggestions.payQr' },
  { key: 'chatbot.suggestions.changeAppointment' },
];

/**
 * Lo que más mira el administrador. Se envían tal cual: son consultas, y él
 * no cambia nada desde el chat.
 */
const ADMIN_SUGGESTIONS: readonly Suggestion[] = [
  { key: 'chatbot.suggestions.clinicToday' },
  { key: 'chatbot.suggestions.clinicCollected' },
  { key: 'chatbot.suggestions.clinicDoctors' },
  { key: 'chatbot.suggestions.assistantCost' },
];

type ActionPatch = Partial<Omit<ChatActionCardState, 'proposal'>>;

/** Solo es clicable lo que apunta al propio frontend (ej. /reservar?...). */
export function isOwnUrl(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

/**
 * El único destino de fuera que se abre desde el chat: WhatsApp, con el
 * mensaje de la invitación que el doctor manda a mano. Tiene que ser
 * https://wa.me exacto; cualquier otro link de fuera queda como texto.
 */
export function isWhatsappUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && hostname === 'wa.me';
  } catch {
    return false;
  }
}

/**
 * Parte el texto en tramos literales y links propios. Nunca se usa innerHTML:
 * cada tramo se interpola como texto, así que un "<img onerror>" se ve tal cual.
 */
export function toSegments(text: string, origin: string): TextSegment[] {
  return text
    .split(URL_PATTERN)
    .filter((part) => part !== '')
    .map((part) => ({
      text: part,
      href: URL_PATTERN.test(part) && isOwnUrl(part, origin) ? part : null,
    }));
}

function errorKeyFor(error: unknown): string {
  const status = error instanceof HttpErrorResponse ? error.status : 0;
  if (status === 409) return 'chatbot.errors.busy';
  if (status === 429) return 'chatbot.errors.limit';
  if (status === 503) return 'chatbot.errors.unavailable';
  return 'chatbot.errors.generic';
}

/**
 * Confirmar o descartar no llegó a tener respuesta. La tarjeta sigue ahí para
 * reintentar (confirmar dos veces no guarda dos veces), salvo que la propuesta
 * ya no exista.
 */
function actionFailurePatch(error: unknown, step: 'confirm' | 'discard'): ActionPatch {
  const status = error instanceof HttpErrorResponse ? error.status : 0;
  if (status === 404) {
    return { status: 'expired', message: null, messageKey: 'chatbot.action.gone' };
  }
  let messageKey = `chatbot.action.errors.${step}`;
  if (status === 429) {
    messageKey = 'chatbot.action.errors.limit';
  } else if (status === 503 && step === 'confirm') {
    messageKey = 'chatbot.action.errors.unavailable';
  }
  return { status: 'pending', message: null, messageKey };
}

function expiresAtMs(card: ChatActionCardState): number {
  return Date.parse(card.proposal.expiresAt);
}

/**
 * Asistente virtual flotante (CLI-97): en la landing responde como visitante
 * y en el dashboard con la cuenta logueada (el backend decide qué puede ver
 * cada rol; acá solo cambia la bienvenida).
 */
@Component({
  selector: 'app-chat-widget',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, ChatActionCardComponent, WhatsappIconComponent],
  templateUrl: './chat-widget.html',
  styleUrl: './chat-widget.scss',
})
export class ChatWidgetComponent {
  private readonly chatbot = inject(ChatbotService);
  private readonly actionEvents = inject(ChatActionEvents);
  private readonly quotes = inject(QuotesService);
  private readonly finances = inject(FinancesService);
  private readonly auth = inject(AuthService);
  private readonly translate = inject(TranslateService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);

  private readonly messageList = viewChild<ElementRef<HTMLElement>>('messageList');
  private readonly input = viewChild<ElementRef<HTMLTextAreaElement>>('input');
  private readonly launcher = viewChild<ElementRef<HTMLButtonElement>>('launcher');

  protected readonly maxLength = CHAT_MESSAGE_MAX_LENGTH;
  protected readonly open = signal(false);
  protected readonly messages = signal<ChatEntry[]>([]);
  protected readonly draft = signal('');
  protected readonly sending = signal(false);
  private nextId = 0;

  protected readonly canSend = computed(() => this.draft().trim().length > 0 && !this.sending());
  /** El servidor dice si el asistente puede proponer acciones (agendar, cancelar...). */
  private readonly actionsEnabled = signal(false);
  /** El servidor dice si el doctor tiene el permiso de administrador en el asistente. */
  private readonly adminAccess = signal(false);
  private actionsRequested = false;

  /**
   * En la landing el chat responde siempre como visitante, aunque haya
   * sesión: las consultas de la cuenta se hacen desde el panel.
   */
  readonly guest = input(false, { transform: booleanAttribute });

  protected readonly welcomeKey = computed(() => {
    if (this.guest()) return 'chatbot.welcome.guest';
    switch (this.auth.currentUser()?.role) {
      case 'patient':
        return 'chatbot.welcome.patient';
      case 'odontologist':
        return this.actionsEnabled() ? 'chatbot.welcome.doctorActions' : 'chatbot.welcome.doctor';
      case 'admin':
        return 'chatbot.welcome.admin';
      default:
        return 'chatbot.welcome.guest';
    }
  });

  /** El doctor en su panel: el único que tiene tarjetas de confirmación. */
  private readonly isDoctor = computed(
    () => !this.guest() && this.auth.currentUser()?.role === 'odontologist',
  );
  /** El paciente en su panel: tiene atajos, y nunca tarjetas. */
  private readonly isPatient = computed(
    () => !this.guest() && this.auth.currentUser()?.role === 'patient',
  );

  /** El administrador en su panel: tiene atajos de consulta, y nunca tarjetas. */
  private readonly isAdmin = computed(
    () => !this.guest() && this.auth.currentUser()?.role === 'admin',
  );

  /** Atajos mientras no escribió nada: lo que más pide, a un toque. */
  protected readonly suggestions = computed<readonly Suggestion[]>(() => {
    if (this.messages().some((entry) => entry.role === 'user')) {
      return [];
    }
    if (this.isPatient()) {
      return PATIENT_SUGGESTIONS;
    }
    if (this.isAdmin()) {
      return ADMIN_SUGGESTIONS;
    }
    if (!this.isDoctor()) {
      return [];
    }
    return [
      ...DOCTOR_SUGGESTIONS,
      ...(this.adminAccess() ? CLINIC_SUGGESTIONS : []),
      ...(this.actionsEnabled() ? ACTION_SUGGESTIONS : []),
    ];
  });

  /** La línea que se suma a la bienvenida del doctor con permiso de administrador. */
  protected readonly welcomeExtraKey = computed(() =>
    this.isDoctor() && this.adminAccess() ? 'chatbot.welcome.clinicAccess' : null,
  );

  /** Una tarjeta está esperando al servidor: borrar la conversación ahora la dejaría sin resultado. */
  protected readonly actionBusy = computed(() =>
    this.messages().some(
      (entry) => entry.action?.status === 'confirming' || entry.action?.status === 'discarding',
    ),
  );

  /**
   * Lo que manda la conversación al final: un mensaje nuevo o un QR que cambió
   * (como antes). El estado de una propuesta no entra: la tarjeta se acomoda
   * sola y solo cuando el doctor la tocó.
   */
  private readonly scrollKey = computed(() =>
    this.messages()
      .map((entry) => entry.qr?.state ?? '')
      .join('|'),
  );

  /** Cuándo vence la próxima propuesta pendiente (ms), o null si no hay ninguna. */
  private readonly nextExpiry = computed(() => {
    let next: number | null = null;
    for (const entry of this.messages()) {
      if (entry.action?.status !== 'pending') continue;
      const at = expiresAtMs(entry.action);
      if (!Number.isNaN(at) && (next === null || at < next)) {
        next = at;
      }
    }
    return next;
  });

  constructor() {
    // Cada mensaje nuevo (o el "escribiendo…") deja el historial al final. Una
    // propuesta que cambia de estado (se confirmó, venció) no le mueve la
    // conversación a quien está leyendo.
    afterRenderEffect(() => {
      this.scrollKey();
      this.sending();
      const list = this.messageList()?.nativeElement;
      if (list) {
        list.scrollTop = list.scrollHeight;
      }
    });
    // El doctor, apenas carga su panel: si el asistente puede proponer y lo que
    // dejó sin confirmar (una recarga vacía la conversación, no las propuestas).
    effect(() => {
      if (this.isDoctor() && !this.actionsRequested) {
        this.actionsRequested = true;
        untracked(() => void this.loadActionsState());
      }
    });
    // Una propuesta vencida se dice en la tarjeta sin esperar a que la toquen.
    effect((onCleanup) => {
      const next = this.nextExpiry();
      if (next === null) return;
      const timer = setTimeout(() => this.expireDue(), Math.max(0, next - Date.now()));
      onCleanup(() => clearTimeout(timer));
    });
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.open()) {
      this.close();
    }
  }

  protected toggle(): void {
    if (this.open()) {
      this.close();
      return;
    }
    this.open.set(true);
    this.focusAfterRender(() => this.input()?.nativeElement);
  }

  protected close(): void {
    this.open.set(false);
    this.focusAfterRender(() => this.launcher()?.nativeElement);
  }

  protected onInput(event: Event): void {
    this.draft.set((event.target as HTMLTextAreaElement).value);
  }

  /** Enter envía; Shift+Enter hace un salto de línea. */
  protected onEnter(event: Event): void {
    if ((event as KeyboardEvent).shiftKey) return;
    event.preventDefault();
    void this.submit();
  }

  protected async submit(event?: Event): Promise<void> {
    event?.preventDefault();
    const text = this.draft().trim();
    if (!text || this.sending()) return;

    this.push('user', text);
    this.draft.set('');
    this.sending.set(true);
    try {
      const { reply, links, attachments } = await firstValueFrom(
        this.chatbot.send(text, this.locale(), this.mode()),
      );
      this.push('assistant', reply, links, attachments);
    } catch (error) {
      this.pushError(errorKeyFor(error));
    } finally {
      this.sending.set(false);
      this.focusAfterRender(() => this.input()?.nativeElement);
    }
  }

  protected async clear(): Promise<void> {
    try {
      await firstValueFrom(this.chatbot.clear(this.mode()));
      this.messages.set([]);
    } catch {
      this.pushError('chatbot.errors.clear');
    }
  }

  /** Un atajo: lo envía tal cual, o deja la frase empezada para que la termine quien escribe. */
  protected useSuggestion(suggestion: Suggestion): void {
    if (this.sending()) return;
    if (suggestion.draftKey) {
      this.draft.set(this.translate.instant(suggestion.draftKey) as string);
      afterNextRender(
        () => {
          const field = this.input()?.nativeElement;
          field?.focus();
          field?.setSelectionRange(field.value.length, field.value.length);
        },
        { injector: this.injector },
      );
      return;
    }
    this.draft.set(this.translate.instant(suggestion.key) as string);
    void this.submit();
  }

  /**
   * El doctor tocó el botón de la tarjeta. Va solo el id de la propuesta: qué
   * se guarda lo decide el servidor con lo que tiene registrado.
   */
  protected async confirmAction(entryId: number): Promise<void> {
    const card = this.actionOf(entryId);
    if (card?.status !== 'pending') return;
    const { actionId, kind } = card.proposal;
    this.patchAction(entryId, { status: 'confirming', message: null, messageKey: null });
    try {
      let outcome = await firstValueFrom(this.chatbot.confirmAction(actionId));
      for (let i = 0; outcome.status === 'executing' && i < ACTION_RECHECKS; i++) {
        await new Promise((resolve) => setTimeout(resolve, ACTION_RECHECK_MS));
        outcome = await firstValueFrom(this.chatbot.confirmAction(actionId));
      }
      this.applyOutcome(entryId, kind, outcome);
    } catch (error) {
      this.patchAction(entryId, actionFailurePatch(error, 'confirm'));
    }
  }

  protected async discardAction(entryId: number): Promise<void> {
    const card = this.actionOf(entryId);
    if (card?.status !== 'pending') return;
    const { actionId, kind } = card.proposal;
    this.patchAction(entryId, { status: 'discarding', message: null, messageKey: null });
    try {
      this.applyOutcome(entryId, kind, await firstValueFrom(this.chatbot.discardAction(actionId)));
    } catch (error) {
      this.patchAction(entryId, actionFailurePatch(error, 'discard'));
    }
  }

  protected isOwnLink(link: ChatLink): boolean {
    return isOwnUrl(link.url, globalThis.location.origin);
  }

  protected isWhatsappLink(link: ChatLink): boolean {
    return isWhatsappUrl(link.url);
  }

  /** El calendario solo en lo que lleva a una fecha; lo demás abre una pantalla. */
  protected linkIcon(link: ChatLink): string {
    return CALENDAR_PATH.test(new URL(link.url).pathname) ? 'event_available' : 'arrow_forward';
  }

  /** Navega dentro de la SPA en vez de recargar la página. */
  protected openLink(event: Event, url: string): void {
    event.preventDefault();
    const target = new URL(url);
    this.close();
    void this.router.navigateByUrl(`${target.pathname}${target.search}${target.hash}`);
  }

  /** "Ya pagué" o "Verificar pago": le pregunta al banco (vía la API) si el QR se pagó. */
  protected async checkQr(entryId: number): Promise<void> {
    const card = this.qrOf(entryId);
    if (!card || card.state === 'busy') return;
    this.setQrState(entryId, 'busy');
    const { chargeId } = card.payment;
    try {
      const result = await firstValueFrom(
        isDoctorQr(card.payment)
          ? this.finances.verifyQrCharge(chargeId)
          : this.quotes.verifyMyQrCharge(chargeId),
      );
      if (result.status === 'paid') {
        this.markQrPaid(entryId, card);
      } else {
        this.setQrState(entryId, result.status === 'cancelled' ? 'cancelled' : 'waiting');
      }
    } catch {
      this.setQrState(entryId, 'error');
    }
  }

  /** "Anular": si el banco dice que ya se pagó, se registra el pago (CLI-220). */
  protected async cancelQr(entryId: number): Promise<void> {
    const card = this.qrOf(entryId);
    if (!card || card.state === 'busy') return;
    this.setQrState(entryId, 'busy');
    const { chargeId } = card.payment;
    try {
      const result = await firstValueFrom(
        isDoctorQr(card.payment)
          ? this.finances.cancelQrCharge(chargeId)
          : this.quotes.cancelMyQrCharge(chargeId),
      );
      if (result.status === 'paid') {
        this.markQrPaid(entryId, card);
      } else {
        this.setQrState(entryId, 'cancelled');
      }
    } catch {
      this.setQrState(entryId, 'error');
    }
  }

  protected qrImage(card: QrCard): string {
    return `data:image/png;base64,${card.payment.imageBase64}`;
  }

  /** Los textos de la tarjeta: los del doctor o los del paciente. */
  protected qrTexts(card: QrCard): QrTexts {
    return isDoctorQr(card.payment) ? DOCTOR_QR_TEXTS : PATIENT_QR_TEXTS;
  }

  /** Un monto como en el resto del sistema: «1.250,00». */
  protected amount(value: number): string {
    return formatAmount(value);
  }

  /** El monto y, en el QR del doctor, a quién se le cobra. */
  protected qrParams(card: QrCard): Record<string, unknown> {
    return { amount: formatAmount(card.payment.amountBob), payer: card.payment.payer ?? '' };
  }

  private markQrPaid(entryId: number, card: QrCard): void {
    this.setQrState(entryId, 'paid');
    this.pushNotice(this.qrTexts(card).paidMessage, this.qrParams(card));
    if (isDoctorQr(card.payment)) {
      // El saldo del paciente cambió: Finanzas y su ficha vuelven a cargar.
      this.actionEvents.notifySettled(QR_CHARGE_PAID);
    }
  }

  private qrOf(entryId: number): QrCard | null {
    return this.messages().find((entry) => entry.id === entryId)?.qr ?? null;
  }

  private actionOf(entryId: number): ChatActionCardState | null {
    return this.messages().find((entry) => entry.id === entryId)?.action ?? null;
  }

  private patchAction(entryId: number, patch: ActionPatch, links?: ChatLink[]): void {
    this.messages.update((list) =>
      list.map((entry) =>
        entry.id === entryId && entry.action
          ? { ...entry, action: { ...entry.action, ...patch }, links: links ?? entry.links }
          : entry,
      ),
    );
  }

  private applyOutcome(entryId: number, kind: string, outcome: ChatActionOutcome): void {
    const settled = { message: outcome.message, messageKey: null };
    switch (outcome.status) {
      case 'done':
      case 'failed':
        this.patchAction(entryId, { status: outcome.status, ...settled }, outcome.links);
        // Lo que la acción dejó para usar ahora: el QR del cobro.
        this.pushAttachments(outcome.attachments ?? []);
        // La pantalla de atrás (la agenda, Finanzas) vuelve a cargar: o cambió
        // recién, o no se pudo guardar porque lo que mostraba ya estaba viejo.
        this.actionEvents.notifySettled(kind);
        break;
      case 'expired':
      case 'discarded':
        this.patchAction(entryId, { status: outcome.status, ...settled });
        break;
      case 'executing':
        // Otra petición la sigue guardando y no se sabe cómo terminó.
        this.patchAction(entryId, {
          status: 'pending',
          message: null,
          messageKey: 'chatbot.action.errors.unknown',
        });
        break;
      default:
        this.patchAction(entryId, { status: 'pending', ...settled });
    }
  }

  /**
   * Entran como lo más nuevo del chat, igual que cualquier respuesta: así
   * quedan a la vista aunque la tarjeta confirmada estuviera más arriba.
   */
  private pushAttachments(attachments: ChatAttachment[]): void {
    const entries = attachments.flatMap((attachment) => this.attachmentEntries(attachment));
    if (entries.length > 0) {
      this.messages.update((list) => [...list, ...entries]);
    }
  }

  private async loadActionsState(): Promise<void> {
    try {
      const state = await firstValueFrom(this.chatbot.actionsState());
      this.actionsEnabled.set(state.enabled);
      this.adminAccess.set(state.adminAccess === true);
      this.restorePending(state.pending);
    } catch {
      // Sin esto el asistente sigue sirviendo para consultar: no hay nada que avisar.
    }
  }

  /** Lo que quedó sin confirmar vuelve a la conversación, con una línea que lo explica. */
  private restorePending(pending: ChatActionProposal[]): void {
    const known = new Set(this.messages().map((entry) => entry.action?.proposal.actionId));
    const entries = pending
      .filter((proposal) => !known.has(proposal.actionId))
      .map((proposal) => this.actionEntry(proposal));
    if (entries.length === 0) return;
    const notice = this.entry('assistant', { errorKey: 'chatbot.action.restored' });
    this.messages.update((list) => [...list, notice, ...entries]);
  }

  private expireDue(): void {
    const now = Date.now();
    this.messages.update((list) =>
      list.map((entry) =>
        entry.action?.status === 'pending' && expiresAtMs(entry.action) <= now
          ? {
              ...entry,
              action: {
                ...entry.action,
                status: 'expired' as const,
                message: null,
                messageKey: 'chatbot.action.expired',
              },
            }
          : entry,
      ),
    );
  }

  private setQrState(entryId: number, state: QrState): void {
    this.messages.update((list) =>
      list.map((entry) =>
        entry.id === entryId && entry.qr ? { ...entry, qr: { ...entry.qr, state } } : entry,
      ),
    );
  }

  private mode(): ChatMode {
    return this.guest() ? 'guest' : 'account';
  }

  private locale(): ChatLocale | undefined {
    const lang = this.translate.getCurrentLang();
    return LOCALES.has(lang) ? (lang as ChatLocale) : undefined;
  }

  private push(
    role: 'user' | 'assistant',
    text: string,
    links: ChatLink[] = [],
    attachments: ChatAttachment[] = [],
  ): void {
    const entries: ChatEntry[] = [
      this.entry(role, { segments: toSegments(text, globalThis.location.origin), links }),
      // Cada QR y cada propuesta va en su propia burbuja, debajo de la respuesta.
      ...attachments.flatMap((attachment) => this.attachmentEntries(attachment)),
    ];
    this.messages.update((list) => [...list, ...entries]);
  }

  private attachmentEntries(attachment: ChatAttachment): ChatEntry[] {
    switch (attachment.type) {
      case 'qr_payment':
        return [this.entry('assistant', { qr: { payment: attachment, state: 'pending' } })];
      case 'action':
        return [this.actionEntry(attachment)];
      default:
        // Un adjunto que esta versión del chat no conoce: se queda con el texto.
        return [];
    }
  }

  private actionEntry(proposal: ChatActionProposal): ChatEntry {
    return this.entry('assistant', {
      action: { proposal, status: 'pending', message: null, messageKey: null },
    });
  }

  /** Mensaje fijo del asistente (traducido), sin pasar por el backend. */
  private pushNotice(key: string, params: Record<string, unknown>): void {
    const entry = this.entry('assistant', { errorKey: key, errorParams: params });
    this.messages.update((list) => [...list, entry]);
  }

  private pushError(errorKey: string): void {
    const entry = this.entry('error', { errorKey });
    this.messages.update((list) => [...list, entry]);
  }

  private entry(
    role: ChatEntry['role'],
    content: Partial<Omit<ChatEntry, 'id' | 'role'>> = {},
  ): ChatEntry {
    return {
      id: this.nextId++,
      role,
      segments: [],
      errorKey: null,
      links: [],
      qr: null,
      action: null,
      ...content,
    };
  }

  private focusAfterRender(target: () => HTMLElement | undefined): void {
    afterNextRender(() => target()?.focus(), { injector: this.injector });
  }
}
