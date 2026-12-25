import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import type {
  WhatsappAssistantAudience,
  WhatsappAssistantStatus,
  WhatsappLink,
  WhatsappLinkCode,
} from '../../models/whatsapp-assistant.model';
import { WhatsappAssistantService } from '../../services/whatsapp-assistant.service';

/** Qué se ve en la sección, de a una cosa por vez. */
type View = 'loading' | 'failed' | 'disabled' | 'unlinked' | 'code' | 'expired' | 'linked';

/** Mientras hay un código a la vista se pregunta cada tanto si ya llegó el mensaje. */
export const LINK_CHECK_MS = 4000;

const TOO_MANY_REQUESTS = 429;
const FORBIDDEN = 403;

const CODE_FAILED = 'No pudimos generar el código. Inténtalo de nuevo.';
const CODE_LIMIT = 'Pediste muchos códigos seguidos. Espera unos minutos e inténtalo de nuevo.';
const UNLINK_FAILED = 'No pudimos desvincular el número. Inténtalo de nuevo.';
const LINKED_NOW = 'Listo: tu WhatsApp quedó vinculado.';

/** El doctor y el administrador consultan por ahí; ninguno cambia nada. */
const STAFF_LEAD = {
  doctor:
    'Pregúntale por tu agenda, tus pacientes y sus pagos desde WhatsApp. Por ahí solo consultas: los cambios se hacen en el panel.',
  admin:
    'Pregúntale por la agenda, los cobros y los reportes de la clínica desde WhatsApp. Por ahí solo consultas: los cambios se hacen en el panel.',
} as const;
/** El doctor con el permiso de administrador en el asistente: lo suyo y lo de la clínica. */
const DOCTOR_ADMIN_LEAD =
  'Pregúntale por tu agenda, tus pacientes y sus pagos, y también por los reportes y los cobros de la clínica, desde WhatsApp. Por ahí solo consultas: los cambios se hacen en el panel.';
const DOCTOR_ADMIN_UNLINKED_NOTE =
  'Vincúlalo una vez para consultar a cualquier paciente y los reportes y los cobros de la clínica.';
/**
 * Al paciente el asistente ya le responde con el número de su ficha. Vincular
 * le sirve si lo comparte con su familia o escribe desde otro y, donde está
 * encendida, para preguntar por su historia clínica.
 */
const PATIENT_LEAD = {
  unlinked:
    'Vincula tu número para que el asistente sepa que eres tú cuando le escribes por WhatsApp, aunque compartas el número con tu familia.',
  unlinkedClinical:
    'Vincula tu número para que el asistente te reconozca por WhatsApp y puedas preguntarle también por tu historia clínica.',
  linked: 'El asistente te reconoce por WhatsApp: pregúntale por tus citas y tus pagos.',
  linkedClinical:
    'El asistente te reconoce por WhatsApp: pregúntale por tus citas, tus pagos y tu historia clínica.',
} as const;
const UNLINKED_NOTE: Record<WhatsappAssistantAudience, string> = {
  doctor: 'Vincúlalo una vez para consultar a cualquier paciente.',
  // Sin vincular, por WhatsApp solo se le responde la agenda.
  admin: 'Vincúlalo una vez para consultar los cobros y los reportes.',
  patient: 'Son dos toques: pedir el código y enviar un mensaje que ya va escrito.',
};

const TIME = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit', hour12: false });
const DAY = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', year: 'numeric' });

function statusOf(error: unknown): number | null {
  return error instanceof HttpErrorResponse ? error.status : null;
}

/**
 * «Asistente por WhatsApp» en «Mi perfil» del doctor y del administrador, y
 * en «Mis datos» del paciente. Con el número vinculado el asistente responde
 * por WhatsApp sabiendo quién escribe: al doctor, sobre cualquier paciente;
 * al administrador, sobre los cobros y los reportes de la clínica; al
 * paciente, sobre lo suyo. Por ahí nadie cambia nada. Vincular son dos toques: pedir el
 * código y enviar el mensaje que ya va escrito; la sección pasa sola a
 * «Vinculado» cuando el mensaje llega. Si el administrador se lo desactivó,
 * lo dice y no ofrece nada.
 */
@Component({
  selector: 'app-whatsapp-assistant-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './whatsapp-assistant-section.html',
  styleUrl: './whatsapp-assistant-section.scss',
})
export class WhatsappAssistantSectionComponent implements OnInit {
  private readonly service = inject(WhatsappAssistantService);

  /** Para quién es la sección. Cambia los textos; el resto es igual. */
  readonly audience = input<WhatsappAssistantAudience>('doctor');

  private readonly status = signal<WhatsappAssistantStatus | null>(null);
  private readonly loadFailed = signal(false);
  private readonly expired = signal(false);
  private timer: ReturnType<typeof setInterval> | null = null;
  private checking = false;

  /** El código a la vista mientras se espera el mensaje. */
  protected readonly code = signal<WhatsappLinkCode | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Lo último que pasó, para quien no ve la pantalla. */
  protected readonly notice = signal('');

