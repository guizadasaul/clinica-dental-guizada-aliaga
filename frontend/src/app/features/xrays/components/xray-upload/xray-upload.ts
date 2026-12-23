import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, filter, firstValueFrom, lastValueFrom, takeUntil, tap } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { ToothNumbersInputComponent } from '../../../../shared/ui/tooth-numbers-input/tooth-numbers-input';
import { ToastService } from '../../../../shared/services/toast.service';
import { clinicToday } from '../../../../shared/utils/clinic-date.util';
import { field } from '../../../../shared/validation/field';
import { normalizeText, optionalTextError } from '../../../../shared/validation/text.validator';
import type { XrayContentType, XrayUploadTicket } from '../../models/xray.model';
import { XraysService } from '../../services/xrays.service';
import { MAX_FILES_PER_REQUEST, XRAY_ACCEPT, xrayFileProblem } from '../../utils/xray-file.util';
import { takenDateError } from '../../utils/taken-date.util';
import { createThumbnail } from '../../utils/thumbnail.util';

const NOTES_MAX = 500;
const CONNECTION_ERROR = 'No se pudo subir. Revisa tu conexión y vuelve a intentarlo.';

/** rejected: no se puede subir ese archivo; no cuenta para guardar. */
type UploadStatus = 'rejected' | 'uploading' | 'uploaded' | 'failed';

interface UploadItem {
  readonly key: number;
  readonly file: File;
  readonly status: UploadStatus;
  readonly error: string | null;
  /** 0 a 100. */
  readonly progress: number;
  /** Su id en la API, cuando el archivo ya está en R2. */
  readonly xrayId: string | null;
  readonly previewUrl: string | null;
  readonly teeth: number[];
  readonly teethProblem: string | null;
  readonly notes: string;
}

/**
 * Subir radiografías desde la ficha, sin ventana aparte: al elegir los
 * archivos ya empiezan a subir, mientras el doctor completa la fecha, las
 * piezas y la nota. "Guardar" espera a las que falten. No ocupa lugar hasta
 * que hay archivos elegidos.
 */
@Component({
  selector: 'app-xray-upload',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ToothNumbersInputComponent],
  templateUrl: './xray-upload.html',
  styleUrl: './xray-upload.scss',
})
export class XrayUploadComponent {
  private readonly xraysService = inject(XraysService);
  private readonly toasts = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly patientId = input.required<string>();
  /** Se guardó al menos una. */
  readonly saved = output<void>();

  private readonly picker = viewChild.required<ElementRef<HTMLInputElement>>('picker');

  protected readonly accept = XRAY_ACCEPT;
  protected readonly notesMax = NOTES_MAX;
  protected readonly today = clinicToday();

  /** Otro paciente en la misma pantalla empieza de cero: nunca se mezclan. */
  protected readonly items = linkedSignal<string, UploadItem[]>({
    source: this.patientId,
    computation: () => [],
  });
  protected readonly pending = computed(() => this.items().filter((i) => i.status !== 'rejected'));
  protected readonly takenDate = field<string>(clinicToday(), takenDateError);
  protected readonly saving = signal(false);
  /** Qué pasó si no se guardaron todas. */
  protected readonly summary = signal<string | null>(null);
  protected readonly saveLabel = computed(() => {
    if (this.saving()) {
      return 'Guardando...';
    }
    const count = this.pending().length;
    return count === 1 ? 'Guardar radiografía' : `Guardar ${count} radiografías`;
  });

  /** Las piezas con las que arranca cada archivo (al subir una pedida). */
  private initialTeeth: number[] = [];
  private sequence = 0;
  private readonly uploads = new Map<number, Promise<boolean>>();
  private readonly removed$ = new Subject<number>();
  /** Las miniaturas, de a una: varias fotos juntas agotan la memoria del celular. */
  private thumbnails: Promise<unknown> = Promise.resolve();

  constructor() {
    this.destroyRef.onDestroy(() => {
      for (const item of this.items()) {
        this.release(item);
      }
    });
  }

  /** Abre el selector de archivos (en el celular ofrece cámara o galería). */
  pick(teeth: number[] = []): void {
    this.initialTeeth = teeth;
    this.picker().nativeElement.click();
  }

