import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { CLINIC_TIME_ZONE } from '../../../../shared/utils/clinic-date.util';
import type { ChatActionProposal } from '../../models/chat.model';

/**
 * En qué está la tarjeta. `confirming` y `discarding` son la espera de la
 * respuesta del servidor; los cuatro últimos ya no cambian.
 */
export type ChatActionCardStatus =
  'pending' | 'confirming' | 'discarding' | 'done' | 'failed' | 'expired' | 'discarded';

export interface ChatActionCardState {
  proposal: ChatActionProposal;
  status: ChatActionCardStatus;
  /** Texto que mandó el servidor, ya en el idioma del doctor: el resultado o el motivo. */
  message: string | null;
  /** Texto propio (clave de i18n), cuando el servidor no llegó a responder. */
  messageKey: string | null;
}

/** Mientras se puede confirmar o descartar (o se espera la respuesta). */
const OPEN_STATUSES: ReadonlySet<ChatActionCardStatus> = new Set([
  'pending',
  'confirming',
  'discarding',
]);

/** Hecha o descartada: ya no hacen falta los datos, alcanza con una línea. */
const ONE_LINE_STATUSES: ReadonlySet<ChatActionCardStatus> = new Set(['done', 'discarded']);

const RESULT_ICONS: Partial<Record<ChatActionCardStatus, string>> = {
  done: 'check_circle',
  failed: 'error',
};

// Siempre la hora de la clínica y en 24 h, como el resto de la tarjeta.
const TIME_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/**
 * Tarjeta de algo que el asistente propone hacer (agendar, cancelar...). Nada
 * queda guardado hasta que el doctor toca el botón: la tarjeta muestra los
 * datos exactos que se guardarían y en qué terminó.
 *
 * Solo dibuja: el estado es del chat, que sigue vivo mientras este componente
 * se destruye cada vez que se cierra el panel.
 */
@Component({
  selector: 'app-chat-action-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  templateUrl: './chat-action-card.html',
  styleUrl: './chat-action-card.scss',
})
export class ChatActionCardComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly result = viewChild<ElementRef<HTMLElement>>('result');
  /** El doctor tocó un botón de esta tarjeta y todavía no vio en qué terminó. */
  private awaitingOutcome = false;
  /** Lo tocó con el foco en la tarjeta (teclado o lector de pantalla). */
  private focusWasInside = false;

  readonly card = input.required<ChatActionCardState>();
  readonly confirm = output<void>();
  readonly discard = output<void>();

  protected readonly isOpen = computed(() => OPEN_STATUSES.has(this.card().status));
  protected readonly busy = computed(() => {
    const status = this.card().status;
    return status === 'confirming' || status === 'discarding';
  });
  protected readonly showDetails = computed(() => !ONE_LINE_STATUSES.has(this.card().status));
  protected readonly resultIcon = computed(() => RESULT_ICONS[this.card().status] ?? null);
  /** «Cita nueva · Descartada.»: sin los datos, hace falta decir cuál era. */
  protected readonly resultPrefix = computed(() =>
    this.card().status === 'discarded' ? `${this.card().proposal.title} · ` : '',
  );
  protected readonly expiresAtLabel = computed(() => {
    const at = new Date(this.card().proposal.expiresAt);
    return Number.isNaN(at.getTime()) ? null : TIME_FORMATTER.format(at);
  });

  constructor() {
    // Cuando llega la respuesta a lo que el doctor tocó, la tarjeta cambia de
    // alto y pierde los botones: queda a la vista y, si el foco estaba en uno
    // (teclado o lector de pantalla), pasa al resultado en vez de perderse al
    // inicio de la página. Un cambio que él no pidió (venció sola) no mueve
    // nada.
    afterRenderEffect(() => {
      // Se lee el estado entero: también cuenta volver a «pendiente» con un aviso.
      const { status } = this.card();
      const result = this.result()?.nativeElement;
      if (!this.awaitingOutcome || status === 'confirming' || status === 'discarding') {
        return;
      }
      this.awaitingOutcome = false;
      const host = this.host.nativeElement;
      if (typeof host.scrollIntoView === 'function') {
        host.scrollIntoView({ block: 'nearest' });
      }
      if (result && this.focusWasInside) {
        result.focus();
      }
      this.focusWasInside = false;
    });
  }

  protected onConfirm(): void {
    if (this.card().status !== 'pending') {
      return;
    }
    this.expectOutcome();
    this.confirm.emit();
  }

  protected onDiscard(): void {
    if (this.card().status !== 'pending') {
      return;
    }
    this.expectOutcome();
    this.discard.emit();
  }

  private expectOutcome(): void {
    this.awaitingOutcome = true;
    this.focusWasInside = this.host.nativeElement.contains(document.activeElement);
  }
}
