import { UserRole } from './value-objects/UserRole';

export class User {
  constructor(
    readonly id: string,
    readonly authUserId: string | null,
    readonly email: string | null,
    readonly role: UserRole,
    readonly displayName: string | null,
    readonly phone: string | null,
    readonly photoUrl: string | null,
    readonly isActive: boolean,
    readonly createdAt: Date,
    readonly updatedAt: Date,
    /**
     * El número está en más de una ficha desde antes de que fuera único: hasta
     * que la clínica lo deje solo en la de su dueño, no sirve para reconocerlo.
     */
    readonly phoneShared: boolean = false,
    /** Cuándo vio la guía de primeros pasos; null si todavía no se le abrió. */
    readonly guideSeenAt: Date | null = null,
    /**
     * false si el administrador le desactivó el asistente por WhatsApp. Es
     * solo ese canal: en su panel lo sigue usando.
     */
    readonly chatWhatsappEnabled: boolean = true,
    /**
     * Permiso de administrador en el asistente: se lo da el administrador a
     * un doctor desde su ficha. No cambia su rol ni lo que ve en su panel.
     */
    readonly chatAdminAccess: boolean = false,
  ) {}
}
