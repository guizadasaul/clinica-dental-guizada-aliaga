import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Location } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { UNSAVED_CHANGES_MESSAGE, type HasUnsavedChanges } from '../../../../core/guards/unsaved-changes.guard';
import { ToastService } from '../../../../shared/services/toast.service';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { initialsOf } from '../../../../shared/utils/initials.util';
import { formatPhone } from '../../../../shared/validation/phone.validator';
import type { InviteChannel } from '../../../patient-invites/services/patient-invites.service';
import type { AdminDoctorDetail, AdminDoctorSummary } from '../../models/admin-doctor.model';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { DOCTOR_STATUS_LABEL, doctorStatus } from '../../utils/doctor-status';
import { AdminDoctorFileComponent, type DoctorFileTab } from '../admin-doctor-file/admin-doctor-file';
import { AdminDoctorFormComponent } from '../admin-doctor-form/admin-doctor-form';
import { DoctorDraft } from '../admin-doctor-form/doctor-draft';
import { AdminDoctorInvitePanelComponent } from '../admin-doctor-invite-panel/admin-doctor-invite-panel';

type Screen = 'list' | 'create' | 'file' | 'invite';

/** ?vista= de la URL: qué pantalla de Doctores está abierta (sin vista, la lista). */
const SCREEN_PARAM: Readonly<Record<Exclude<Screen, 'list'>, string>> = {
  create: 'nuevo',
  file: 'editar',
  invite: 'invitar',
};
/** La agenda de un doctor se mudó a «Agenda»: los enlaces guardados siguen sirviendo. */
const OLD_AGENDA_PARAM = 'agenda';

const SENT_MESSAGE: Readonly<Record<InviteChannel, string>> = {
  email: 'Invitación enviada por correo.',
  whatsapp: 'Se abrió WhatsApp con el mensaje listo para enviar.',
};

function screenOf(vista: string | undefined, doctorId: string | undefined): Screen {
  const entry = Object.entries(SCREEN_PARAM).find(([, param]) => param === vista);
  const screen = (entry?.[0] as Screen | undefined) ?? 'list';
  return screen === 'create' || doctorId ? screen : 'list';
}

/**
 * «Doctores» del administrador: la lista y, desde ella, la ficha de cada uno,
 * el alta y la invitación. La pantalla abierta y el doctor van en la URL
 * (?vista=editar&doctor=…): Atrás vuelve a la lista y recargar deja donde
 * estabas.
 */
@Component({
  selector: 'app-admin-doctors',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    PageHeaderComponent,
    AdminDoctorFileComponent,
    AdminDoctorFormComponent,
    AdminDoctorInvitePanelComponent,
  ],
  templateUrl: './admin-doctors.html',
  styleUrl: './admin-doctors.scss',
})
export class AdminDoctorsComponent implements OnInit, HasUnsavedChanges {
  private readonly adminDoctorsService = inject(AdminDoctorsService);
  private readonly toasts = inject(ToastService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  readonly vista = input<string | undefined>(undefined);
  readonly doctor = input<string | undefined>(undefined);
  /** ?pestana=pacientes: la otra pestaña de la ficha. */
  readonly pestana = input<string | undefined>(undefined);

  protected readonly screen = computed<Screen>(() => screenOf(this.vista(), this.doctor()));
  protected readonly fileTab = computed<DoctorFileTab>(() =>
    this.pestana() === 'pacientes' ? 'patients' : 'data',
  );

  /** null mientras carga. */
  protected readonly doctors = signal<AdminDoctorSummary[] | null>(null);
  protected readonly loadFailed = signal(false);
  protected readonly subtitle = computed(() => {
    const count = this.doctors()?.length;
    if (count === undefined) {
      return null;
    }
    return `${count} ${count === 1 ? 'doctor' : 'doctores'}`;
  });
  protected readonly inviting = computed(() => this.doctors()?.find((d) => d.id === this.doctor()) ?? null);

  /** Lo escrito en «Nuevo doctor»; al salir de esa pantalla se descarta (antes pregunta la guarda). */
  protected readonly draft = new DoctorDraft();
  private readonly file = viewChild(AdminDoctorFileComponent);

  /** Se abrió desde la lista: volver es Atrás en el historial. */
  private openedHere = false;
  private lastScreen: Screen | null = null;

  protected readonly statusOf = doctorStatus;
  protected readonly statusLabel = DOCTOR_STATUS_LABEL;
  protected readonly initialsOf = initialsOf;
  protected readonly formatPhone = formatPhone;

  constructor() {
    effect(() => {
      const screen = this.screen();
      const oldAgenda = this.vista() === OLD_AGENDA_PARAM;
      untracked(() => {
        if (oldAgenda) {
          void this.router.navigate(['/dashboard/agenda'], {
            queryParams: { doctor: this.doctor() ?? null },
            replaceUrl: true,
          });
          return;
        }
        if (this.lastScreen === 'create' && screen !== 'create') {
          this.draft.reset();
        }
        this.openedHere = screen !== 'list' && (this.openedHere || this.lastScreen === 'list');
        this.lastScreen = screen;
      });
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  hasUnsavedChanges(): boolean {
    switch (this.screen()) {
      case 'create':
        return this.draft.dirty();
      case 'file':
        return this.file()?.hasUnsavedChanges() ?? false;
      default:
        return false;
    }
  }

  protected async load(): Promise<void> {
    this.loadFailed.set(false);
    try {
      this.doctors.set(await firstValueFrom(this.adminDoctorsService.getAll()));
    } catch {
      this.loadFailed.set(true);
    }
  }

  /** «Volver a doctores»: Atrás si se vino de la lista; si se entró directo, la lista. */
  protected backToList(): void {
    if (this.openedHere) {
      this.location.back();
      return;
    }
    void this.router.navigate([], { queryParams: {}, replaceUrl: true });
  }

  protected closeForm(): void {
    if (this.draft.dirty() && !globalThis.confirm(UNSAVED_CHANGES_MESSAGE)) {
      return;
    }
    this.draft.reset();
    this.backToList();
  }

  /** El doctor quedó pendiente de registro: lo que sigue es mandarle la invitación. */
  protected async onCreated(doctor: AdminDoctorDetail): Promise<void> {
    this.draft.reset();
    this.doctors.update((list) => [...(list ?? []), doctor]);
    await this.goTo('invite', doctor.id);
    void this.load();
  }

  protected onChanged(doctor: AdminDoctorDetail): void {
    this.doctors.update((list) => list?.map((d) => (d.id === doctor.id ? doctor : d)) ?? null);
  }

  protected onInviteSent(channel: InviteChannel): void {
    this.toasts.show(SENT_MESSAGE[channel]);
    this.backToList();
  }

  protected showTab(tab: DoctorFileTab): void {
    void this.router.navigate([], {
      queryParams: { pestana: tab === 'patients' ? 'pacientes' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Entre pantallas se reemplaza la entrada: Atrás vuelve siempre a la lista. */
  protected goTo(screen: Exclude<Screen, 'list'>, doctorId: string): Promise<boolean> {
    return this.router.navigate([], {
      queryParams: { vista: SCREEN_PARAM[screen], doctor: doctorId },
      replaceUrl: true,
    });
  }
}
