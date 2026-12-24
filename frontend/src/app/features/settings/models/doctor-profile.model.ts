import type { ScheduleBlock } from '../../../shared/utils/schedule-blocks.util';

/** GET/PATCH /doctors/me — el perfil del propio doctor (CLI-191). */
export interface DoctorProfile {
  id: string;
  /** Nombre público (con "Dr./Dra."), el que ve el paciente al reservar. */
  displayName: string | null;
  firstName: string | null;
  lastNamePaternal: string | null;
  lastNameMaternal: string | null;
  email: string | null;
  phone: string | null;
  specialty: string | null;
  /** Foto pública (la que ve el paciente al reservar); el doctor no la edita desde su perfil. */
  photoUrl: string | null;
  /** ¿Los pacientes pueden reservar con él en la web? Lo decide el administrador. */
  isBookable: boolean;
  bio: string | null;
  /** Color en la agenda común, "#rrggbb". */
  color: string;
  scheduleBlocks: ScheduleBlock[];
}

/** Solo lo que el doctor puede editar; los campos que no vienen no se tocan. */
export interface UpdateDoctorProfileRequest {
  displayName?: string;
  firstName?: string;
  lastNamePaternal?: string;
  lastNameMaternal?: string;
  phone?: string;
  specialty?: string;
  bio?: string;
  color?: string;
  scheduleBlocks?: ScheduleBlock[];
}

/**
 * Un doctor como lo muestran las filas editables: su perfil y, en el panel del
 * administrador, su lugar en la lista y si ya se registró.
 */
export interface EditableDoctor extends DoctorProfile {
  displayOrder?: number;
  registrationStatus?: 'pending' | 'active';
}

/** Lo que mandan las filas: el doctor solo usa lo de su perfil; el resto es del administrador. */
export interface UpdateDoctorRowsRequest extends UpdateDoctorProfileRequest {
  email?: string;
  photoUrl?: string;
  displayOrder?: number;
  isBookable?: boolean;
}
