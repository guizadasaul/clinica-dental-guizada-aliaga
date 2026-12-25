import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ToastService } from '../../../../shared/services/toast.service';
import type { WhatsappAssistantStatus } from '../../../settings/models/whatsapp-assistant.model';
import { AdminDoctorsService } from '../../services/admin-doctors.service';

const DISABLE_FAILED = 'No pudimos desactivar el asistente por WhatsApp. Inténtalo de nuevo.';
const ENABLE_FAILED = 'No pudimos activar el asistente por WhatsApp. Inténtalo de nuevo.';

/**
 * «Asistente por WhatsApp» en la ficha de un doctor, para el administrador:
 * dice cómo está, qué pasa al cambiarlo y lo cambia con un botón que nombra
 * la acción. Es solo WhatsApp: en su panel el doctor lo sigue usando.
 */
@Component({
  selector: 'app-admin-doctor-whatsapp',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admin-doctor-whatsapp.html',
  styleUrl: './admin-doctor-whatsapp.scss',
})
export class AdminDoctorWhatsappComponent {
  private readonly adminDoctorsService = inject(AdminDoctorsService);
  private readonly toasts = inject(ToastService);

  readonly doctorId = input.required<string>();

  protected readonly status = signal<WhatsappAssistantStatus | null>(null);
  protected readonly loadFailed = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** El estado en una frase: primero la palabra, después el detalle. */
  protected readonly detail = computed(() => {
    const status = this.status();
    if (!status) {
      return '';
    }
    if (!status.enabled) {
      return 'El asistente no le responde por WhatsApp. En su panel lo sigue usando.';
    }
    return status.link
      ? `Vinculó el número ${status.link.number}.`
      : 'Todavía no vinculó su WhatsApp.';
  });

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
    const enabled = !current.enabled;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.status.set(
        await firstValueFrom(
          this.adminDoctorsService.setWhatsappAssistant(this.doctorId(), enabled),
        ),
      );
      this.toasts.show(
        enabled ? 'Asistente por WhatsApp activado.' : 'Asistente por WhatsApp desactivado.',
      );
    } catch {
      this.error.set(enabled ? ENABLE_FAILED : DISABLE_FAILED);
    } finally {
      this.busy.set(false);
    }
  }

  private load(id: string): void {
    this.status.set(null);
    this.loadFailed.set(false);
    this.error.set(null);
    this.adminDoctorsService.getWhatsappAssistant(id).subscribe({
      next: (status) => {
        if (id === this.doctorId()) {
          this.status.set(status);
        }
      },
      error: () => this.loadFailed.set(id === this.doctorId()),
    });
  }
}
