import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { fromEvent } from 'rxjs';
import { loginRedirect, panelUrl } from '../../../core/navigation/return-url';
import { AuthService } from '../../application/auth.service';

/** Con la sesión abierta pero la API sin responder, cada cuánto se vuelve a probar. */
export const HOLD_RETRY_MS = 15_000;

/**
 * Se abrió la app sin señal: la sesión sigue guardada, pero no se puede entrar
 * al panel. Antes aparecía el inicio de sesión, y la persona creía que la
 * habían sacado. Al volver la conexión entra sola a donde iba.
 */
@Component({
  selector: 'app-session-hold',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './session-hold.html',
  styleUrl: './session-hold.scss',
})
export class SessionHoldComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly returnUrl =
    panelUrl(inject(ActivatedRoute).snapshot.queryParamMap.get('returnUrl')) ?? '/dashboard';

  protected readonly retrying = signal(false);
  protected readonly stillOffline = signal(false);

  constructor() {
    // Supabase reintenta por su cuenta: cuando logra abrir la sesión, se entra.
    effect(() => {
      if (this.auth.currentUser()) {
        untracked(() => void this.enterWhenKnown());
      }
    });
    fromEvent(globalThis, 'online')
      .pipe(takeUntilDestroyed())
      .subscribe(() => void this.retry());
    const timer = setInterval(() => {
      if (this.auth.currentUser()) {
        void this.retry();
      }
    }, HOLD_RETRY_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  ngOnInit(): void {
    void this.enterWhenKnown();
  }

  protected async retry(): Promise<void> {
    if (this.retrying()) {
      return;
    }
    this.retrying.set(true);
    this.stillOffline.set(false);
    if (this.auth.currentUser()) {
      await this.auth.retrySync();
      if (await this.enter()) {
        return;
      }
    } else if (await this.auth.canReachServer()) {
      // Supabase recuerda el intento fallido un minuto: abrir la página de
      // nuevo es la forma de que pruebe ahora.
      this.openFresh(this.returnUrl);
      return;
    }
    this.retrying.set(false);
    this.stillOffline.set(true);
  }

  protected openFresh(url: string): void {
    globalThis.location.assign(url);
  }

  private async enterWhenKnown(): Promise<void> {
    await this.auth.authReady;
    await this.auth.waitForSync();
    await this.enter();
  }

  /** Entra a donde iba, o al inicio de sesión si ya no hay sesión. false: sigue sin conexión. */
  private async enter(): Promise<boolean> {
    if (this.auth.currentUser() && !this.auth.unreachable()) {
      return this.router.navigateByUrl(this.returnUrl, { replaceUrl: true });
    }
    if (!this.auth.hasSavedSession()) {
      return this.router.navigateByUrl(loginRedirect(this.router, this.returnUrl), {
        replaceUrl: true,
      });
    }
    return false;
  }
}
