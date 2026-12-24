import {
  Component,
  ChangeDetectionStrategy,
  inject,
  input,
  output,
  signal,
  computed,
  effect,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  changesTreatments,
  onAssistantAction,
} from '../../../chatbot/services/chat-action-events.service';
import { TreatmentsService } from '../../services/treatments.service';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import type {
  PatientAppointment,
  PatientAppointmentsOverview,
} from '../../../appointments/models/appointment.model';
import { CLINIC_TIME_ZONE } from '../../../../shared/utils/clinic-date.util';
import type { Treatment, ToothProcedure, ToothSurfaceCode } from '../../models/treatment.model';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';

const SURFACE_ABBREVIATIONS: Record<ToothSurfaceCode, string> = {
  vestibular: 'Vest.',
  palatal: 'Pal.',
  lingual: 'Ling.',
  mesial: 'Mes.',
  distal: 'Dis.',
  occlusal: 'Ocl.',
  incisal: 'Inc.',
};

const APPOINTMENT_WHEN = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

interface GroupedProcedure {
  readonly key: string;
  readonly procedureDate: string;
  readonly toothNumbers: number[];
  readonly treatmentId: string;
  readonly treatmentName: string;
  readonly totalPrice: number;
  readonly surfaces: string;
  readonly notes: string | null;
}

@Component({
  selector: 'app-treatment-history',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent, DecimalPipe],
  templateUrl: './treatment-history.html',
  styleUrl: './treatment-history.scss',
})
export class TreatmentHistoryComponent {
  private readonly treatmentsService = inject(TreatmentsService);
  private readonly appointmentsService = inject(AppointmentsService);

  readonly patientId = input.required<string>();
  /**
   * true en el panel del paciente: GET /patients/:id/tooth-procedures es solo
   * para odontólogos, así que el paciente pide su propio historial por sesión
   * (CLI-102).
   */
  readonly mine = input(false);
  /** Dentro de la ficha del paciente: sin encabezado propio ni "volver". */
  readonly embedded = input(false);
  readonly backLabel = input('Volver a la lista');
  readonly closed = output<void>();

  protected readonly treatments = toSignal(
    this.treatmentsService.getAll(),
    { initialValue: [] as Treatment[] },
  );

  protected readonly procedures = signal<ToothProcedure[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadError = signal(false);
  /** CLI-260: citas del paciente, solo en la vista del doctor. */
  protected readonly appointments = signal<PatientAppointmentsOverview | null>(null);

  protected readonly total = computed(() =>
    this.procedures().reduce((sum, p) => sum + p.priceCharged, 0),
  );

  /**
   * Colapsa las filas de una misma aplicación multi_tooth (comparten
   * applicationGroupId) en una sola fila — el precio ya está completo en
   * la fila del diente más bajo del grupo y en 0 en las demás (ver CLI-15),
   * así que sumar priceCharged del grupo sigue dando el precio real.
   */
  protected readonly groupedProcedures = computed<GroupedProcedure[]>(() => {
    const groups = new Map<string, ToothProcedure[]>();
    const order: string[] = [];
    for (const p of this.procedures()) {
      const key = p.applicationGroupId ?? p.id;
      if (!groups.has(key)) {
        groups.set(key, []);
        order.push(key);
      }
      groups.get(key)!.push(p);
    }
    return order.map((key) => {
      const rows = groups.get(key)!;
      const first = rows[0];
      return {
        key,
        procedureDate: first.procedureDate,
        toothNumbers: rows
          .map((r) => r.toothNumber)
          .filter((n): n is number => n !== null),
        treatmentId: first.treatmentId,
        // El API ya trae el nombre: no depende de que el tratamiento siga en
        // el catálogo activo (antes se buscaba ahí y salía "—").
        treatmentName: first.treatmentName || this.getTreatmentName(first.treatmentId),
        totalPrice: rows.reduce((sum, r) => sum + r.priceCharged, 0),
        surfaces: rows.length === 1 ? this.getSurfaces(rows[0]) : '—',
        notes: first.notes,
      };
    });
  });

  constructor() {
    effect(() => {
      const id = this.patientId();
      if (!id) { return; }
      this.loading.set(true);
      this.loadError.set(false);
      const procedures$ = this.mine()
        ? this.treatmentsService.getMyToothProcedures()
        : this.treatmentsService.getToothProcedures(id);
      procedures$.subscribe({
        next: (procs) => {
          this.procedures.set(procs);
          this.loading.set(false);
        },
        error: () => {
          this.loadError.set(true);
          this.loading.set(false);
        },
      });
      this.appointments.set(null);
      if (!this.mine()) {
        // Si falla, el historial de tratamientos se sigue viendo sin las citas.
        this.appointmentsService.getPatientAppointments(id).subscribe({
          next: (overview) => this.appointments.set(overview),
          error: () => this.appointments.set(null),
        });
      }
    }, { allowSignalWrites: true });
    onAssistantAction(changesTreatments, () => this.refreshProcedures());
  }

  /**
   * El asistente registró un tratamiento desde el chat: el historial lo
   * muestra sin volver a pasar por «cargando». Si falla, queda lo que se veía.
   */
  private refreshProcedures(): void {
    const id = this.patientId();
    if (!id || this.mine()) { return; }
    this.treatmentsService.getToothProcedures(id).subscribe({
      next: (procedures) => {
        if (id === this.patientId()) {
          this.procedures.set(procedures);
          this.loadError.set(false);
        }
      },
      error: () => undefined,
    });
  }

  protected getTreatmentName(treatmentId: string): string {
    return this.treatments().find((t) => t.id === treatmentId)?.name ?? '—';
  }

  protected getTreatmentCurrencySymbol(treatmentId: string): string {
    const t = this.treatments().find((t) => t.id === treatmentId);
    return t?.currency === 'USD' ? '$' : 'Bs.';
  }

  protected getTreatmentBasePriceBob(treatmentId: string): number | null {
    const t = this.treatments().find((t) => t.id === treatmentId);
    return t?.currency === 'USD' ? (t.basePriceBob ?? null) : null;
  }

  protected formatDate(dateStr: string): string {
    const datePart = dateStr.slice(0, 10);
    const [y, m, d] = datePart.split('-');
    return `${d}/${m}/${y}`;
  }

  protected formatAppointment(a: PatientAppointment): string {
    return APPOINTMENT_WHEN.format(new Date(a.appointmentDatetime)).replace(',', '');
  }

  protected getSurfaces(proc: ToothProcedure): string {
    return proc.surfaces.length
      ? proc.surfaces.map((code) => SURFACE_ABBREVIATIONS[code]).join(', ')
      : '—';
  }

  protected onClose(): void {
    this.closed.emit();
  }
}
