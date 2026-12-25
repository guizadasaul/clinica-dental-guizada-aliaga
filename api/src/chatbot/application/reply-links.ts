import type { ChatLink } from '../domain/ChatLink';
import type { ChatLocale } from './fallback-reply';

const LINK_ONLY_REPLIES: Record<ChatLocale, string> = {
  es: 'Te dejo el link abajo.',
  en: 'Here is the link below.',
  pt: 'Deixo o link abaixo.',
};

/** Para cuando la respuesta del modelo era solo un link (que el backend saca del texto). */
export function linkOnlyReply(locale: ChatLocale = 'es'): string {
  return LINK_ONLY_REPLIES[locale] ?? LINK_ONLY_REPLIES.es;
}

const QR_ONLY_REPLIES: Record<ChatLocale, string> = {
  es: 'Aquí tienes tu QR para pagar. Cuando pagues, presiona "Ya pagué".',
  en: 'Here is your QR code to pay. Once you pay, press "I paid".',
  pt: 'Aqui está o seu QR para pagar. Quando pagar, toque em "Já paguei".',
};

/** Para cuando el modelo generó el QR de pago (CLI-236) pero no escribió texto. */
export function qrOnlyReply(locale: ChatLocale = 'es'): string {
  return QR_ONLY_REPLIES[locale] ?? QR_ONLY_REPLIES.es;
}

const ACTION_REPLIES: Record<ChatLocale, { one: string; many: string }> = {
  es: {
    one: 'Revisa los datos y confirma.',
    many: 'Revisa los datos de cada tarjeta y confirma.',
  },
  en: {
    one: 'Check the details and confirm.',
    many: 'Check the details on each card and confirm.',
  },
  pt: {
    one: 'Confira os dados e confirme.',
    many: 'Confira os dados de cada cartão e confirme.',
  },
};

/**
 * Texto fijo de un turno que dejó una propuesta para confirmar. No lo escribe
 * el modelo a propósito: así nunca dice que algo quedó hecho antes de que el
 * doctor confirme en la tarjeta.
 */
export function actionReply(
  locale: ChatLocale = 'es',
  proposals: number = 1,
): string {
  const replies = ACTION_REPLIES[locale] ?? ACTION_REPLIES.es;
  return proposals > 1 ? replies.many : replies.one;
}

/**
 * Así empieza la nota que el sistema agrega al historial por cada propuesta
 * («[Propuesta: Cita nueva. … Estado: …]»). El modelo la lee, nunca la escribe.
 */
export const PROPOSAL_NOTE_PREFIX = '[Propuesta:';

const NO_PROPOSAL_REPLIES: Record<ChatLocale, string> = {
  es: 'No llegué a preparar la propuesta. Dime otra vez qué quieres hacer, con los datos completos.',
  en: "I couldn't prepare the proposal. Tell me again what you want to do, with all the details.",
  pt: 'Não consegui preparar a proposta. Diga de novo o que você quer fazer, com os dados completos.',
};

/**
 * true si el texto del modelo da a entender que hay una tarjeta para
 * confirmar. Se usa cuando el turno NO dejó ninguna: el modelo copió del
 * historial la nota o el texto fijo en vez de llamar a la herramienta.
 */
export function claimsProposal(text: string): boolean {
  return (
    text.includes(PROPOSAL_NOTE_PREFIX) ||
    Object.values(ACTION_REPLIES).some(
      (replies) => text.includes(replies.one) || text.includes(replies.many),
    )
  );
}

/** Respuesta honesta cuando el modelo anunció una tarjeta que no existe. */
export function noProposalReply(locale: ChatLocale = 'es'): string {
  return NO_PROPOSAL_REPLIES[locale] ?? NO_PROPOSAL_REPLIES.es;
}

/** Marca de un link de reserva escrito por el modelo, completo o recortado. */
const BOOKING_PATH = '/reservar';

function isLetter(char: string): boolean {
  return char >= 'a' && char <= 'z';
}

/**
 * true si la "palabra" parece una URL: con esquema, www., wa.me/, un link de
 * reserva (aunque venga recortado) o un dominio con ruta ("algo.com/x"). Un
 * email o una fecha "24/09/2026" no cuentan.
 */
function isUrlLike(word: string): boolean {
  const lower = word.toLowerCase();
  if (
    lower.includes(BOOKING_PATH) ||
    lower.includes('://') ||
    lower.startsWith('www.') ||
    lower.includes('wa.me/')
  ) {
    return true;
  }
  const slash = lower.indexOf('/');
  if (slash <= 0) return false;
  const host = lower.slice(0, slash);
  const dot = host.lastIndexOf('.');
  const tld = host.slice(dot + 1);
  return dot > 0 && tld.length >= 2 && [...tld].every(isLetter);
}

