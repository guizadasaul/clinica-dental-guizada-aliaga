import { EMPTY_SCHEDULE_TEXT } from '../../../../shared/utils/schedule-blocks.util';

/** Quién mira las filas: el propio doctor («Mi perfil») o el administrador (la ficha del doctor). */
export type DoctorRowsVoice = 'self' | 'admin';

/** Las filas que son un solo campo de texto. */
export type SingleTextRowId =
  | 'displayName'
  | 'specialty'
  | 'bio'
  | 'email'
  | 'photoUrl'
  | 'displayOrder';
/** Las filas que se pueden cambiar. «Aparece en la web» no se abre: es un toque. */
export type RowId = SingleTextRowId | 'names' | 'phone' | 'color' | 'schedule' | 'isBookable';

export const ROW_LABEL: Readonly<Record<RowId, string>> = {
  isBookable: 'Aparece en la web',
  displayName: 'Nombre público',
  specialty: 'Especialidad',
  photoUrl: 'Foto',
  displayOrder: 'Lugar en la lista',
  names: 'Nombre y apellidos',
  bio: 'Presentación',
  email: 'Correo',
  phone: 'Teléfono',
  color: 'Color en la agenda',
  schedule: 'Horario de atención',
};

/** Cómo es el campo de cada fila de texto. */
export interface TextRow {
  readonly id: SingleTextRowId;
  readonly type: 'text' | 'email' | 'url' | 'area';
  readonly inputMode: 'text' | 'email' | 'url' | 'numeric';
  readonly maxLength: number;
  /** Al salir del campo se deja con mayúscula inicial y un solo espacio. */
  readonly tidy: boolean;
}

export const TEXT_ROWS: Readonly<Record<SingleTextRowId, TextRow>> = {
  displayName: { id: 'displayName', type: 'text', inputMode: 'text', maxLength: 200, tidy: true },
  specialty: { id: 'specialty', type: 'text', inputMode: 'text', maxLength: 150, tidy: true },
  bio: { id: 'bio', type: 'area', inputMode: 'text', maxLength: 2000, tidy: false },
  email: { id: 'email', type: 'email', inputMode: 'email', maxLength: 255, tidy: false },
  photoUrl: { id: 'photoUrl', type: 'url', inputMode: 'url', maxLength: 2048, tidy: false },
  displayOrder: { id: 'displayOrder', type: 'text', inputMode: 'numeric', maxLength: 4, tidy: false },
};

export interface RowsCopy {
  readonly publicTitle: string;
  readonly dataTitle: string;
  readonly agendaTitle: string;
  /** La ayuda bajo el campo de cada fila de texto. */
  readonly hint: Readonly<Record<SingleTextRowId, string>>;
  /** Lo que se lee cuando el dato falta. */
  readonly missing: Readonly<Record<Exclude<RowId, 'isBookable'>, string>>;
  /** Junto al color que se está eligiendo. */
  readonly colorHint: string;
}

const SELF_MISSING_F = 'Todavía no la registraste';
const SELF_MISSING_M = 'Todavía no lo registraste';
const ADMIN_MISSING = 'Sin registrar';

export const ROWS_COPY: Readonly<Record<DoctorRowsVoice, RowsCopy>> = {
  self: {
    publicTitle: 'Cómo te ven los pacientes',
    dataTitle: 'Tus datos',
    agendaTitle: 'Tu agenda',
    hint: {
      displayName: 'Con "Dr." o "Dra.", como te ven los pacientes al reservar.',
      specialty: 'Por ejemplo: Ortodoncia.',
      bio: 'Unas líneas sobre ti y lo que atiendes.',
      email: '',
      photoUrl: '',
      displayOrder: '',
    },
    missing: {
      displayName: SELF_MISSING_M,
      specialty: SELF_MISSING_F,
      photoUrl: SELF_MISSING_F,
      displayOrder: SELF_MISSING_M,
      names: 'Todavía no los registraste',
      bio: SELF_MISSING_F,
      email: 'Sin correo',
      phone: SELF_MISSING_M,
      color: SELF_MISSING_M,
      schedule: EMPTY_SCHEDULE_TEXT,
    },
    colorHint: 'Con este color se ven tus citas en la agenda.',
  },
  admin: {
    publicTitle: 'Cómo aparece en la web',
    dataTitle: 'Sus datos',
    agendaTitle: 'Su agenda',
    hint: {
      displayName: 'Con "Dr." o "Dra.", como aparece para los pacientes al reservar.',
      specialty: 'Por ejemplo: Ortodoncia.',
      bio: 'Unas líneas sobre el doctor y lo que atiende.',
      email: 'Aquí le llega la invitación para registrarse.',
      photoUrl: 'La dirección de una foto que ya está en internet; empieza con "https://".',
      displayOrder: 'Los pacientes ven primero al doctor con el número más bajo.',
    },
    missing: {
      displayName: ADMIN_MISSING,
      specialty: ADMIN_MISSING,
      photoUrl: 'Sin foto',
      displayOrder: ADMIN_MISSING,
      names: ADMIN_MISSING,
      bio: ADMIN_MISSING,
      email: 'Sin correo',
      phone: 'Sin teléfono',
      color: ADMIN_MISSING,
      schedule: 'Todavía no tiene horario de atención.',
    },
    colorHint: 'Con este color se ven sus citas en la agenda.',
  },
};

/** Un doctor registrado entra con el correo de su cuenta: el de la ficha vuelve a ese cada vez que entra. */
export const REGISTERED_EMAIL_HINT =
  'Ya se registró: cuando vuelva a entrar, aquí queda el correo de su cuenta.';
