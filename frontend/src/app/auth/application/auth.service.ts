import { Injectable, Injector, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../../core/supabase/supabase.client';
import { environment } from '../../../environments/environment';
import type { AuthenticatedUser } from '../models/authenticated-user.model';
import type { BackendUser } from '../models/backend-user.model';
import { mapAuthError } from './auth-error.util';
import { BEFORE_LOGOUT } from './before-logout.token';

function toAuthenticatedUser(user: SupabaseUser): AuthenticatedUser {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  return {
    uid: user.id,
    id: null,
    email: user.email ?? null,
    displayName: (meta['name'] ?? meta['full_name'] ?? null) as string | null,
    photoURL: (meta['picture'] ?? meta['avatar_url'] ?? null) as string | null,
    phone: null,
    phoneShared: false,
    // Supabase lo guarda sin el "+"; si además tiene correo, entra con el correo.
    loginPhone: user.phone && !user.email ? `+${user.phone.replace(/^\+/, '')}` : null,
    role: null,
  };
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly supabase = inject(SUPABASE_CLIENT);
  private readonly http = inject(HttpClient);
  private readonly injector = inject(Injector);

  readonly currentUser = signal<AuthenticatedUser | null>(null);

  /**
   * Se resuelve cuando Supabase termina de restaurar (o descartar) la sesión
   * persistida al arrancar la app. El guard debe esperar esta promesa antes de
   * decidir, para no redirigir a login por la condición de carrera del reload.
   */
  readonly authReady: Promise<void>;

  // Sesión de recuperación de contraseña sin terminar (ver PASSWORD_RECOVERY
  // más abajo). Persistido en localStorage — no en un campo de instancia —
  // porque debe sobrevivir a un reload: si no, recargar /auth/reset-password
  // antes de enviar el formulario hace que Supabase restaure la misma sesión
  // vía INITIAL_SESSION en vez de PASSWORD_RECOVERY, y sin este marcador el
  // fallthrough de abajo la promovería a currentUser sin que el usuario haya
  // definido una contraseña nueva. Ver CLI-42.
  private static readonly RECOVERY_MARKER_KEY = 'cga-recovery-pending';
  // Alineado al vencimiento por defecto del link/JWT de recuperación de
  // Supabase (1h) — un marcador más viejo que esto se considera abandonado.
  private static readonly RECOVERY_MARKER_MAX_AGE_MS = 60 * 60 * 1000;

  private settled = false;
  private resolveReady!: () => void;
  private syncedUserId: string | null = null;
  // Promesa del sync en curso (o recién terminado) para syncedUserId. Supabase
  // dispara varios eventos (ej. SIGNED_IN + INITIAL_SESSION + SIGNED_IN) para
  // un mismo login, separados por apenas 1-2ms — el segundo evento ve
  // syncedUserId ya seteado (por el primero, de forma síncrona) y, sin esto,
  // resolvía authReady de una sin esperar a que el sync programado por el
  // primer evento (via setTimeout) siquiera arrancara. El guard terminaba
  // leyendo currentUser().role todavía en null. Ver CLI-23.
  private pendingSync: Promise<void> | null = null;

  constructor() {
    this.authReady = new Promise<void>((resolve) => {
      this.resolveReady = resolve;
    });

    // Callback intencionalmente NO async: onAuthStateChange awaitea este
    // callback dentro de un lock de auth-js. Cualquier llamada async a
    // supabase.auth.* desde acá (incluida vía el interceptor) genera un
    // await circular que cuelga la app sin ningún error en consola.
    this.supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        // Sesión de recuperación del link de "olvidé mi contraseña": es una
        // sesión válida a nivel de Supabase, pero NO se trata como login
        // normal — si seteáramos currentUser acá, authGuard dejaría pasar a
        // alguien que todavía no definió su nueva contraseña. La pantalla
        // reset-password valida esta sesión por su cuenta.
        if (session) {
          this.markRecoveryPending(session.user.id);
        }
        this.settleReady();
        return;
      }

      if (!session) {
        this.currentUser.set(null);
        this.syncedUserId = null;
        this.pendingSync = null;
        this.settleReady();
        return;
      }

      // Sesión de recuperación restaurada por Supabase (reload o volver a
      // /auth/reset-password sin haber enviado el formulario): el evento acá
      // ya no es PASSWORD_RECOVERY, así que sin este chequeo caería en el
      // fallthrough de más abajo y se promovería a login real. Vale para
      // cualquier evento, SIGNED_IN incluido: Supabase también lo emite al
      // restaurar una sesión guardada en una recarga (antes se lo excluía y,
      // verificado en vivo en CLI-243, recargar con el link de recuperación
      // dejaba entrar al portal sin cambiar la contraseña). Un login de verdad
      // borra la marca antes de autenticar (clearRecoveryPending en cada
      // método de login), así que ese sí entra.
      if (this.isRecoveryPending(session.user.id)) {
        this.settleReady();
        return;
      }

      if (this.syncedUserId === session.user.id) {
        // Mismo usuario ya sincronizado o en proceso (TOKEN_REFRESHED, un
        // evento duplicado del propio login, o el interceptor reemitiendo el
        // estado vía getSession() en cada request HTTP): no pisar currentUser
        // con un reset a role:null. Si todavía hay un sync en vuelo, esperarlo
        // antes de resolver authReady en vez de resolverla de una.
        if (this.pendingSync) {
          void this.pendingSync.then(() => this.settleReady());
        } else {
          this.settleReady();
        }
        return;
      }

      this.currentUser.set(toAuthenticatedUser(session.user));
      this.syncedUserId = session.user.id;
      this.pendingSync = new Promise<void>((resolve) => {
        setTimeout(() => {
          void this.syncWithBackend().finally(resolve);
        }, 0);
      });
      void this.pendingSync.then(() => this.settleReady());
    });
  }

  async loginWithGoogle(): Promise<void> {
    // Un login explícito deja atrás cualquier recuperación a medias (CLI-243).
    this.clearRecoveryPending();
    const { error } = await this.supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
    if (error) {
      throw error;
    }
    // En éxito el browser navega a Google; nada después de esta línea corre.
  }

  /**
   * Alta por correo + contraseña (CLI-242). La crea el backend, que además
   * canjea la invitación en el mismo momento y manda el correo de
   * confirmación por Resend. Antes era un signUp desde acá: Supabase no
   * mandaba su correo y, con la invitación de 5 minutos canjeada recién al
   * confirmar, la cuenta podía quedar sin ficha.
   */
  async registerWithEmail(email: string, password: string, inviteToken: string): Promise<void> {
    await firstValueFrom(
      this.http.post<void>(`${environment.backendUrl}/auth/register/email`, {
        email,
        password,
        inviteToken,
      }),
    );
  }

  /** Reenvía el correo de confirmación; nunca revela si el correo existe. */
  async resendEmailConfirmation(email: string): Promise<void> {
    await firstValueFrom(
      this.http.post<void>(`${environment.backendUrl}/auth/register/email/resend`, { email }),
    );
  }

  /**
   * Confirma el correo con el link que mandó el backend (CLI-242). Usa el
   * token_hash, no el flujo PKCE: funciona aunque el link se abra en otro
   * navegador o desde la app de correo del celular. Deja la sesión iniciada.
   */
  async confirmEmail(tokenHash: string): Promise<void> {
    // Un login explícito deja atrás cualquier recuperación a medias (CLI-243).
    this.clearRecoveryPending();
    const { error } = await this.supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: 'signup',
    });
    if (error) {
      throw new Error(mapAuthError(error, 'El enlace de confirmación venció o ya se usó.'));
    }
  }

  async loginWithPassword(email: string, password: string): Promise<void> {
    // Un login explícito deja atrás cualquier recuperación a medias (CLI-243).
    this.clearRecoveryPending();
    const { error } = await this.supabase.auth.signInWithPassword({ email, password });
    if (error) {
      throw new Error(mapAuthError(error, 'No se pudo iniciar sesión.'));
    }
    // onAuthStateChange('SIGNED_IN') ya corrió de forma síncrona antes de que
    // signInWithPassword resuelva, así que currentUser() ya está seteado acá.
  }

  /**
   * El teléfono queda habilitado como credencial cuando el doctor lo carga o
   * edita en la ficha del paciente (el backend lo confirma vía Admin API de
   * Supabase en ese momento) — acá no hay auto-registro ni verificación por
   * SMS, solo login para una cuenta que ya lo tiene confirmado.
   */
  async loginWithPhone(phone: string, password: string): Promise<void> {
    // Un login explícito deja atrás cualquier recuperación a medias (CLI-243).
    this.clearRecoveryPending();
    const { error } = await this.supabase.auth.signInWithPassword({ phone, password });
    if (error) {
      throw new Error(mapAuthError(error, 'No se pudo iniciar sesión.'));
    }
  }

  /**
   * Registro por teléfono (CLI-27): la cuenta se crea en el backend (única
   * forma de confirmar el teléfono sin SMS es vía Admin API, que requiere el
   * service_role key — no puede hacerse client-side como el signUp por
   * email). El backend solo la crea con una invitación vigente, así que el
   * token viaja en el mismo request. Solo crea la cuenta: el login lo hace
   * quien llama con loginWithPhone, para distinguir "no se creó" de "se creó
   * pero no pudo entrar" y no perder la invitación en el segundo caso (CLI-241).
   */
  async registerWithPhone(phone: string, password: string, inviteToken: string): Promise<void> {
    await firstValueFrom(
      this.http.post<void>(`${environment.backendUrl}/auth/register/phone`, {
        phone,
        password,
        inviteToken,
      }),
    );
  }

  /**
   * "Olvidé mi contraseña" (CLI-243): el link lo arma y lo manda el backend
   * por Resend. Antes se pedía a Supabase, que no mandaba el correo, y el
   * error se tragaba. El backend responde igual exista o no la cuenta; acá
   * solo puede fallar por red o por demasiados pedidos, y eso sí se muestra.
   */
  async requestPasswordReset(email: string): Promise<void> {
    await firstValueFrom(
      this.http.post<void>(`${environment.backendUrl}/auth/password/recover`, { email }),
    );
  }

  /**
   * Abre la sesión de recuperación con el link del correo (CLI-243), por
   * token_hash y no por PKCE: funciona en cualquier navegador. Supabase emite
   * PASSWORD_RECOVERY, así que la sesión queda marcada como recuperación y
   * no entra al portal hasta definir la contraseña.
   */
  async verifyRecoveryLink(tokenHash: string): Promise<void> {
    const { error } = await this.supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: 'recovery',
    });
    if (error) {
      throw new Error(mapAuthError(error, 'El enlace venció o ya se usó.'));
    }
  }

  async hasRecoverySession(): Promise<boolean> {
    const { data } = await this.supabase.auth.getSession();
    if (!data.session) {
      return false;
    }
    // No alcanza con "existe una sesión": un usuario ya logueado que navegue
    // directo a /auth/reset-password también tendría sesión. Solo es válida
    // si vino del branch PASSWORD_RECOVERY y todavía no se consumió.
    return this.isRecoveryPending(data.session.user.id);
  }

  async updatePassword(newPassword: string): Promise<void> {
    const { error } = await this.supabase.auth.updateUser({ password: newPassword });
    if (error) {
      throw new Error(mapAuthError(error, 'No se pudo actualizar la contraseña.'));
    }
    this.clearRecoveryPending();
  }

  async logout(): Promise<void> {
    // Las tareas previas se piden recién ahora (y no en el constructor): pueden
    // depender de servicios que a su vez usan AuthService.
    const beforeLogout = this.injector.get(BEFORE_LOGOUT, []);
    await Promise.all(beforeLogout.map((task) => task().catch(() => undefined)));
    // scope 'global' explícito: además de cerrar esta sesión, invalida el
    // refresh token del usuario en TODOS sus dispositivos. reset-password.ts
    // llama a logout() justo después de updatePassword() — esto es lo que
    // cierra sesiones activas en otros dispositivos tras un cambio de
    // contraseña (CLI-42), en vez de depender del default implícito del SDK.
    await this.supabase.auth.signOut({ scope: 'global' });
    this.currentUser.set(null);
    this.clearRecoveryPending();
  }

  /**
   * Espera el sync en curso, si hay uno. Distinto de authReady (que resuelve
   * UNA sola vez, al arrancar la app): si el usuario ya tenía la app abierta
   * y recién ahora hace login/registro, authReady ya está resuelta desde
   * hace rato — awaitearla no espera nada. Cualquier código que loguea o
   * registra y enseguida navega a una ruta gateada por ficha (CLI-23) debe
   * esperar esto primero, o el guard puede leer currentUser().role todavía
   * en null y mandar a alguien con ficha real a la landing por error.
   */
  async waitForSync(): Promise<void> {
    if (this.pendingSync) {
      await this.pendingSync;
    }
  }

  /**
   * El doctor cambió su nombre público en "Mi perfil": el menú lo muestra al
   * momento, sin esperar al próximo /auth/sync. Sin sesión no hace nada.
   */
  setDisplayName(displayName: string): void {
    this.currentUser.update((user) => (user ? { ...user, displayName } : null));
  }

  /**
   * Cambió su teléfono en «Mis datos», en «Mi perfil» o en la guía: el
   * recordatorio de Inicio se entera al momento. Un número recién guardado es
   * solo suyo (la API rechaza los de otra ficha).
   */
  setPhone(phone: string | null): void {
    this.currentUser.update((user) =>
      user ? { ...user, phone, phoneShared: user.phoneShared && user.phone === phone } : null,
    );
  }

  /**
   * La guía de primeros pasos se abre sola una vez. Se anota aquí antes de
   * avisar a la API, para que Inicio no vuelva a mandar a la guía; si el aviso
   * falla, se le abre de nuevo la próxima vez que entre.
   */
  async markGuideSeen(): Promise<void> {
    if (this.currentUser()?.guideSeenAt !== null) {
      return;
    }
    const guideSeenAt = new Date().toISOString();
    this.currentUser.update((user) => (user ? { ...user, guideSeenAt } : null));
    try {
      await firstValueFrom(this.http.post<void>(`${environment.backendUrl}/auth/me/guide-seen`, {}));
    } catch {
      // Sin conexión: no vale la pena interrumpir la guía por esto.
    }
  }

  private async syncWithBackend(): Promise<void> {
    // localStorage, no sessionStorage: si el token de invitación se guarda acá
    // y el usuario confirma el registro por correo desde un link que abre una
    // pestaña nueva (el caso común), sessionStorage de esa pestaña arranca
    // vacío — localStorage es compartido entre pestañas del mismo origen.
    const inviteToken = localStorage.getItem('pendingInviteToken');
    try {
      const user = await firstValueFrom(
        this.http.post<BackendUser>(
          `${environment.backendUrl}/auth/sync`,
          inviteToken ? { inviteToken } : {},
        ),
      );
      this.applyBackendUser(user);
    } catch (error) {
      // 403: la cuenta fue dada de baja (un paciente eliminado, CLI-184): no
      // hay nada que reintentar, se cierra la sesión y no queda ningún rol.
      if ((error as { status?: number })?.status === 403) {
        await this.supabase.auth.signOut();
        this.currentUser.set(null);
        return;
      }
      // El POST falló (blip transitorio, backend reiniciando, etc.) — antes
      // de resignarse a role: null, probar una lectura simple. Si el usuario
      // ya tenía una fila de un sync anterior (ej. un doctor recurrente), esto
      // evita que patientProfileGuard lo expulse a la landing por un error de
      // red puntual en vez de por no tener cuenta de verdad.
      try {
        const user = await firstValueFrom(
          this.http.get<BackendUser>(`${environment.backendUrl}/auth/me`),
        );
        this.applyBackendUser(user);
      } catch {
        // role queda null — usuario genuinamente nuevo sin fila todavía, o el
        // backend sigue caído. El guard de ficha lo manda a la landing.
      }
    } finally {
      if (inviteToken) {
        localStorage.removeItem('pendingInviteToken');
      }
    }
  }

  private applyBackendUser(user: BackendUser): void {
    this.currentUser.update((u) =>
      u
        ? {
            ...u,
            id: user.id,
            role: user.role,
            photoURL: user.photoUrl ?? u.photoURL,
            displayName: user.displayName ?? u.displayName,
            email: user.email ?? u.email,
            phone: user.phone,
            phoneShared: user.phoneShared ?? false,
            guideSeenAt: user.guideSeenAt,
          }
        : null,
    );
  }

  private settleReady(): void {
    if (!this.settled) {
      this.settled = true;
      this.resolveReady();
    }
  }

  private markRecoveryPending(userId: string): void {
    localStorage.setItem(
      AuthService.RECOVERY_MARKER_KEY,
      JSON.stringify({ userId, setAt: Date.now() }),
    );
  }

  private isRecoveryPending(userId: string): boolean {
    const raw = localStorage.getItem(AuthService.RECOVERY_MARKER_KEY);
    if (!raw) {
      return false;
    }
    try {
      const marker = JSON.parse(raw) as { userId: string; setAt: number };
      if (marker.userId !== userId) {
        return false;
      }
      if (Date.now() - marker.setAt > AuthService.RECOVERY_MARKER_MAX_AGE_MS) {
        this.clearRecoveryPending();
        return false;
      }
      return true;
    } catch {
      this.clearRecoveryPending();
      return false;
    }
  }

  private clearRecoveryPending(): void {
    localStorage.removeItem(AuthService.RECOVERY_MARKER_KEY);
  }
}
