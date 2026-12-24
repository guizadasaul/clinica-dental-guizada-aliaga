import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { DecimalPipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { catchError, debounceTime, map, merge, of, Subject, switchMap } from 'rxjs';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import {
  changesPatientAccount,
  onAssistantAction,
} from '../../../chatbot/services/chat-action-events.service';
import { FinancesService } from '../../services/finances.service';
import type { PatientBalance } from '../../models/finance.model';
import { PaginationComponent, PAGE_SIZE } from '../../../../shared/ui/pagination/pagination';
import { clampPage, pageSlice } from '../../../../shared/utils/pagination.util';
import { PatientFinancePanelComponent } from '../patient-finance-panel/patient-finance-panel';

type ListState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; patients: PatientBalance[] };

const SEARCH_DEBOUNCE_MS = 250;

/** Primero quien más debe; los que están al día, en el orden de la API (último tratamiento primero). */
function byDebt(patients: PatientBalance[]): PatientBalance[] {
  const owing = patients.filter((p) => p.balance > 0);
  owing.sort((a, b) => b.balance - a.balance);
  return [...owing, ...patients.filter((p) => p.balance <= 0)];
}

/**
 * Finanzas del doctor (CLI-160): quién debe y cuánto, y cobrar. La búsqueda y
 * el paciente elegido van en la URL (?q=, ?paciente=): en el celular, elegir
 * un paciente reemplaza la lista y Atrás vuelve a ella tal como estaba.
 */
@Component({
  selector: 'app-finances-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent, DecimalPipe, RouterLink, PaginationComponent, PatientFinancePanelComponent],
  templateUrl: './finances-page.html',
  styleUrl: './finances-page.scss',
})
export class FinancesPageComponent {
  private readonly financesService = inject(FinancesService);
  private readonly router = inject(Router);

  /** ?q= y ?paciente= de la URL. */
  readonly q = input<string | undefined>(undefined);
  readonly paciente = input<string | undefined>(undefined);

  protected readonly search = signal('');
  /** Fuerza recargar la lista tras un pago (el saldo cambió). */
  private readonly reloadList$ = new Subject<void>();

  protected readonly list = toSignal(
    merge(
      toObservable(this.search).pipe(debounceTime(SEARCH_DEBOUNCE_MS)),
      this.reloadList$.pipe(map(() => this.search())),
    ).pipe(
      switchMap((term) =>
        this.financesService.listPatients(term).pipe(
          map((patients): ListState => ({ status: 'ready', patients })),
          catchError(() => of<ListState>({ status: 'error' })),
        ),
      ),
    ),
    { initialValue: { status: 'loading' } as ListState },
  );

  protected readonly patients = computed(() => {
    const state = this.list();
    return state.status === 'ready' ? byDebt(state.patients) : [];
  });

  /** Página pedida; la que se ve se ajusta si la lista se achicó (CLI-204). */
  private readonly requestedPage = signal(1);
  protected readonly currentPage = computed(() =>
    clampPage(this.requestedPage(), this.patients().length, PAGE_SIZE),
  );
  protected readonly visiblePatients = computed(() =>
    pageSlice(this.patients(), this.currentPage(), PAGE_SIZE),
  );

  /** El paciente abierto: cambia al instante al tocarlo y sigue a la URL (Atrás, recargar). */
  protected readonly selectedId = linkedSignal(() => this.paciente() ?? null);

  constructor() {
    // Al entrar (o volver con Atrás) la búsqueda sale de la URL.
    effect(() => {
      const fromUrl = this.q() ?? '';
      untracked(() => {
        if (fromUrl !== this.search()) {
          this.search.set(fromUrl);
        }
      });
    });
    // El asistente cobró o registró algo desde el chat: cambió quién debe y cuánto.
    onAssistantAction(changesPatientAccount, () => this.reloadList$.next());
  }

  protected onSearch(value: string): void {
    this.search.set(value);
    this.requestedPage.set(1);
    // replaceUrl: escribir no llena el historial de entradas.
    void this.router.navigate([], {
      queryParams: { q: value.trim() || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected goToPage(page: number): void {
    this.requestedPage.set(page);
  }

  protected onSelect(patientId: string): void {
    this.selectedId.set(patientId);
    void this.router.navigate([], { queryParams: { paciente: patientId }, queryParamsHandling: 'merge' });
  }

  protected backToList(): void {
    this.selectedId.set(null);
    void this.router.navigate([], { queryParams: { paciente: null }, queryParamsHandling: 'merge' });
  }

  protected onPaid(): void {
    this.reloadList$.next();
  }
}
