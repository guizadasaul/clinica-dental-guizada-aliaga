import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { User } from '../../auth/domain/User';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import { UserRepository } from '../../auth/domain/UserRepository';
import type { UserRepository as IUserRepository } from '../../auth/domain/UserRepository';
import { ChannelLinkingService } from './channel-linking.service';
import type { WhatsappAssistantStatus } from './channel-linking.service';

/**
 * El asistente por WhatsApp de un doctor, visto por el administrador: lo
 * consulta, lo desactiva y lo vuelve a activar. Es solo ese canal: en su
 * panel el doctor lo sigue usando. Al desactivar se pierde el número
 * vinculado, así un teléfono perdido no recupera el acceso solo: si se lo
 * vuelven a activar, el doctor vincula de nuevo desde «Mi perfil».
 */
@Injectable()
export class WhatsappAccessService {
  private readonly logger = new Logger(WhatsappAccessService.name);

  constructor(
    @Inject(UserRepository) private readonly users: IUserRepository,
    private readonly linking: ChannelLinkingService,
  ) {}

  async statusOfDoctor(doctorId: string): Promise<WhatsappAssistantStatus> {
    return this.linking.whatsappStatus(await this.doctor(doctorId));
  }

  async setForDoctor(
    adminId: string,
    doctorId: string,
    enabled: boolean,
  ): Promise<WhatsappAssistantStatus> {
    const doctor = await this.doctor(doctorId);
    await this.linking.setWhatsappAccess(doctor.id, enabled);
    // Quién lo cambió y a quién, sin nombres ni números.
    this.logger.log(
      JSON.stringify({
        event: 'chat.whatsapp_access',
        admin: adminId,
        doctor: doctor.id,
        enabled,
        ts: new Date().toISOString(),
      }),
    );
    return this.linking.whatsappStatus({
      id: doctor.id,
      chatWhatsappEnabled: enabled,
    });
  }

  private async doctor(id: string): Promise<User> {
    const user = await this.users.findById(id);
    if (user?.role !== UserRole.ODONTOLOGIST) {
      throw new NotFoundException('Doctor no encontrado');
    }
    return user;
  }
}