  add(files: File[]): void {
    if (files.length === 0 || this.saving()) {
      return;
    }
    if (this.items().length === 0) {
      this.takenDate.reset(clinicToday());
    }
    this.summary.set(null);
    const added = files.map((file) => this.newItem(file));
    this.items.update((items) => [...items, ...added]);
    const accepted = added.filter((i) => i.status !== 'rejected');
    for (let at = 0; at < accepted.length; at += MAX_FILES_PER_REQUEST) {
      this.start(accepted.slice(at, at + MAX_FILES_PER_REQUEST));
    }
  }

  hasUnsavedChanges(): boolean {
    return this.pending().length > 0;
  }

  protected onPicked(event: Event): void {
    const picker = event.target as HTMLInputElement;
    this.add([...(picker.files ?? [])]);
    // Para poder elegir el mismo archivo otra vez después de quitarlo.
    picker.value = '';
  }

  protected pickMore(): void {
    this.pick(this.initialTeeth);
  }

  protected setTeeth(key: number, teeth: number[]): void {
    this.patch(key, { teeth });
  }

  protected setTeethProblem(key: number, teethProblem: string | null): void {
    this.patch(key, { teethProblem });
  }

  protected onNotes(key: number, event: Event): void {
    this.patch(key, { notes: (event.target as HTMLInputElement).value });
  }

  protected notesError(item: UploadItem): string | null {
    return optionalTextError(item.notes, NOTES_MAX);
  }

  protected onDate(event: Event): void {
    this.takenDate.set((event.target as HTMLInputElement).value);
  }

  protected remove(item: UploadItem): void {
    this.drop(item);
    this.summary.set(null);
  }

  protected cancel(): void {
    for (const item of this.items()) {
      this.drop(item);
    }
    this.summary.set(null);
  }

  /** Vuelve a subir la que falló; se guarda con "Guardar", como las demás. */
  protected retry(item: UploadItem): void {
    this.summary.set(null);
    if (item.xrayId) {
      this.patch(item.key, { status: 'uploaded', error: null });
    } else {
      this.start([item]);
    }
  }

  protected async save(): Promise<void> {
    if (this.saving() || !this.canSave()) {
      return;
    }
    this.saving.set(true);
    this.summary.set(null);
    const patientId = this.patientId();
    const items = this.pending();
    const results = await Promise.all(items.map((item) => this.saveItem(patientId, item)));
    this.saving.set(false);

    const savedCount = results.filter(Boolean).length;
    if (savedCount > 0) {
      this.saved.emit();
    }
    const left = this.pending().length;
    if (left > 0) {
      this.summary.set(partialSummary(savedCount, left));
      return;
    }
    // Las que no se podían subir ya cumplieron su aviso.
    this.cancel();
    if (savedCount === 0) {
      return;
    }
    this.toasts.show(
      savedCount === 1 ? 'Radiografía guardada.' : `Se guardaron ${savedCount} radiografías.`,
    );
  }

  private canSave(): boolean {
    this.takenDate.markTouched();
    return (
      this.pending().length > 0 &&
      this.takenDate.error() === null &&
      this.pending().every((i) => i.teethProblem === null && this.notesError(i) === null)
    );
  }

  private newItem(file: File): UploadItem {
    this.sequence += 1;
    const error = xrayFileProblem(file);
    return {
      key: this.sequence,
      file,
      status: error ? 'rejected' : 'uploading',
      error,
      progress: 0,
      xrayId: null,
      previewUrl: null,
      teeth: this.initialTeeth,
      teethProblem: null,
      notes: '',
    };
  }

  /** Pide a dónde subirlas, todas juntas, y las manda en paralelo. */
  private start(items: UploadItem[]): void {
    const tickets = firstValueFrom(
      this.xraysService.startUploads(
        this.patientId(),
        items.map(({ file }) => ({
          fileName: file.name.slice(-255),
          contentType: file.type as XrayContentType,
          sizeBytes: file.size,
          // Si al final no se puede generar, la API la guarda sin miniatura.
          hasThumbnail: file.type !== 'application/pdf',
        })),
      ),
    );
    items.forEach((item, index) => {
      this.patch(item.key, { status: 'uploading', error: null, progress: 0 });
      this.uploads.set(
        item.key,
        this.upload(
          item,
          tickets.then((all) => all[index]),
        ),
      );
    });
  }

