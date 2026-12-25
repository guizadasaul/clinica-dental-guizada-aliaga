import { Component, ChangeDetectionStrategy, inject, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { AuthService } from '../../../../auth/application/auth.service';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import { QuotesService } from '../../../quotes/services/quotes.service';
import type { QuoteLine } from '../../../quotes/models/quote.model';
import { formatBs } from '../../../../shared/utils/money.util';
import { AppointmentTicketComponent } from '../../../../shared/ui/appointment-ticket/appointment-ticket';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';
import { PatientAppointmentActionsComponent } from '../../../appointments/components/patient-appointment-actions/patient-appointment-actions';
import {
  reachableDoctorName,
  requestAppointmentHref,
  usualDoctor,
} from '../../../appointments/utils/patient-whatsapp';
import { clinicWhatsappHref } from '../../../../shared/utils/contact-links.util';
import { firstNameOf, helloLine } from '../../utils/panel-text';
import { patientHeadline } from '../../utils/patient-headline';

/** Cuántos pendientes de cada tipo se listan en el inicio; el resto, en "Pagos". */
const PENDING_LIMIT = 5;

/** "Conducto · piezas 21, 22", o solo el tratamiento si no es de una pieza. */
function lineLabel(line: QuoteLine): string {
  const teeth = line.toothNumbers;
  if (teeth.length === 0) {
    return line.treatmentName;
  }
  const noun = teeth.length === 1 ? 'pieza' : 'piezas';
  return `${line.treatmentName} · ${noun} ${teeth.join(', ')}`;
}

@Component({
  selector: 'app-patient-dashboard',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AppointmentTicketComponent, WhatsappIconComponent, PatientAppointmentActionsComponent],
  templateUrl: './patient-dashboard.html',
  styleUrl: './patient-dashboard.scss',
})
export class PatientDashboardComponent {
  private readonly authService = inject(AuthService);
  private readonly appointmentsService = inject(AppointmentsService);
  private readonly quotesService = inject(QuotesService);

  protected readonly user = this.authService.currentUser;

  /** CLI-153: próximas citas confirmadas (null mientras carga; si falla, como si no hubiera). */
  protected readonly upcoming = toSignal(
    this.appointmentsService.getMyUpcoming().pipe(catchError(() => of([]))),
    { initialValue: null },
  );
  protected readonly nextAppointment = computed(() => this.upcoming()?.[0] ?? null);
  protected readonly laterAppointments = computed(() => this.upcoming()?.slice(1) ?? []);

  /** CLI-209: registro de visitas (null mientras carga; si falla, como si no hubiera). */
  private readonly visits = toSignal(
    this.appointmentsService.getMyPast().pipe(catchError(() => of([]))),
    { initialValue: null },
  );
  /** Visitas reales: las "No asistió" no cuentan. */
  private readonly attended = computed(
    () => this.visits()?.filter((v) => v.status !== 'no_show') ?? null,
  );
  protected readonly visitsCount = computed(() => this.attended()?.length ?? null);
  /** CLI-209: lo que debe sumando sus presupuestos compartidos. */
  protected readonly quotes = toSignal(
    this.quotesService.getMine().pipe(catchError(() => of([]))),
    { initialValue: null },
  );
  /**
   * CLI-262: lo que tiene pendiente, en detalle. Por realizar = tratamientos
   * del presupuesto que todavía no se hicieron; por pagar = los que deben algo.
   */
  protected readonly pending = computed(() => {
    const lines = (this.quotes() ?? []).flatMap((q) => q.lines ?? []);
    const toDo = lines.filter((l) => !l.performedAt).map((l) => ({ key: l.key, label: lineLabel(l) }));
    const toPay = lines
      .filter((l) => l.pending > 0)
      .map((l) => ({ key: l.key, label: lineLabel(l), amount: formatBs(l.pending) }));
    return {
      toDo: toDo.slice(0, PENDING_LIMIT),
      toDoMore: Math.max(0, toDo.length - PENDING_LIMIT),
      toPay: toPay.slice(0, PENDING_LIMIT),
      toPayMore: Math.max(0, toPay.length - PENDING_LIMIT),
    };
  });

  private readonly balance = computed(() => {
    const quotes = this.quotes();
    return quotes ? quotes.reduce((sum, q) => sum + q.balance, 0) : null;
  });

  protected readonly account = computed(() => {
    const balance = this.balance();
    return balance === null ? null : { balance: formatBs(balance) };
  });

  /** CLI-267: el saldo se marca solo si debe algo. */
  protected readonly owes = computed(() => (this.balance() ?? 0) > 0);

  /** Una consulta cualquiera a la clínica. */
  protected readonly whatsappUrl = computed(() => {
    const name = this.user()?.displayName;
    return clinicWhatsappHref(
      name
        ? `Hola, soy ${name}. Quisiera hacer una consulta sobre mi atención en la clínica.`
        : 'Hola, quisiera hacer una consulta sobre mi atención en la clínica.',
    );
  });

  /** A quién le pide la cita: el doctor con el que ya se atiende. */
  private readonly doctor = computed(() => usualDoctor(this.upcoming(), this.visits()));
  /** "Pedir cita": por WhatsApp a su doctor, que le da el horario. */
  protected readonly requestHref = computed(() => requestAppointmentHref(this.user()?.displayName, this.doctor()));
  /** Quién le responde, para decírselo cuando no tiene citas. */
  protected readonly requestTo = computed(() => reachableDoctorName(this.doctor()) ?? 'La clínica');

  protected readonly hello = computed(() => helloLine(firstNameOf(this.user()?.displayName, 'Paciente')));

  /** Lo primero que viene a mirar: cuándo es su próxima cita. null mientras carga. */
  protected readonly headline = computed(() =>
    this.upcoming() === null ? null : patientHeadline(this.nextAppointment()?.appointmentDatetime ?? null),
  );
}
