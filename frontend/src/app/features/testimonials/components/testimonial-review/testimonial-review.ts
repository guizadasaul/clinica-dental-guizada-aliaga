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
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TestimonialsService } from '../../services/testimonials.service';
import type { TestimonialResponse, TestimonialStatus } from '../../models/testimonial.model';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { ToastService } from '../../../../shared/services/toast.service';

const DATE_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'America/La_Paz',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

type ReviewList = 'pending' | 'published';

const DONE_MESSAGE: Record<Exclude<TestimonialStatus, 'pending'>, string> = {
  approved: 'Comentario publicado en la página.',
  rejected: 'Comentario rechazado.',
};

/**
 * Comentarios de los pacientes (admin): "Por revisar" y "Publicados". Aprobar,
 * rechazar u ocultar uno publicado se hace con un toque y se puede deshacer
 * desde el aviso: no hay que confirmar antes. La lista abierta va en la URL
 * (?lista=publicados).
 */
@Component({
  selector: 'app-testimonial-review',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent],
  templateUrl: './testimonial-review.html',
  styleUrl: './testimonial-review.scss',
})
export class TestimonialReviewComponent {
  private readonly testimonialsService = inject(TestimonialsService);
  private readonly toasts = inject(ToastService);
  private readonly router = inject(Router);

  /** ?lista= de la URL. */
  readonly lista = input<string | undefined>(undefined);
  protected readonly list = computed<ReviewList>(() => (this.lista() === 'publicados' ? 'published' : 'pending'));

  protected readonly items = signal<TestimonialResponse[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  /** ids con una acción en curso, para que dos toques seguidos no la repitan. */
  protected readonly actingOn = signal<ReadonlySet<string>>(new Set());

  protected readonly pendingCount = this.testimonialsService.pendingCount;

  constructor() {
    effect(() => {
      const list = this.list();
      untracked(() => this.load(list));
    });
  }

  protected showList(list: ReviewList): void {
    void this.router.navigate([], {
      queryParams: { lista: list === 'published' ? 'publicados' : null },
      replaceUrl: true,
    });
  }

  private load(list: ReviewList): void {
    this.loading.set(true);
    this.error.set(null);
    const request =
      list === 'published' ? this.testimonialsService.getPublished() : this.testimonialsService.getPending();
    request.subscribe({
      next: (result) => {
        this.items.set(result);
        if (list === 'pending') {
          this.pendingCount.set(result.length);
        }
        this.loading.set(false);
      },
      error: () => {
        this.error.set('No pudimos cargar los comentarios.');
        this.loading.set(false);
      },
    });
  }

  protected formatDate(iso: string): string {
    return DATE_FORMATTER.format(new Date(iso));
  }

  protected onApprove(item: TestimonialResponse): Promise<void> {
    return this.moderate(item, 'approved', DONE_MESSAGE.approved);
  }

  protected onReject(item: TestimonialResponse): Promise<void> {
    return this.moderate(item, 'rejected', DONE_MESSAGE.rejected);
  }

  /** Un publicado deja de verse en la página (queda como rechazado). */
  protected onHide(item: TestimonialResponse): Promise<void> {
    return this.moderate(item, 'rejected', 'Comentario oculto: ya no se ve en la página.');
  }

  /** Cambia el estado, lo saca de la lista y ofrece deshacer (vuelve al estado anterior). */
  private async moderate(item: TestimonialResponse, status: TestimonialStatus, message: string): Promise<void> {
    if (this.actingOn().has(item.id)) {
      return;
    }
    this.setActing(item.id, true);
    this.error.set(null);
    try {
      await firstValueFrom(this.testimonialsService.setStatus(item.id, status));
      this.items.update((list) => list.filter((t) => t.id !== item.id));
      this.adjustPendingCount(item.status, status);
      this.toasts.show(message, { undo: () => this.undo(item, status) });
    } catch {
      this.error.set('No pudimos actualizar ese comentario. Intenta de nuevo.');
    } finally {
      this.setActing(item.id, false);
    }
  }

  private async undo(item: TestimonialResponse, changedTo: TestimonialStatus): Promise<void> {
    try {
      await firstValueFrom(this.testimonialsService.setStatus(item.id, item.status));
      this.adjustPendingCount(changedTo, item.status);
      // Vuelve a la lista donde estaba, si es la que está abierta.
      const belongsHere = (this.list() === 'pending') === (item.status === 'pending');
      if (belongsHere) {
        this.items.update((list) => [item, ...list.filter((t) => t.id !== item.id)]);
      }
    } catch {
      this.error.set('No pudimos deshacer el cambio. Intenta de nuevo.');
    }
  }

  private adjustPendingCount(from: TestimonialStatus, to: TestimonialStatus): void {
    const delta = (to === 'pending' ? 1 : 0) - (from === 'pending' ? 1 : 0);
    if (delta !== 0) {
      this.pendingCount.update((count) => (count === null ? null : Math.max(0, count + delta)));
    }
  }

  private setActing(id: string, acting: boolean): void {
    this.actingOn.update((set) => {
      const next = new Set(set);
      if (acting) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }
}
