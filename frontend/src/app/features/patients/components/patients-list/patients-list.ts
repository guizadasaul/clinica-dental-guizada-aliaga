import {
  Component,
  ChangeDetectionStrategy,
  HostListener,
  inject,
  input,
  output,
  signal,
  computed,
  effect,
  untracked,
  OnInit,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { PatientsService } from '../../services/patients.service';
import { BookingService } from '../../../booking/services/booking.service';
import { AuthService } from '../../../../auth/application/auth.service';
import { PasswordResetLinkService } from '../../../../auth/application/password-reset-link.service';
import type { Patient, PatientWithUser } from '../../models/patient.model';
import type { Doctor } from '../../../booking/models/booking.model';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { PaginationComponent, PAGE_SIZE } from '../../../../shared/ui/pagination/pagination';
import { clampPage, pageSlice } from '../../../../shared/utils/pagination.util';
import { PatientDeleteDialogComponent } from '../patient-delete-dialog/patient-delete-dialog';
import { FinancesService } from '../../../finances/services/finances.service';
import {
  changesPatientAccount,
  onAssistantAction,
} from '../../../chatbot/services/chat-action-events.service';
import { telHref } from '../../../../shared/utils/contact-links.util';

/** Lo que la lista deja en la URL para volver a ella tal como estaba. */
export interface PatientsListState {
  readonly q: string;
  readonly mine: boolean;
  readonly page: number;
}

/** Abre hacia abajo (`top`) o, cerca del borde inferior, hacia arriba (`bottom`). */
type MenuPosition = { top?: number; bottom?: number; right: number };

/** Lo que ocupa el menú ⋮ completo: con menos espacio debajo, abre hacia arriba. */
const MENU_MIN_SPACE_BELOW = 320;

@Component({
  selector: 'app-patients-list',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent, PatientDeleteDialogComponent, PaginationComponent, RouterLink, DecimalPipe],
  templateUrl: './patients-list.html',
  styleUrl: './patients-list.scss',
})
export class PatientsListComponent implements OnInit {
  private readonly patientsService = inject(PatientsService);
  private readonly bookingService = inject(BookingService);
  private readonly authService = inject(AuthService);
  private readonly resetLinks = inject(PasswordResetLinkService);
  private readonly financesService = inject(FinancesService);

  // CLI-64: panel de admin viendo a un doctor puntual — reemplaza la lógica
  // de onlyMine y oculta el toggle "Solo mis pacientes" (no aplica en modo
  // admin). readOnly apaga el menú de acciones por fila entero.
  readonly forcedDoctorId = input<string | null>(null);
  readonly readOnly = input(false);

  readonly startWizard = output<string>();
  readonly newPatient = output<void>();
  readonly registerDiagnosis = output<Patient>();
  readonly registerTreatment = output<string>();
  /** Búsqueda, filtro y página al entrar (vienen de la URL). */
  readonly initialState = input<PatientsListState>({ q: '', mine: false, page: 1 });
  /** Cambió la búsqueda, el filtro o la página: quien la usa lo guarda en la URL. */
  readonly stateChange = output<PatientsListState>();

