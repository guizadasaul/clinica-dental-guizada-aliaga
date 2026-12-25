import type { ChatLocale } from '../domain/ChatLocale';

/**
 * Textos fijos del asistente del administrador. No cambia nada desde el chat:
 * cuando pide un cambio la respuesta es una sola, la pantalla del panel donde
 * se hace. La arma el servidor, no el modelo, así no promete un cambio que no
 * hizo. Cada texto va en sus tres idiomas juntos.
 */
type Localized = Record<ChatLocale, string>;

/** Las pantallas del panel del administrador: las mismas de su menú. */
export const ADMIN_SCREENS = [
  'reports',
  'agenda',
  'doctors',
  'prices',
  'comments',
  'receipts',
  'profile',
] as const;
export type AdminScreen = (typeof ADMIN_SCREENS)[number];

const LINK_BELOW: Localized = {
  es: 'Te dejo el link abajo.',
  en: 'Here is the link below.',
  pt: 'Deixo o link abaixo.',
};

const LINKS_BELOW: Localized = {
  es: 'Te dejo los links abajo.',
  en: 'Here are the links below.',
  pt: 'Deixo os links abaixo.',
};

// Por WhatsApp con solo el número de su perfil no ve esos datos: se le dice
// cómo verlos, sea cual sea la pantalla que el modelo haya elegido.
const LINK_YOUR_NUMBER: Localized = {
  es: 'Para consultarlo por WhatsApp, vincula este número desde "Mi perfil" de tu panel.',
  en: 'To ask me about it on WhatsApp, link this number from "My profile" in your panel.',
  pt: 'Para consultar pelo WhatsApp, vincule este número em "Meu perfil" do seu painel.',
};

const IN_PANEL: Record<AdminScreen, Localized> = {
  reports: {
    es: 'Los reportes completos, con sus gráficos, están en "Inicio" de tu panel.',
    en: 'The full reports, with their charts, are under "Home" in your panel.',
    pt: 'Os relatórios completos, com os gráficos, estão em "Início" do seu painel.',
  },
  agenda: {
    es: 'La agenda de la clínica entera está en "Agenda" de tu panel.',
    en: 'The whole clinic\'s schedule is under "Schedule" in your panel.',
    pt: 'A agenda da clínica inteira está em "Agenda" do seu painel.',
  },
  doctors: {
    es: 'Eso se hace en "Doctores" de tu panel: ahí das de alta, invitas, editas o das de baja a un doctor, y le activas o desactivas el asistente por WhatsApp. Desde aquí solo puedo consultar.',
    en: 'That is done under "Doctors" in your panel: there you add, invite, edit or deactivate a doctor, and turn their WhatsApp assistant on or off. From here I can only look things up.',
    pt: 'Isso se faz em "Doutores" do seu painel: ali você cadastra, convida, edita ou desativa um doutor, e ativa ou desativa o assistente dele pelo WhatsApp. Por aqui só posso consultar.',
  },
  prices: {
    es: 'Los precios se cambian en "Precios" de tu panel: desde aquí solo puedo consultarlos.',
    en: 'Prices are changed under "Prices" in your panel: from here I can only look them up.',
    pt: 'Os preços são alterados em "Preços" do seu painel: por aqui só posso consultá-los.',
  },
  comments: {
    es: 'Los comentarios se aprueban o se rechazan en "Comentarios" de tu panel: desde aquí solo puedo decirte cuántos esperan.',
    en: 'Comments are approved or rejected under "Comments" in your panel: from here I can only tell you how many are waiting.',
    pt: 'Os comentários são aprovados ou rejeitados em "Comentários" do seu painel: por aqui só posso dizer quantos estão esperando.',
  },
  receipts: {
    es: 'El número del próximo recibo se cambia en "Recibos" de tu panel: desde aquí solo puedo consultarlo.',
    en: 'The next receipt number is changed under "Receipts" in your panel: from here I can only look it up.',
    pt: 'O número do próximo recibo é alterado em "Recibos" do seu painel: por aqui só posso consultá-lo.',
  },
  // También es la respuesta cuando pregunta por WhatsApp, sin el número
  // vinculado, algo que ahí no ve: dice qué gana al vincularlo.
  profile: {
    es: 'En "Mi perfil" de tu panel están tu cuenta y el asistente por WhatsApp. Con tu número vinculado ahí te respondo por WhatsApp los cobros, los reportes y los doctores de la clínica; sin vincular, solo la agenda.',
    en: 'Your account and the WhatsApp assistant are under "My profile" in your panel. With your number linked there I answer on WhatsApp about the clinic\'s payments, reports and doctors; without it, only the schedule.',
    pt: 'Em "Meu perfil" do seu painel estão sua conta e o assistente pelo WhatsApp. Com seu número vinculado ali respondo pelo WhatsApp sobre os recebimentos, os relatórios e os doutores da clínica; sem vincular, só a agenda.',
  },
};

/**
 * Dónde se hace eso en el panel, con el aviso de que el link va debajo. Con
 * `linkYourNumber` suma cómo consultarlo por WhatsApp: vincular el número.
 */
export function adminInPanel(
  screen: AdminScreen,
  locale: ChatLocale,
  linkYourNumber = false,
): string {
  const pick = (text: Localized) => text[locale] ?? text.es;
  return linkYourNumber
    ? `${pick(IN_PANEL[screen])} ${pick(LINK_YOUR_NUMBER)} ${pick(LINKS_BELOW)}`
    : `${pick(IN_PANEL[screen])} ${pick(LINK_BELOW)}`;
}