/**
 * Saca del texto toda URL (CLI-145). Los links válidos los agrega el backend
 * aparte (ChatLink); cualquier URL que escriba el modelo es inventada o puede
 * venir recortada ("doctorId=ac98..."), y por WhatsApp se leería como real.
 * Sin regex: se recorre por espacios, lineal en el largo del texto.
 */
export function removeUrls(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      line
        .split(' ')
        .filter((word) => !isUrlLike(word))
        .join(' ')
        .trimEnd(),
    )
    .join('\n')
    .trim();
}

/** Con qué palabras nombra el modelo un link o un botón del sistema. */
const LINK_WORDS: ReadonlySet<string> = new Set([
  'link',
  'links',
  'enlace',
  'enlaces',
  'boton',
  'botones',
  'button',
  'buttons',
  'botao',
  'botoes',
]);

/** Con qué dice que ese link va junto a la respuesta (sin tildes ni mayúsculas). */
const POINTS_AT_REPLY: readonly string[] = [
  'abajo',
  'debajo',
  'a continuacion',
  'aqui tienes',
  'aqui esta',
  'aqui estan',
  'te dejo',
  'te lo dejo',
  'te los dejo',
  'below',
  'here is',
  'here are',
  'abaixo',
  'a seguir',
  'deixo',
];

/** Después de estas, un punto no cierra la frase («la Dra. Lucía», «Bs. 450»). */
const ABBREVIATIONS: ReadonlySet<string> = new Set([
  'dr',
  'dra',
  'sr',
  'sra',
  'srta',
  'av',
  'bs',
  'lic',
  'tel',
  'nro',
]);

const CLAUSE_ENDS = '.!?;';

/** Las palabras del texto, sin tildes ni mayúsculas. */
function foldedWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

/** true si la frase dice que un link o un botón acompaña la respuesta. */
function announcesLink(clause: string): boolean {
  const words = foldedWords(clause);
  if (!words.some((word) => LINK_WORDS.has(word))) return false;
  const padded = ` ${words.join(' ')} `;
  return POINTS_AT_REPLY.some((phrase) => padded.includes(` ${phrase} `));
}

/** true si en `index` termina una frase (o una parte, tras un punto y coma). */
function isClauseEnd(line: string, index: number): boolean {
  if (!CLAUSE_ENDS.includes(line[index]) || line[index + 1] !== ' ') {
    return false;
  }
  if (line[index] !== '.') return true;
  // La palabra pegada al punto: en «Bs. 450.» el segundo punto sí cierra.
  const before = line.slice(0, index).split(' ').at(-1) ?? '';
  const next = line
    .slice(index + 1)
    .trimStart()
    .charAt(0);
  return (
    !ABBREVIATIONS.has(before.toLowerCase()) && !(next >= '0' && next <= '9')
  );
}

function clausesOf(line: string): string[] {
  const clauses: string[] = [];
  let start = 0;
  for (let index = 0; index < line.length; index++) {
    if (isClauseEnd(line, index)) {
      clauses.push(line.slice(start, index + 1));
      start = index + 1;
    }
  }
  if (start < line.length) clauses.push(line.slice(start));
  return clauses;
}

function lineWithoutAnnouncements(line: string): string {
  const kept: string[] = [];
  for (const clause of clausesOf(line)) {
    if (!announcesLink(clause)) {
      kept.push(clause);
      continue;
    }
    // «…desde tu panel; el link está abajo.» queda en «…desde tu panel.»
    const previous = kept.at(-1);
    if (previous?.endsWith(';')) {
      kept[kept.length - 1] = `${previous.slice(0, -1)}.`;
    }
  }
  return kept.join('').trim();
}

/**
 * Saca del texto las frases que anuncian un link o un botón («te dejo el
 * link abajo»). Se usa solo cuando la respuesta NO lleva ninguno: en staging
 * y en los evals el modelo cerró así una consulta sin haber pedido el link.
 * Lineal en el largo del texto.
 */
export function withoutLinkAnnouncements(text: string): string {
  const lines: string[] = [];
  for (const line of text.split('\n')) {
    const cleaned = lineWithoutAnnouncements(line);
    // Una línea que era solo el anuncio desaparece, y no deja dos renglones
    // en blanco seguidos donde estaba.
    const repeatsBlank = !cleaned && lines.at(-1) === '';
    if ((cleaned || !line.trim()) && !repeatsBlank) lines.push(cleaned);
  }
  return lines.join('\n').trim();
}

/** Une listas de links sin repetir URLs, en el orden en que llegaron. */
export function mergeLinks(target: ChatLink[], incoming: ChatLink[]): void {
  for (const link of incoming) {
    if (!target.some((existing) => existing.url === link.url)) {
      target.push(link);
    }
  }
}
