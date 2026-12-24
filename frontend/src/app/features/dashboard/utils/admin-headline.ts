import { countWord } from './panel-text';

/** Un enlace del titular: qué hacer con lo pendiente. */
export interface HeadlineAction {
  readonly label: string;
  readonly route: string;
  readonly queryParams?: Readonly<Record<string, string>>;
}

export interface AdminHeadline {
  readonly lead: string;
  /** La segunda frase, más suave. */
  readonly rest: string | null;
  readonly actions: readonly HeadlineAction[];
}

export interface PendingDoctor {
  readonly id: string;
  readonly displayName: string | null;
}

interface PendingItem {
  readonly text: string;
  readonly action: HeadlineAction;
}

function commentsItem(count: number): PendingItem {
  const noun = count === 1 ? 'comentario' : 'comentarios';
  return {
    text: `Hay ${countWord(count, 'un')} ${noun} por revisar.`,
    action: { label: 'Revisar comentarios', route: '/dashboard/comentarios' },
  };
}

/** "Dra. Ana": el título no se separa del nombre al cortar la línea. */
function unbrokenTitle(name: string): string {
  return name.replace(/^(Dra?\.) /, '$1\u00a0');
}

function doctorsItem(doctors: readonly PendingDoctor[]): PendingItem {
  if (doctors.length === 1) {
    const [doctor] = doctors;
    return {
      text: `${unbrokenTitle(doctor.displayName ?? 'Un doctor')} todavía no se registra.`,
      action: {
        label: 'Enviar invitación',
        route: '/dashboard/doctores',
        queryParams: { vista: 'invitar', doctor: doctor.id },
      },
    };
  }
  const count = countWord(doctors.length, 'un');
  return {
    text: `${count.charAt(0).toUpperCase()}${count.slice(1)} doctores todavía no se registran.`,
    action: { label: 'Ver doctores', route: '/dashboard/doctores' },
  };
}

/**
 * El titular del Inicio del administrador: lo que espera una decisión suya, con
 * el enlace que lo resuelve. `null` es un dato que no se pudo consultar: no se
 * menciona, y nunca se dice "al día" sin saberlo.
 */
export function adminHeadline(
  comments: number | null,
  doctors: readonly PendingDoctor[] | null,
): AdminHeadline {
  const items: PendingItem[] = [];
  if (comments) {
    items.push(commentsItem(comments));
  }
  if (doctors?.length) {
    items.push(doctorsItem(doctors));
  }
  if (items.length > 0) {
    return { lead: items[0].text, rest: items[1]?.text ?? null, actions: items.map((item) => item.action) };
  }
  if (comments === null || doctors === null) {
    return { lead: 'Así va la clínica.', rest: null, actions: [] };
  }
  return {
    lead: 'Estás al día.',
    rest: 'No hay comentarios por revisar ni doctores por registrarse.',
    actions: [],
  };
}
