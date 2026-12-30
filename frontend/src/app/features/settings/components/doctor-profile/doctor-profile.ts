import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../../../auth/application/auth.service';
import {
  UNSAVED_CHANGES_MESSAGE,
  type HasUnsavedChanges,
} from '../../../../core/guards/unsaved-changes.guard';
import { DoctorProfileService } from '../../services/doctor-profile.service';
import type { DoctorProfile, UpdateDoctorProfileRequest } from '../../models/doctor-profile.model';
import { GuideLinkComponent } from '../../../guide/components/guide-link/guide-link';
import { PwaDeviceSectionComponent } from '../../../pwa/components/pwa-device-section/pwa-device-section';
import { LogoutConfirmService } from '../../../pwa/services/logout-confirm.service';
import { DoctorCardComponent, type DoctorCardState } from '../doctor-card/doctor-card';
import { DoctorRowsComponent } from '../doctor-rows/doctor-rows';
import { WhatsappAssistantSectionComponent } from '../whatsapp-assistant-section/whatsapp-assistant-section';

/**
 * `?editar=horario`: el horario llega abierto. El Inicio lo usa en «Cargar mi
 * horario», para no dejar al doctor arriba del perfil buscando la fila.
 */
const EDIT_PARAM = 'editar';
const EDIT_SCHEDULE = 'horario';

const ON_WEB: DoctorCardState = {
  icon: 'public',
  text: 'Los pacientes te ven en la web para reservar',
  on: true,
};
const OFF_WEB: DoctorCardState = {
  icon: 'public_off',
  text: 'No apareces en la web para reservar. Lo activa el administrador.',
  on: false,
};

/** Lleva el elemento arriba de la pantalla, sin animación. */
function scrollToStart(element: HTMLElement | null): void {
  if (typeof element?.scrollIntoView === 'function') {
    element.scrollIntoView({ block: 'start' });
  }
}

/**
 * «Mi perfil» del doctor: quién es, sus datos en filas que se editan en el
 * lugar (`app-doctor-rows`, PATCH /doctors/me), el asistente por WhatsApp y la
 * app en este dispositivo.
 * El correo no se edita (es su acceso) y tampoco si es reservable: eso es del
 * administrador.
 */
@Component({
  selector: 'app-doctor-profile',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DoctorCardComponent,
    DoctorRowsComponent,
    WhatsappAssistantSectionComponent,
    PwaDeviceSectionComponent,
    GuideLinkComponent,
  ],
  templateUrl: './doctor-profile.html',
  styleUrl: '../profile-page.scss',
})
export class DoctorProfileComponent implements OnInit, HasUnsavedChanges {
  private readonly profileService = inject(DoctorProfileService);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly logoutConfirm = inject(LogoutConfirmService);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  private readonly rows = viewChild(DoctorRowsComponent);

  protected readonly loading = signal(true);
  protected readonly loadError = signal(false);
  /** Lo guardado: lo que muestran la tarjeta y las filas. */
  protected readonly profile = signal<DoctorProfile | null>(null);

  /** El nombre de la tarjeta: el guardado y, mientras carga, el de la sesión. */
  protected readonly name = computed(
    () => this.profile()?.displayName ?? this.authService.currentUser()?.displayName ?? '',
  );
  protected readonly webState = computed(() => {
    const profile = this.profile();
    if (!profile) {
      return null;
    }
    return profile.isBookable ? ON_WEB : OFF_WEB;
  });

  protected readonly persist = (changes: UpdateDoctorProfileRequest) =>
    this.profileService.updateMine(changes);

  /** Hay una fila abierta con un borrador distinto de lo guardado: salir pregunta antes (unsavedChangesGuard). */
  hasUnsavedChanges(): boolean {
    return this.rows()?.hasUnsavedChanges() ?? false;
  }

  ngOnInit(): void {
    void this.load();
  }

  protected retry(): void {
    void this.load();
  }

  protected onSaved(updated: DoctorProfile): void {
    const renamed = updated.displayName !== this.profile()?.displayName;
    this.profile.set(updated);
    this.authService.setPhone(updated.phone);
    if (renamed && updated.displayName) {
      // El menú del panel muestra el nombre nuevo sin recargar.
      this.authService.setDisplayName(updated.displayName);
    }
  }

  /** En el celular «Cerrar sesión» está al final del perfil; en escritorio, en el menú lateral. */
  protected async logout(): Promise<void> {
    if (this.hasUnsavedChanges() && !globalThis.confirm(UNSAVED_CHANGES_MESSAGE)) {
      return;
    }
    if (!(await this.logoutConfirm.ask())) {
      return;
    }
    // La fila abierta se descarta aquí: así el guard de la ruta no pregunta
    // de nuevo cuando la sesión ya está cerrada.
    this.rows()?.discard();
    await this.authService.logout();
    await this.router.navigate(['/auth/login']);
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(false);
    try {
      this.profile.set(await firstValueFrom(this.profileService.getMine()));
    } catch {
      this.loadError.set(true);
    } finally {
      this.loading.set(false);
    }
    this.openRequestedRow();
  }

  /**
   * Con `?editar=horario`, cuando el perfil ya cargó: abre esa fila, la trae a
   * la vista y quita el parámetro (sin dejar otra entrada en el historial),
   * así recargar no la vuelve a abrir.
   */
  private openRequestedRow(): void {
    if (this.route.snapshot.queryParamMap.get(EDIT_PARAM) !== EDIT_SCHEDULE || !this.profile()) {
      return;
    }
    // Las filas se dibujan recién ahora: se abren en el render siguiente.
    this.afterRender(() => {
      this.rows()?.open('schedule');
      this.afterRender(() =>
        scrollToStart(this.host.nativeElement.querySelector<HTMLElement>('[data-row="schedule"]')),
      );
    });
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [EDIT_PARAM]: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private afterRender(task: () => void): void {
    afterNextRender(task, { injector: this.injector });
  }
}