  protected readonly openMenuFor = signal<string | null>(null);
  // El menú se posiciona con `fixed` + coordenadas calculadas en JS (no
  // `absolute` dentro de la fila) porque `.patients-list__table-wrap` tiene
  // `overflow-x: auto` — por spec de CSS eso fuerza `overflow-y` a `auto`
  // también, así que cualquier menú `absolute` que se quisiera salir de esa
  // caja quedaba recortado.
  protected readonly menuPosition = signal<MenuPosition | null>(null);

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (!target.closest('.patients-list__menu-wrap')) {
      this.openMenuFor.set(null);
      this.menuPosition.set(null);
    }
  }

  // El menú es `fixed`, con coordenadas calculadas al abrirlo — si la página
  // (o la tabla, que scrollea horizontal) se mueve mientras está abierto,
  // esas coordenadas quedan desactualizadas. Más simple cerrarlo que
  // recalcular en cada scroll.
  @HostListener('window:scroll')
  onWindowScroll(): void {
    if (this.openMenuFor() !== null) {
      this.openMenuFor.set(null);
      this.menuPosition.set(null);
    }
  }

  // Baja lógica (CLI-184): el paciente que se está por eliminar y el estado de la llamada.
  protected readonly deleting = signal<PatientWithUser | null>(null);
  protected readonly deleteBusy = signal(false);
  protected readonly deleteError = signal<string | null>(null);
  protected readonly resetLinkError = signal<string | null>(null);

  protected readonly patients = signal<PatientWithUser[]>([]);
  protected readonly doctors = signal<Doctor[]>([]);
  // Conveniencia de UI, no de seguridad — sin filtrar, la lista sigue
  // trayendo a todos los pacientes (visibilidad compartida, CLI-58).
  protected readonly onlyMine = signal(false);

  constructor() {
    // Reactivo a forcedDoctorId (no a onlyMine, que ya dispara su propio
    // reload explícito desde toggleOnlyMine) — cambia cuando el admin elige
    // otro doctor desde el panel sin desmontar el componente.
    effect(
      () => {
        this.forcedDoctorId();
        untracked(() => void this.loadPatients());
      },
      { allowSignalWrites: true },
    );
    // El asistente cobró o registró algo desde el chat: cambió lo que debe alguien.
    onAssistantAction(changesPatientAccount, () => {
      if (!this.readOnly()) {
        void this.loadBalances();
      }
    });
  }

  ngOnInit(): void {
    const initial = this.initialState();
    this.filter.set(initial.q);
    this.onlyMine.set(initial.mine);
    this.requestedPage.set(initial.page);
    void this.loadDoctors();
    if (!this.readOnly()) {
      void this.loadBalances();
    }
  }

  /** Saldo por paciente (Finanzas), para verlo en la lista sin entrar a la ficha. */
  protected readonly balances = signal<ReadonlyMap<string, number>>(new Map());

  private async loadBalances(): Promise<void> {
    try {
      const list = await firstValueFrom(this.financesService.listPatients());
      this.balances.set(new Map(list.map((b) => [b.patientId, b.balance])));
    } catch {
      // Sin saldos la lista sigue sirviendo; la columna queda en blanco.
    }
  }

  protected balanceOf(p: PatientWithUser): number | null {
    const balance = p.patient ? this.balances().get(p.patient.id) : undefined;
    return balance && balance > 0 ? balance : null;
  }

  protected callHref(p: PatientWithUser): string | null {
    return telHref(p.patient?.phone ?? p.phone);
  }

  private emitState(): void {
    this.stateChange.emit({ q: this.filter(), mine: this.onlyMine(), page: this.currentPage() });
  }

  protected askDelete(patient: PatientWithUser): void {
    this.openMenuFor.set(null);
    this.menuPosition.set(null);
    this.deleteError.set(null);
    this.deleting.set(patient);
  }

  protected cancelDelete(): void {
    this.deleting.set(null);
    this.deleteError.set(null);
  }

  protected async confirmDelete(): Promise<void> {
    const target = this.deleting();
    if (!target || this.deleteBusy()) {
      return;
    }
    this.deleteBusy.set(true);
    this.deleteError.set(null);
    try {
      await firstValueFrom(this.patientsService.deletePatient(target.userId));
      this.deleting.set(null);
      await this.loadPatients();
    } catch (err) {
      // Los rechazos (citas futuras, saldo) traen el motivo en el mensaje de la API.
      const message = (err as { error?: { message?: unknown } })?.error?.message;
      this.deleteError.set(
        typeof message === 'string' && message.trim()
          ? message
          : 'No se pudo eliminar al paciente. Intenta de nuevo.',
      );
    } finally {
      this.deleteBusy.set(false);
    }
  }

  private async loadPatients(): Promise<void> {
    const forcedDoctorId = this.forcedDoctorId();
    const myDoctorId = this.authService.currentUser()?.id ?? undefined;
    const doctorId = forcedDoctorId ?? (this.onlyMine() ? myDoctorId : undefined);
    const result = await firstValueFrom(this.patientsService.getAll(doctorId ?? undefined));
    this.patients.set(result);
  }

  private async loadDoctors(): Promise<void> {
    try {
      const result = await firstValueFrom(this.bookingService.getDoctors());
      this.doctors.set(result);
    } catch {
      this.doctors.set([]);
    }
  }

  protected toggleOnlyMine(): void {
    this.onlyMine.update((v) => !v);
    this.requestedPage.set(1);
    this.emitState();
    void this.loadPatients();
  }

  protected doctorName(doctorId: string | null | undefined): string {
    if (!doctorId) {
      return 'Sin asignar';
    }
    return this.doctors().find((d) => d.id === doctorId)?.displayName ?? 'Sin asignar';
  }

  protected readonly filter = signal('');

  protected readonly filtered = computed(() => {
    const q = this.filter().toLowerCase().trim();
    if (!q) {
      return this.patients();
    }
    return this.patients().filter((p) => {
      const name = this.fullName(p).toLowerCase();
      const phone = this.phoneLabel(p).toLowerCase();
      return name.includes(q) || phone.includes(q);
    });
  });
  protected readonly countText = computed(() => {
    const count = this.filtered().length;
    return `${count} ${count === 1 ? 'paciente' : 'pacientes'}`;
  });

  /** Página pedida; la que se ve (`currentPage`) se ajusta si la lista se achicó (CLI-204). */
  private readonly requestedPage = signal(1);
  protected readonly currentPage = computed(() =>
    clampPage(this.requestedPage(), this.filtered().length, PAGE_SIZE),
  );
  protected readonly visible = computed(() =>
    pageSlice(this.filtered(), this.currentPage(), PAGE_SIZE),
  );

  protected onFilter(value: string): void {
    this.filter.set(value);
    this.requestedPage.set(1);
    this.emitState();
  }

  protected goToPage(page: number): void {
    this.closeMenu();
    this.requestedPage.set(page);
    this.emitState();
  }

  protected fullName(p: PatientWithUser): string {
    if (p.patient) {
      return `${p.patient.firstName} ${p.patient.lastNamePaternal}${p.patient.lastNameMaternal ? ' ' + p.patient.lastNameMaternal : ''}`;
    }
    return p.displayName ?? 'Sin nombre';
  }

  protected phoneLabel(p: PatientWithUser): string {
    return p.patient?.phone ?? p.phone ?? '—';
  }

  protected onRegister(userId: string): void {
    this.startWizard.emit(userId);
  }



  protected onRegisterDiagnosis(patient: Patient): void {
    this.openMenuFor.set(null);
    this.registerDiagnosis.emit(patient);
  }


  protected toggleMenu(userId: string, trigger: HTMLElement): void {
    const isClosing = this.openMenuFor() === userId;
    this.openMenuFor.set(isClosing ? null : userId);
    if (isClosing) {
      this.menuPosition.set(null);
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const right = window.innerWidth - rect.right;
    // Cerca del borde de abajo (pasa seguido en el celular), el menú abre
    // hacia arriba: si no, sus últimas opciones quedaban fuera de la pantalla.
    if (window.innerHeight - rect.bottom < MENU_MIN_SPACE_BELOW) {
      this.menuPosition.set({ bottom: window.innerHeight - rect.top + 8, right });
      return;
    }
    this.menuPosition.set({ top: rect.bottom + 8, right });
  }




  private closeMenu(): void {
    this.openMenuFor.set(null);
    this.menuPosition.set(null);
  }

  protected onRegisterTreatment(patientId: string): void {
    this.registerTreatment.emit(patientId);
  }




  /**
   * "Link para nueva contraseña" (CLI-244): para quien se registró con
   * teléfono y no puede usar "Olvidé mi contraseña". Abre WhatsApp con el
   * link de un solo uso ya escrito.
   */
  protected async onSendPasswordLink(p: PatientWithUser): Promise<void> {
    this.closeMenu();
    if (!p.patient) {
      return;
    }
    this.resetLinkError.set(null);
    try {
      const { whatsappUrl } = await firstValueFrom(this.resetLinks.createLink(p.patient.id));
      window.open(whatsappUrl, '_blank');
    } catch (err) {
      const message =
        err instanceof HttpErrorResponse && err.status === 409 ? err.error?.message : null;
      this.resetLinkError.set(
        typeof message === 'string'
          ? message
          : 'No pudimos preparar el link de WhatsApp. Intenta de nuevo.',
      );
    }
  }
}
