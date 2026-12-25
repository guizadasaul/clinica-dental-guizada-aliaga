import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnInit,
  computed,
  effect,
  inject,
  input,
  untracked,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../../auth/application/auth.service';
import { ToastService } from '../../../../shared/services/toast.service';
import { PushNotificationsService } from '../../../pwa/services/push-notifications.service';
import { PwaInstallService } from '../../../pwa/services/pwa-install.service';
import { GUIDE_PLACE, GUIDE_STEPS, hasGuide, type GuideStepId } from '../../guide.model';
import { GuideAppStepComponent } from '../guide-app-step/guide-app-step';
import { GuidePanelStepComponent } from '../guide-panel-step/guide-panel-step';
import { GuidePhoneStepComponent } from '../guide-phone-step/guide-phone-step';
import { GuidePushStepComponent } from '../guide-push-step/guide-push-step';

/**
 * Guía de uso (/dashboard/guia): tu teléfono, tu panel, la app y los avisos.
 * Se abre sola la primera vez (guideGuard) y después queda en «Mi perfil»,
 * «Mis datos» y el menú de la cuenta. Los pasos van en la dirección
 * (`?paso=`): se hacen en cualquier orden, se saltan y Atrás vuelve al
 * anterior. Abrirla ya cuenta como vista, aunque se deje a la mitad.
 */
@Component({
  selector: 'app-guide-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    GuidePhoneStepComponent,
    GuidePanelStepComponent,
    GuideAppStepComponent,
    GuidePushStepComponent,
  ],
  templateUrl: './guide-page.html',
  styleUrl: './guide-page.scss',
})
export class GuidePageComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly install = inject(PwaInstallService);
  private readonly push = inject(PushNotificationsService);

  /** ?paso=: el paso abierto. */
  readonly paso = input<string>();

  private readonly user = this.auth.currentUser;
  protected readonly role = computed(() => {
    const role = this.user()?.role;
    return hasGuide(role) ? role : null;
  });

  /** Se decide al entrar: guardar el teléfono no cambia de título ni de paso. */
  protected readonly firstTime = this.user()?.guideSeenAt === null;
  private readonly startStep: GuideStepId = !this.firstTime && this.user()?.phone ? 'panel' : 'telefono';

  protected readonly current = computed<GuideStepId>(
    () => GUIDE_STEPS.find((step) => step.id === this.paso())?.id ?? this.startStep,
  );
  private readonly index = computed(() => GUIDE_STEPS.findIndex((step) => step.id === this.current()));
  protected readonly previous = computed(() => GUIDE_STEPS[this.index() - 1] ?? null);
  protected readonly next = computed(() => GUIDE_STEPS[this.index() + 1] ?? null);

  /** Los pasos con su marca de hecho. «Tu panel» es para leer: no tiene. */
  protected readonly steps = computed(() => {
    const done: Partial<Record<GuideStepId, boolean>> = {
      telefono: !!this.user()?.phone && !this.user()?.phoneShared,
      app: this.install.isStandalone(),
      avisos: this.push.status() === 'on',
    };
    return GUIDE_STEPS.map((step) => ({ ...step, done: done[step.id] ?? false }));
  });

  /** Un solo botón naranja a la vista: si el paso tiene el suyo, «Siguiente» va blanco. */
  protected readonly nextIsMain = computed(() => {
    switch (this.current()) {
      case 'telefono':
        return false;
      case 'app':
        return this.install.isStandalone() || !this.install.canPromptInstall();
      case 'avisos':
        return this.push.status() !== 'off';
      default:
        return true;
    }
  });

  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');

  constructor() {
    // Al cambiar de paso, arriba y con el foco en lo nuevo; al abrir la guía, no.
    let opened = false;
    effect(() => {
      this.current();
      if (opened) {
        untracked(() => this.body().nativeElement.focus({ preventScroll: true }));
        globalThis.scrollTo?.({ top: 0 });
      }
      opened = true;
    });
  }

  ngOnInit(): void {
    void this.auth.markGuideSeen();
  }

  protected goTo(step: GuideStepId): void {
    void this.router.navigate([], { queryParams: { paso: step } });
  }

  protected onPhoneDone(): void {
    this.goTo('panel');
  }

  /** «Más tarde» o «Terminar»: a Inicio, diciendo dónde quedó la guía. */
  protected async leave(): Promise<void> {
    const role = this.role();
    if (this.firstTime && role) {
      this.toasts.show(`Puedes volver a la guía cuando quieras: está en ${GUIDE_PLACE[role]}.`);
    }
    await this.router.navigate(['/dashboard']);
  }
}
