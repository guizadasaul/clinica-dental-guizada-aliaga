import { Component, ChangeDetectionStrategy, computed, inject, signal, OnInit } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BookingProgressComponent, type BookingStepKey } from '../booking-progress/booking-progress';
import { BookingService } from '../../services/booking.service';
import { DoctorPickerComponent } from '../doctor-picker/doctor-picker';
import { WeekSlotPickerComponent } from '../week-slot-picker/week-slot-picker';
import { StepGuestContactComponent } from '../step-guest-contact/step-guest-contact';
import { StepPaymentQrComponent } from '../step-payment-qr/step-payment-qr';
import { BookingConfirmedComponent } from '../booking-confirmed/booking-confirmed';
import { HoldCountdownComponent } from '../hold-countdown/hold-countdown';
import type { GuestContactRequest } from '../../models/booking.request';
import type { Doctor } from '../../models/booking.model';
import { AuthService } from '../../../../auth/application/auth.service';
import { CLINIC_TIME_ZONE } from '../../../../shared/utils/clinic-date.util';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';
import { reachableDoctorName, requestAppointmentHref } from '../../../appointments/utils/patient-whatsapp';

const SLOT_DAY = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIME_ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const SLOT_TIME = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** "martes, 5 de enero a las 10:00". */
function slotLabel(slot: string): string {
  const date = new Date(slot);
  return `${SLOT_DAY.format(date)} a las ${SLOT_TIME.format(date)}`;
}

type BookingStep = BookingStepKey;

/** La API limita los intentos de reserva por IP y hora (429): se avisa con un mensaje propio, no con el genérico (CLI-169). */
const RATE_LIMIT_MESSAGE =
  'Superaste el límite de intentos de reserva. Espera un momento (hasta una hora) y vuelve a intentarlo.';

function isRateLimited(err: unknown): boolean {
  return err instanceof HttpErrorResponse && err.status === 429;
}

/** Subtítulo propio de cada paso (CLI-166): el de antes era fijo para todos. */
const STEP_SUBTITLES: Record<BookingStep, string> = {
  doctor: 'Elige con qué doctor quieres tu consulta.',
  slot: 'Elige el día y la hora que mejor te quede.',
  contact: 'Déjanos tus datos para reservar tu lugar. Tu horario queda guardado unos minutos.',
  payment: 'Escanea el código QR con la app de tu banco para pagar y confirmar tu cita.',
  confirmed: '¡Listo! Tu cita quedó confirmada.',
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

@Component({
  selector: 'app-booking-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    BookingProgressComponent,
    DoctorPickerComponent,
    WeekSlotPickerComponent,
    StepGuestContactComponent,
    StepPaymentQrComponent,
    BookingConfirmedComponent,
    HoldCountdownComponent,
    WhatsappIconComponent,
  ],
  templateUrl: './booking-page.html',
  styleUrl: './booking-page.scss',
})
export class BookingPageComponent implements OnInit {
  private readonly bookingService = inject(BookingService);
  private readonly user = inject(AuthService).currentUser;

  /** Con sesión, "Volver" lleva a su panel y no a la página de la clínica. */
  protected readonly loggedIn = computed(() => this.user() !== null);
  /**
   * Un paciente con cuenta no puede reservar como invitado (su teléfono ya es
   * de una cuenta y la API lo rechaza): elige el horario aquí y se lo pide por
   * WhatsApp al doctor que eligió, con la hora ya escrita.
   */
  private readonly isPatient = computed(() => this.user()?.role === 'patient');
  protected readonly patientSlot = signal<string | null>(null);
  protected readonly patientSlotLabel = computed(() => {
    const slot = this.patientSlot();
    return slot ? slotLabel(slot) : '';
  });
  protected readonly patientRequestHref = computed(() => {
    const slot = this.patientSlot();
    if (!slot) {
      return '';
    }
    return requestAppointmentHref(
      this.user()?.displayName,
      this.patientRequestDoctor(),
      `el ${this.patientSlotLabel()}`,
    );
  });
  /** El doctor que eligió, con el número al que le llega el pedido. */
  private readonly patientRequestDoctor = computed(() => {
    const doctor = this.selectedDoctor();
    return doctor ? { name: doctor.displayName, whatsapp: doctor.phone } : null;
  });
  /** Quién le confirma el horario: ese doctor o, si no tiene número, la clínica. */
  protected readonly patientRequestTo = computed(
    () => reachableDoctorName(this.patientRequestDoctor()) ?? 'la clínica',
  );