  protected readonly view = computed<View>(() => {
    const status = this.status();
    if (!status) {
      return this.loadFailed() ? 'failed' : 'loading';
    }
    if (!status.enabled) {
      return 'disabled';
    }
    if (status.link) {
      return 'linked';
    }
    if (this.code()) {
      return 'code';
    }
    return this.expired() ? 'expired' : 'unlinked';
  });

  protected readonly link = computed<WhatsappLink | null>(() => this.status()?.link ?? null);
  /** Un doctor al que el administrador le dio su permiso en el asistente. */
  private readonly doctorWithAdminAccess = computed(
    () => this.audience() === 'doctor' && this.status()?.adminAccess === true,
  );
  /** Para qué sirve, según quién lo lee y si ya lo vinculó. */
  protected readonly lead = computed(() => {
    const audience = this.audience();
    if (this.doctorWithAdminAccess()) {
      return DOCTOR_ADMIN_LEAD;
    }
    if (audience !== 'patient') {
      return STAFF_LEAD[audience];
    }
    const clinical = this.status()?.clinicalRecord === true;
    if (this.link()) {
      return clinical ? PATIENT_LEAD.linkedClinical : PATIENT_LEAD.linked;
    }
    return clinical ? PATIENT_LEAD.unlinkedClinical : PATIENT_LEAD.unlinked;
  });
  protected readonly unlinkedNote = computed(() =>
    this.doctorWithAdminAccess() ? DOCTOR_ADMIN_UNLINKED_NOTE : UNLINKED_NOTE[this.audience()],
  );
  protected readonly linkedSince = computed(() => {
    const link = this.link();
    return link ? DAY.format(new Date(link.verifiedAt)) : '';
  });
  protected readonly expiresAt = computed(() => {
    const code = this.code();
    return code ? TIME.format(new Date(code.expiresAt)) : '';
  });
  /** Abre WhatsApp en el chat del asistente, con el mensaje ya escrito. */
  protected readonly whatsappUrl = computed(() => {
    const code = this.code();
    if (!code) {
      return '';
    }
    const number = code.sendTo.replace(/\D/g, '');
    return `https://wa.me/${number}?text=${encodeURIComponent(code.command)}`;
  });

  constructor() {
    const onVisible = () => {
      // Vuelve de WhatsApp: se comprueba enseguida, sin esperar al reloj.
      if (document.visibilityState === 'visible') {
        void this.checkArrival();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisible);
      this.stopWatching();
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  protected retry(): void {
    void this.load();
  }

  protected async startLinking(): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.notice.set('');
    try {
      const code = await firstValueFrom(this.service.requestCode());
      this.expired.set(false);
      this.code.set(code);
      this.watch();
    } catch (err) {
      await this.onCodeError(err);
    } finally {
      this.busy.set(false);
    }
  }

  protected cancelLinking(): void {
    this.stopWatching();
    this.code.set(null);
    this.expired.set(false);
    this.error.set(null);
  }

  protected async unlink(): Promise<void> {
    const link = this.link();
    if (!link || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.service.unlink(link.id));
      this.status.update((status) => (status ? { ...status, link: null } : status));
      this.notice.set(`Desvinculaste el número ${link.number}.`);
    } catch {
      this.error.set(UNLINK_FAILED);
    } finally {
      this.busy.set(false);
    }
  }

  private async load(): Promise<void> {
    this.loadFailed.set(false);
    try {
      this.status.set(await firstValueFrom(this.service.getStatus()));
    } catch {
      this.loadFailed.set(true);
    }
  }

  /** Un 403 es que el administrador lo desactivó mientras tanto: la sección lo muestra. */
  private async onCodeError(err: unknown): Promise<void> {
    const status = statusOf(err);
    if (status === FORBIDDEN) {
      await this.load();
      return;
    }
    this.error.set(status === TOO_MANY_REQUESTS ? CODE_LIMIT : CODE_FAILED);
  }

  private watch(): void {
    this.stopWatching();
    this.timer = setInterval(() => void this.checkArrival(), LINK_CHECK_MS);
  }

  private stopWatching(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** ¿Ya llegó el mensaje? Si el código venció sin que llegara, deja de preguntar. */
  private async checkArrival(): Promise<void> {
    const code = this.code();
    if (!code || this.checking) {
      return;
    }
    this.checking = true;
    try {
      const status = await firstValueFrom(this.service.getStatus());
      if (this.code() !== code) {
        return;
      }
      if (status.link || !status.enabled) {
        this.stopWatching();
        this.code.set(null);
        this.status.set(status);
        this.notice.set(status.link ? LINKED_NOW : '');
        return;
      }
    } catch {
      // Sin conexión un momento: se vuelve a preguntar en la próxima vuelta.
    } finally {
      this.checking = false;
    }
    if (this.code() === code && Date.now() >= new Date(code.expiresAt).getTime()) {
      this.stopWatching();
      this.code.set(null);
      this.expired.set(true);
    }
  }
}
