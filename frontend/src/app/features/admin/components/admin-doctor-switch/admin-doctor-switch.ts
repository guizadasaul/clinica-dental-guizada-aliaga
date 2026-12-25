import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { Observable } from 'rxjs';
import { ToastService } from '../../../../shared/services/toast.service';

/** Lo mínimo que tiene el estado de un interruptor: si está encendido. */
export interface DoctorSwitchStatus {
  enabled: boolean;
}

/**
 * Lo que cambia entre un interruptor y otro de la ficha del doctor: de dónde
 * sale el estado, cómo se guarda y cada texto.
 */
export interface DoctorSwitchConfig<T extends DoctorSwitchStatus> {
  /** El id del título, para `aria-labelledby`. */
  headingId: string;
  title: string;
  /** Lo que se dice si el estado no carga. */
  loadFailed: string;
  load(doctorId: string): Observable<T>;
  save(doctorId: string, enabled: boolean): Observable<T>;
  /** El estado en una palabra: «Activado.» */
  word(status: T): string;
  /** El detalle que sigue a esa palabra; vacío si no hay nada que agregar. */
  detail(status: T): string;
  /** Qué pasa al tocar el botón. */
  consequence(status: T): string;
  /** El botón nombra la acción y, mientras guarda, lo dice. */
  action(status: T, busy: boolean): string;
  /** El aviso cuando quedó guardado. */
  done(enabled: boolean): string;
  /** Lo que se dice si no se pudo guardar. */
  failed(enabled: boolean): string;
}

/**
 * Un interruptor de la ficha de un doctor, para el administrador: dice cómo
 * está, qué pasa al cambiarlo y lo cambia con un botón que nombra la acción.
 * Lo usan «Asistente por WhatsApp» y «Permiso de administrador en el
 * asistente»: cada uno pasa su `config`.
 */
@Component({
  selector: 'app-admin-doctor-switch',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admin-doctor-switch.html',
  styleUrl: './admin-doctor-switch.scss',
})
export class AdminDoctorSwitchComponent<T extends DoctorSwitchStatus> {
  private readonly toasts = inject(ToastService);

  readonly doctorId = input.required<string>();
  readonly config = input.required<DoctorSwitchConfig<T>>();

  protected readonly status = signal<T | null>(null);
  protected readonly loadFailed = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const id = this.doctorId();
      untracked(() => this.load(id));
    });
  }

  protected retry(): void {
    this.load(this.doctorId());
  }

  protected async toggle(): Promise<void> {
    const current = this.status();
    if (!current || this.busy()) {
      return;
    }
    const config = this.config();
    const enabled = !current.enabled;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.status.set(await firstValueFrom(config.save(this.doctorId(), enabled)));
      this.toasts.show(config.done(enabled));
    } catch {
      this.error.set(config.failed(enabled));
    } finally {
      this.busy.set(false);
    }
  }

  private load(id: string): void {
    this.status.set(null);
    this.loadFailed.set(false);
    this.error.set(null);
    this.config()
      .load(id)
      .subscribe({
        next: (status) => {
          if (id === this.doctorId()) {
            this.status.set(status);
          }
        },
        error: () => this.loadFailed.set(id === this.doctorId()),
      });
  }
}
