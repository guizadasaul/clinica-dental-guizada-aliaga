import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../../../auth/application/auth.service';
import { PwaDeviceSectionComponent } from '../../../pwa/components/pwa-device-section/pwa-device-section';
import { LogoutConfirmService } from '../../../pwa/services/logout-confirm.service';
import { DoctorCardComponent } from '../../../settings/components/doctor-card/doctor-card';
import { WhatsappAssistantSectionComponent } from '../../../settings/components/whatsapp-assistant-section/whatsapp-assistant-section';

/**
 * «Mi perfil» del administrador, con la misma forma que el del doctor: quién
 * es, con qué correo entra, el asistente por WhatsApp y, en el celular, la
 * app en este dispositivo y «Cerrar sesión». El administrador no tiene ficha
 * de doctor: sus datos salen de la sesión.
 */
@Component({
  selector: 'app-admin-profile',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DoctorCardComponent, PwaDeviceSectionComponent, WhatsappAssistantSectionComponent],
  templateUrl: './admin-profile.html',
  styleUrls: ['../../../settings/components/profile-page.scss', './admin-profile.scss'],
})
export class AdminProfileComponent {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly logoutConfirm = inject(LogoutConfirmService);

  protected readonly name = computed(() => this.authService.currentUser()?.displayName ?? '');
  protected readonly email = computed(() => this.authService.currentUser()?.email ?? null);

  /** En el celular «Cerrar sesión» está al final del perfil; en escritorio, en el menú lateral. */
  protected async logout(): Promise<void> {
    if (!(await this.logoutConfirm.ask())) {
      return;
    }
    await this.authService.logout();
    await this.router.navigate(['/auth/login']);
  }
}
