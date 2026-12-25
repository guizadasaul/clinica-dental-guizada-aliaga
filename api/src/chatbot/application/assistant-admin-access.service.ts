import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { User } from '../../auth/domain/User';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import { UserRepository } from '../../auth/domain/UserRepository';
import type { UserRepository as IUserRepository } from '../../auth/domain/UserRepository';

/** GET y PATCH /admin/doctors/:id/assistant-admin-access. */
export interface AssistantAdminAccessStatus {
  /** true si ese doctor le pregunta al asistente también lo del administrador. */
  enabled: boolean;
}

const INACTIVE_DOCTOR =
  'Este doctor está dado de baja: habilítalo antes de darle el permiso';

/**
 * Permiso de administrador en el asistente, visto por el administrador: se lo
 * da o se lo quita a un doctor desde su ficha. Con él, ese doctor le pregunta
 * al asistente también por la clínica entera (reportes, cobros, doctores), en
 * su panel y por su WhatsApp vinculado. No le cambia el rol ni el panel, y
 * por el asistente nada de eso se edita. Al quitarlo, el siguiente mensaje ya
 * no lo recibe: el actor se arma en cada turno desde su fila.
 */
@Injectable()
export class AssistantAdminAccessService {
  private readonly logger = new Logger(AssistantAdminAccessService.name);

  constructor(
    @Inject(UserRepository) private readonly users: IUserRepository,
  ) {}

  async statusOfDoctor(doctorId: string): Promise<AssistantAdminAccessStatus> {
    return { enabled: (await this.doctor(doctorId)).chatAdminAccess };
  }

  async setForDoctor(
    adminId: string,
    doctorId: string,
    enabled: boolean,
  ): Promise<AssistantAdminAccessStatus> {
    const doctor = await this.doctor(doctorId);
    if (enabled && !doctor.isActive) {
      throw new ConflictException(INACTIVE_DOCTOR);
    }
    // El adaptador vuelve a exigir rol y, para darlo, que esté activo: si lo
    // dieron de baja entre la lectura y esta escritura, no se guarda.
    if (!(await this.users.setChatAdminAccess(doctor.id, enabled))) {
      throw new ConflictException(INACTIVE_DOCTOR);
    }
    // Quién lo cambió y a quién, sin nombres ni números.
    this.logger.log(
      JSON.stringify({
        event: 'chat.admin_access',
        admin: adminId,
        doctor: doctor.id,
        enabled,
        ts: new Date().toISOString(),
      }),
    );
    return { enabled };
  }

  private async doctor(id: string): Promise<User> {
    const user = await this.users.findById(id);
    if (user?.role !== UserRole.ODONTOLOGIST) {
      throw new NotFoundException('Doctor no encontrado');
    }
    return user;
  }
}
