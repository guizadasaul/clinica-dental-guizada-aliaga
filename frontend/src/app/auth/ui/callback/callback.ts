import { Component, ChangeDetectionStrategy, signal, inject, OnInit } from '@angular/core';
import { RouterLink, Router, ActivatedRoute } from '@angular/router';
import { RETURN_URL_KEY, panelUrl } from '../../../core/navigation/return-url';
import { AuthService, PENDING_INVITE_KEY } from '../../application/auth.service';

@Component({
  selector: 'app-callback',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  templateUrl: './callback.html',
  styleUrl: './callback.scss',
})
export class CallbackComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly errorMessage = signal<string | null>(null);
  /** Venía de un link de registro y Google no lo dejó pasar: vuelve a él, no al inicio de sesión. */
  protected readonly inviteToken = signal<string | null>(null);

  ngOnInit(): void {
    void this.completeLogin();
  }

  /** Espera a que Supabase procese la sesión del redirect y lleva al dashboard o de vuelta al login. */
  private async completeLogin(): Promise<void> {
    const params = this.route.snapshot.queryParamMap;
    const returnUrl = panelUrl(sessionStorage.getItem(RETURN_URL_KEY));
    sessionStorage.removeItem(RETURN_URL_KEY);
    if (params.get('error') || params.get('error_description')) {
      this.inviteToken.set(localStorage.getItem(PENDING_INVITE_KEY));
      localStorage.removeItem(PENDING_INVITE_KEY);
      this.errorMessage.set('No se pudo iniciar sesión con Google. Intenta nuevamente.');
      return;
    }

    await this.auth.authReady;

    // Esa cuenta de Google ya es de otra persona: de vuelta al registro, que
    // explica qué pasó y deja elegir otra.
    const conflict = this.auth.inviteConflict();
    if (conflict) {
      await this.router.navigate(['/registro', conflict.token], { replaceUrl: true });
      return;
    }

    const target = this.auth.currentUser() ? (returnUrl ?? '/dashboard') : '/auth/login';
    await this.router.navigateByUrl(target, { replaceUrl: true });
  }
}