  protected clearPatientSlot(): void {
    this.patientSlot.set(null);
  }
  private readonly route = inject(ActivatedRoute);

  protected readonly step = signal<BookingStep>('doctor');
  protected readonly doctors = signal<Doctor[]>([]);
  protected readonly doctorsLoading = signal(false);
  protected readonly selectedDoctorId = signal<string | null>(null);
  protected readonly slotsByDate = signal<Record<string, string[]>>({});
  protected readonly subtitle = computed(() => STEP_SUBTITLES[this.step()]);
  protected readonly selectedDoctor = computed(
    () => this.doctors().find((d) => d.id === this.selectedDoctorId()) ?? null,
  );
  protected readonly selectedDoctorName = computed(
    () => this.doctors().find((d) => d.id === this.selectedDoctorId())?.displayName ?? null,
  );
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  /**
   * Por qué volvió a los horarios (el horario se ocupó o venció el tiempo).
   * Va aparte de `error`: el selector cambia la lista de horarios por el error,
   * y recargar los horarios lo borraría antes de que se alcance a leer.
   */
  protected readonly notice = signal<string | null>(null);

  protected readonly appointmentId = signal<string | null>(null);
  protected readonly holdExpiresAt = signal<string | null>(null);
  protected readonly qrImageBase64 = signal<string | null>(null);
  protected readonly amount = signal<number | null>(null);

  ngOnInit(): void {
    // Si venimos de la landing con doctor y horario ya elegidos
    // (?doctorId=&slot=iso), reservamos directo y saltamos al paso de
    // contacto — sin pasar por el picker de doctor ni el de horarios. Si
    // el hold falla (409/410) onSlotSelected ya nos deja en el paso 'slot'
    // con la disponibilidad de ESE doctor recién cargada.
    const preselectedSlot = this.route.snapshot.queryParamMap.get('slot');
    const preselectedDoctorId = this.route.snapshot.queryParamMap.get('doctorId');
    if (preselectedSlot && preselectedDoctorId) {
      this.selectedDoctorId.set(preselectedDoctorId);
      this.step.set('slot');
      void this.loadAvailability(preselectedDoctorId);
      void this.onSlotSelected(preselectedSlot);
      // El nombre y el teléfono del doctor elegido (botón "Contactanos") viven
      // en la lista: se pide aparte, sin mostrar errores, porque en este
      // flujo el picker de doctores no se usa.
      void this.loadDoctorsQuietly();
    } else {
      void this.loadDoctors();
    }
  }

  private async loadDoctorsQuietly(): Promise<void> {
    try {
      this.doctors.set(await firstValueFrom(this.bookingService.getDoctors()));
    } catch {
      // Sin la lista, "Contactanos" usa el número de la clínica.
    }
  }

  private async loadDoctors(): Promise<void> {
    this.doctorsLoading.set(true);
    this.error.set(null);
    try {
      const result = await firstValueFrom(this.bookingService.getDoctors());
      this.doctors.set(result);
    } catch {
      this.error.set('No pudimos cargar los doctores disponibles. Intenta de nuevo.');
    } finally {
      this.doctorsLoading.set(false);
    }
  }

  protected onDoctorSelected(doctorId: string): void {
    this.notice.set(null);
    this.selectedDoctorId.set(doctorId);
    this.step.set('slot');
    void this.loadAvailability(doctorId);
  }

  /** Volver al selector de doctores desde un doctor sin turnos (CLI-142). */
  protected onChangeDoctor(): void {
    this.notice.set(null);
    this.patientSlot.set(null);
    this.selectedDoctorId.set(null);
    this.slotsByDate.set({});
    this.step.set('doctor');
    // Si llegamos desde la landing con el doctor ya elegido, la lista nunca se cargó.
    if (this.doctors().length === 0) {
      void this.loadDoctors();
    }
  }

