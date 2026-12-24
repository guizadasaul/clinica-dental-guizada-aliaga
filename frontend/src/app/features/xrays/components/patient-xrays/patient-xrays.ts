import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ToastService } from '../../../../shared/services/toast.service';
import type { PatientXrays, PendingXrayRequest, Xray } from '../../models/xray.model';
import { XraysService } from '../../services/xrays.service';
import { requestLabel, takenDateLabel, teethLabel } from '../../utils/xray-labels.util';
import { XrayUploadComponent } from '../xray-upload/xray-upload';
import { XrayViewerComponent } from '../xray-viewer/xray-viewer';

/** Las que se ven sin pedir más: una fila en la computadora, dos en el celular. */
const COLLAPSED_COUNT = 6;
/** Los enlaces se renuevan un rato antes de vencer. */
const RENEW_MARGIN_MS = 5 * 60_000;
const RETRY_RENEWAL_MS = 60_000;

type XraysState =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: PatientXrays };

/**
 * "Radiografías" en la ficha del paciente: las pedidas que faltan, subir
 * nuevas y las miniaturas, que abren el visor. Sin el almacenamiento
 * configurado no muestra nada.
 */
@Component({
  selector: 'app-patient-xrays',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [XrayUploadComponent, XrayViewerComponent],
  templateUrl: './patient-xrays.html',
  styleUrl: './patient-xrays.scss',
  host: {
    '(dragover)': 'onDragOver($event)',
    '(dragleave)': 'onDragLeave($event)',
    '(drop)': 'onDrop($event)',
  },
})
export class PatientXraysComponent {
  private readonly xraysService = inject(XraysService);
  private readonly toasts = inject(ToastService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly patientId = input.required<string>();
  /** La abierta en el visor: va en la URL (?radiografia=) para que Atrás la cierre. */
  readonly openId = input<string | undefined>();

  private readonly uploader = viewChild(XrayUploadComponent);

  protected readonly state = signal<XraysState>({ status: 'loading' });
  protected readonly dragging = signal(false);

  private readonly data = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.data : null;
  });
  protected readonly visible = computed(() => this.data()?.enabled !== false);
  protected readonly xrays = computed(() => this.data()?.xrays ?? []);
  protected readonly requests = computed(() => this.data()?.requests ?? []);

  /** El filtro aparece cuando ya cuesta encontrar una a simple vista. */
  protected readonly filterTeeth = computed(() =>
    this.xrays().length > COLLAPSED_COUNT
      ? [...new Set(this.xrays().flatMap((x) => x.toothNumbers))].sort((a, b) => a - b)
      : [],
  );
  /** Vuelve a "todas" si la pieza elegida ya no está en ninguna. */
  protected readonly tooth = linkedSignal<number[], number | null>({
    source: this.filterTeeth,
    computation: (teeth, previous) =>
      previous?.value && teeth.includes(previous.value) ? previous.value : null,
  });
  protected readonly filtered = computed(() => {
    const tooth = this.tooth();
    return tooth ? this.xrays().filter((x) => x.toothNumbers.includes(tooth)) : this.xrays();
  });
  protected readonly expanded = signal(false);
  protected readonly shown = computed(() =>
    this.expanded() ? this.filtered() : this.filtered().slice(0, COLLAPSED_COUNT),
  );

  protected readonly viewing = computed(
    () => this.xrays().find((x) => x.id === this.openId()) ?? null,
  );
  /** Anterior y Siguiente siguen lo filtrado, salvo que se haya entrado a una de afuera. */
  protected readonly viewerXrays = computed(() => {
    const filtered = this.filtered();
    return filtered.some((x) => x.id === this.openId()) ? filtered : this.xrays();
  });

  protected readonly teethLabel = teethLabel;
  protected readonly takenDateLabel = takenDateLabel;
  protected readonly requestLabel = requestLabel;

  /** true si el visor se abrió desde acá: cerrarlo es volver atrás. */
  private openedHere = false;
  private closing = false;
  private lastViewed: string | null = null;
  private renewTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Solo vale la respuesta del último pedido: una más vieja que llega tarde
   * (otro paciente, o la de antes de "Deshacer") mostraría lo que ya no es.
   */
  private lastFetch = 0;

  constructor() {
    effect(() => {
      this.patientId();
      untracked(() => {
        this.expanded.set(false);
        this.load();
      });
    });
    effect(() => {
      this.openId();
      this.closing = false;
    });
    // Al cerrar el visor, el foco vuelve a la miniatura que se estaba viendo.
    effect(() => {
      const id = this.viewing()?.id ?? null;
      if (!id && this.lastViewed) {
        const last = this.lastViewed;
        afterNextRender(
          () => {
            const host = this.host.nativeElement;
            const target =
              host.querySelector(`[data-xray="${last}"]`) ?? host.querySelector('.xrays__upload');
            (target as HTMLElement | null)?.focus();
          },
          { injector: this.injector },
        );
      }
      this.lastViewed = id;
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.renewTimer));
  }

  /** Hay archivos elegidos que todavía no se guardaron. */
  hasUnsavedChanges(): boolean {
    return this.uploader()?.hasUnsavedChanges() ?? false;
  }

  protected load(): void {
    this.state.set({ status: 'loading' });
    void this.fetch();
  }

  /** Trae la lista de nuevo sin borrar lo que se ve ni volver a bajar las imágenes. */
  protected async refresh(): Promise<void> {
    await this.fetch((data) => keepUrls(data, this.data()));
  }

  /** Enlaces nuevos: están por vencer, o una imagen no abrió. */
  protected async renew(): Promise<void> {
    await this.fetch();
  }

  private async fetch(
    adjust: (data: PatientXrays) => PatientXrays = (data) => data,
  ): Promise<void> {
    this.lastFetch += 1;
    const id = this.lastFetch;
    try {
      const data = await firstValueFrom(this.xraysService.getPatientXrays(this.patientId()));
      if (id === this.lastFetch) {
        this.show(adjust(data));
      }
    } catch {
      if (id !== this.lastFetch) {
        return;
      }
      if (this.data()) {
        // Sin conexión: sigue lo que ya se veía, y se intenta de nuevo en un rato.
        this.renewIn(RETRY_RENEWAL_MS);
      } else {
        this.state.set({ status: 'error' });
      }
    }
  }

  private show(data: PatientXrays): void {
    this.state.set({ status: 'ready', data });
    if (data.urlsExpireAt) {
      this.renewIn(
        Math.max(RETRY_RENEWAL_MS, Date.parse(data.urlsExpireAt) - Date.now() - RENEW_MARGIN_MS),
      );
    }
    // Un enlace a una que ya no está: se queda en la ficha.
    if (this.openId() && !this.viewing() && !this.closing) {
      this.clearUrl();
    }
  }

  private renewIn(ms: number): void {
    clearTimeout(this.renewTimer);
    this.renewTimer = setTimeout(() => void this.renew(), ms);
  }

  protected upload(teeth: number[] = []): void {
    this.uploader()?.pick(teeth);
  }

  protected uploadLabel(request: PendingXrayRequest): string {
    return request.toothNumbers.length > 1 ? 'Subirlas' : 'Subirla';
  }

  protected onFilter(event: Event): void {
    this.tooth.set(Number((event.target as HTMLSelectElement).value) || null);
    this.expanded.set(false);
  }

  // ─── Visor ────────────────────────────────────────────────────────────────

  protected open(xray: Xray): void {
    this.openedHere = true;
    void this.router.navigate([], {
      queryParams: { radiografia: xray.id },
      queryParamsHandling: 'merge',
    });
  }

  /** Anterior y Siguiente no suman pasos al historial: Atrás cierra el visor. */
  protected goTo(xray: Xray): void {
    void this.router.navigate([], {
      queryParams: { radiografia: xray.id },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected close(): void {
    if (this.closing) {
      return;
    }
    this.closing = true;
    if (this.openedHere) {
      this.openedHere = false;
      this.location.back();
    } else {
      this.clearUrl();
    }
  }

  protected onUpdated(updated: Xray): void {
    this.changeList((xrays) =>
      xrays.map((x) =>
        x.id === updated.id ? { ...updated, fileUrl: x.fileUrl, thumbnailUrl: x.thumbnailUrl } : x,
      ),
    );
    // Cambiar las piezas o la fecha puede cumplir una pedida, o cambiar el orden.
    void this.refresh();
  }

  protected onDeleted(xray: Xray): void {
    this.close();
    this.changeList((xrays) => xrays.filter((x) => x.id !== xray.id));
    this.toasts.show('Radiografía eliminada.', { undo: () => this.restore(xray) });
    void this.refresh();
  }

  private changeList(change: (xrays: Xray[]) => Xray[]): void {
    const data = this.data();
    if (data) {
      this.state.set({ status: 'ready', data: { ...data, xrays: change(data.xrays) } });
    }
  }

  private async restore(xray: Xray): Promise<void> {
    try {
      await firstValueFrom(this.xraysService.restore(this.patientId(), xray.id));
      await this.refresh();
    } catch {
      this.toasts.show('No se pudo recuperar la radiografía. Vuelve a intentarlo.', {
        undo: () => this.restore(xray),
      });
    }
  }

  private clearUrl(): void {
    void this.router.navigate([], {
      queryParams: { radiografia: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  // ─── Arrastrar archivos (computadora) ─────────────────────────────────────

  protected onDragOver(event: DragEvent): void {
    if (this.uploader() && event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
      this.dragging.set(true);
    }
  }

  protected onDragLeave(event: DragEvent): void {
    // Pasar de un elemento a otro de adentro también avisa: ahí no se salió.
    if (!this.host.nativeElement.contains(event.relatedTarget as Node | null)) {
      this.dragging.set(false);
    }
  }

  protected onDrop(event: DragEvent): void {
    this.dragging.set(false);
    const files = [...(event.dataTransfer?.files ?? [])];
    if (this.uploader() && files.length > 0) {
      event.preventDefault();
      this.uploader()?.add(files);
    }
  }
}

/**
 * La lista nueva con los enlaces que ya se tenían: cada respuesta los firma
 * otra vez, y cambiarlos volvería a bajar todas las imágenes.
 */
function keepUrls(data: PatientXrays, previous: PatientXrays | null): PatientXrays {
  const known = new Map(previous?.xrays.map((x) => [x.id, x]));
  if (known.size === 0) {
    return data;
  }
  return {
    ...data,
    urlsExpireAt: previous?.urlsExpireAt ?? data.urlsExpireAt,
    xrays: data.xrays.map((x) => {
      const old = known.get(x.id);
      return old ? { ...x, fileUrl: old.fileUrl, thumbnailUrl: old.thumbnailUrl } : x;
    }),
  };
}