  /** true si el archivo quedó en R2. */
  private async upload(
    { key, file }: UploadItem,
    ticketRequest: Promise<XrayUploadTicket>,
  ): Promise<boolean> {
    try {
      const ticket = await ticketRequest;
      await Promise.all([
        this.send(key, ticket.uploadUrl, file, file.type, (progress) =>
          this.patch(key, { progress }),
        ),
        this.sendThumbnail(key, ticket.thumbnailUploadUrl, file),
      ]);
      this.patch(key, { status: 'uploaded', xrayId: ticket.id });
      return true;
    } catch {
      this.patch(key, { status: 'failed', error: CONNECTION_ERROR });
      return false;
    }
  }

  private async send(
    key: number,
    url: string,
    file: Blob,
    contentType: string,
    onProgress?: (progress: number) => void,
  ): Promise<void> {
    await lastValueFrom(
      this.xraysService.uploadFile(url, file, contentType).pipe(
        tap((progress) => onProgress?.(progress)),
        takeUntil(this.removed$.pipe(filter((k) => k === key))),
        takeUntilDestroyed(this.destroyRef),
      ),
      { defaultValue: 0 },
    );
  }

  /** La miniatura es un extra: si falla, la radiografía se guarda igual. */
  private async sendThumbnail(key: number, url: string | null, file: File): Promise<void> {
    if (!url) {
      return;
    }
    const thumbnail = this.thumbnails.then(() => (this.has(key) ? createThumbnail(file) : null));
    this.thumbnails = thumbnail;
    const blob = await thumbnail;
    if (!blob || !this.has(key)) {
      return;
    }
    this.patch(key, { previewUrl: URL.createObjectURL(blob) });
    try {
      await this.send(key, url, blob, blob.type);
    } catch {
      // Sin miniatura se ve un ícono en su lugar.
    }
  }

  private async saveItem(patientId: string, { key }: UploadItem): Promise<boolean> {
    const failed = this.find(key);
    if (failed?.status === 'failed' && !failed.xrayId) {
      this.start([failed]);
    }
    const uploaded = await this.uploads.get(key);
    const item = this.find(key);
    if (!uploaded || !item?.xrayId) {
      return false;
    }
    try {
      await firstValueFrom(
        this.xraysService.complete(patientId, item.xrayId, {
          takenDate: this.takenDate.value(),
          toothNumbers: item.teeth,
          notes: normalizeText(item.notes) || undefined,
        }),
      );
      this.drop(item);
      return true;
    } catch (error) {
      this.patch(key, completeFailure(error));
      return false;
    }
  }

  private find(key: number): UploadItem | undefined {
    return this.items().find((i) => i.key === key);
  }

  private has(key: number): boolean {
    return this.items().some((i) => i.key === key);
  }

  private patch(key: number, changes: Partial<UploadItem>): void {
    this.items.update((items) => items.map((i) => (i.key === key ? { ...i, ...changes } : i)));
  }

  /** La saca de la lista y corta su subida si seguía en camino. */
  private drop(item: UploadItem): void {
    this.items.update((items) => items.filter((i) => i.key !== item.key));
    this.release(item);
  }

  private release(item: UploadItem): void {
    this.removed$.next(item.key);
    this.uploads.delete(item.key);
    if (item.previewUrl) {
      URL.revokeObjectURL(item.previewUrl);
    }
  }
}

function partialSummary(saved: number, left: number): string {
  if (saved === 0) {
    return left === 1 ? 'No se pudo guardar.' : 'No se pudo guardar ninguna.';
  }
  const done = saved === 1 ? 'Se guardó 1.' : `Se guardaron ${saved}.`;
  const missing = left === 1 ? 'Falta 1.' : `Faltan ${left}.`;
  return `${done} ${missing}`;
}

/**
 * 422: la API descartó el archivo. 404: quedó más de un día sin guardar y la
 * limpieza lo borró. En los dos casos hay que volver a subirlo.
 */
function completeFailure(error: unknown): Partial<UploadItem> {
  const status = error instanceof HttpErrorResponse ? error.status : 0;
  if (status === 422) {
    return {
      status: 'failed',
      xrayId: null,
      error: 'El archivo llegó incompleto o no es una imagen o un PDF válido.',
    };
  }
  if (status === 404) {
    return {
      status: 'failed',
      xrayId: null,
      error: 'Pasó mucho tiempo sin guardar. Vuelve a intentarlo.',
    };
  }
  return {
    status: 'failed',
    error: 'No se pudo guardar. Revisa tu conexión y vuelve a intentarlo.',
  };
}