  private async loadAvailability(doctorId: string): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const result = await firstValueFrom(this.bookingService.getAvailabilityRange(todayIso(), doctorId));
      this.slotsByDate.set(result.slotsByDate);
    } catch {
      this.slotsByDate.set({});
      this.error.set('No pudimos cargar los horarios disponibles. Intenta de nuevo.');
    } finally {
      this.loading.set(false);
    }
  }

  protected async onSlotSelected(slot: string): Promise<void> {
    const doctorId = this.selectedDoctorId();
    if (!doctorId) {
      return;
    }
    this.notice.set(null);
    if (this.isPatient()) {
      this.patientSlot.set(slot);
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      const hold = await firstValueFrom(this.bookingService.holdSlot(slot, doctorId));
      this.appointmentId.set(hold.appointmentId);
      this.holdExpiresAt.set(hold.holdExpiresAt);
      this.step.set('contact');
    } catch (err) {
      if (isRateLimited(err)) {
        this.error.set(RATE_LIMIT_MESSAGE);
      } else if (err instanceof HttpErrorResponse && err.status === 409) {
        this.step.set('slot');
        await this.loadAvailability(doctorId);
        this.notice.set('Ese horario ya no está disponible. Elige otro.');
      } else {
        this.error.set('No pudimos reservar ese horario. Intenta de nuevo.');
      }
    } finally {
      this.loading.set(false);
    }
  }

  protected async onContactSubmit(data: GuestContactRequest): Promise<void> {
    const id = this.appointmentId();
    if (!id) {
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      const contactResult = await firstValueFrom(this.bookingService.saveGuestContact(id, data));
      this.holdExpiresAt.set(contactResult.holdExpiresAt);

      const checkout = await firstValueFrom(this.bookingService.checkout(id));
      this.qrImageBase64.set(checkout.qrImageBase64);
      this.amount.set(checkout.amount);
      this.holdExpiresAt.set(checkout.holdExpiresAt);
      this.step.set('payment');
    } catch (err) {
      if (isRateLimited(err)) {
        this.error.set(RATE_LIMIT_MESSAGE);
      } else if (err instanceof HttpErrorResponse && err.status === 410) {
        this.resetToSlotSelection('El horario que elegiste ya venció. Elige uno nuevo.');
      } else if (err instanceof HttpErrorResponse && err.status === 409) {
        // 409 = el email/teléfono ya pertenece a una cuenta existente, o a
        // otra cita activa — el backend manda el motivo puntual en el
        // mensaje, mostrarlo tal cual en vez de un genérico.
        this.error.set(
          (err.error?.message as string | undefined) ??
            'Ese email o teléfono ya está en uso. Revisa tus datos.',
        );
      } else {
        this.error.set('No pudimos guardar tus datos. Intenta de nuevo.');
      }
    } finally {
      this.loading.set(false);
    }
  }

  protected onPaymentConfirmed(): void {
    this.step.set('confirmed');
  }

  /**
   * Se acabó el tiempo. Si estaba en el QR, pregunta una última vez: el pago
   * pudo llegar justo al límite, y entonces la cita ya quedó confirmada.
   */
  protected async onHoldExpired(): Promise<void> {
    const id = this.appointmentId();
    if (id && this.step() === 'payment') {
      try {
        const status = await firstValueFrom(this.bookingService.getStatus(id));
        if (status.paid) {
          this.onPaymentConfirmed();
          return;
        }
      } catch {
        // Sin respuesta, se trata como vencido: el pago, si llegó, igual se registra.
      }
      this.resetToSlotSelection(
        'Se acabó el tiempo para pagar y liberamos el horario. Si alcanzaste a pagar, no pagues otra vez: tu pago queda registrado y la clínica te confirma la cita.',
      );
      return;
    }
    this.resetToSlotSelection('Se acabó el tiempo para completar la reserva. Elige un horario de nuevo.');
  }

  private resetToSlotSelection(notice: string): void {
    const doctorId = this.selectedDoctorId();
    this.appointmentId.set(null);
    this.holdExpiresAt.set(null);
    this.step.set('slot');
    this.notice.set(notice);
    if (doctorId) {
      void this.loadAvailability(doctorId);
    }
  }
}
