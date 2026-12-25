import { DOCTOR_CONTACTS } from '../domain/ClinicContacts';
import type { ChatLocale } from '../domain/ChatLocale';

/**
 * Textos fijos del asistente del paciente. Cuando pide cambiar, cancelar o
 * pedir una cita la respuesta es una sola: el botón para escribirle a su
 * doctor. La arma el servidor, no el modelo, así no se inventa un teléfono ni
 * promete un cambio que no hizo. Cada texto va en sus tres idiomas juntos,
 * para que ninguno quede sin traducir.
 */
type Localized = Record<ChatLocale, string>;

/** Qué quiere hacer el paciente con una cita. */
export const CONTACT_INTENTS = ['change', 'cancel', 'request'] as const;
export type ContactIntent = (typeof CONTACT_INTENTS)[number];
/** Los que son sobre una cita que ya tiene. */
export type ExistingIntent = Exclude<ContactIntent, 'request'>;

function pick(text: Localized, locale: ChatLocale): string {
  return text[locale] ?? text.es;
}

const HOW: Localized = {
  es: 'el mensaje ya va escrito, solo envíalo',
  en: 'the message is already written, just send it',
  pt: 'a mensagem já vai escrita, é só enviar',
};

const OR: Localized = { es: ' o ', en: ' or ', pt: ' ou ' };

/** Los contactos fijos de la clínica, para cuando el doctor no tiene número. */
function contacts(locale: ChatLocale): string {
  return DOCTOR_CONTACTS.map(
    (doctor) => `${doctor.name} (${doctor.phone})`,
  ).join(pick(OR, locale));
}

const TO_DO: Record<ExistingIntent, Localized> = {
  change: { es: 'cambiarla', en: 'change it', pt: 'alterá-la' },
  cancel: { es: 'cancelarla', en: 'cancel it', pt: 'cancelá-la' },
};

const TO_DO_ONE: Record<ExistingIntent, Localized> = {
  change: { es: 'cambiar una', en: 'change one', pt: 'alterar uma' },
  cancel: { es: 'cancelar una', en: 'cancel one', pt: 'cancelar uma' },
};

const MY_DOCTOR: Localized = {
  es: 'tu doctor',
  en: 'your doctor',
  pt: 'seu doutor',
};

export const PATIENT_CONTACT = {
  /** «martes, 29 de diciembre a las 10:30». */
  when: (day: string, time: string, locale: ChatLocale): string =>
    pick(
      {
        es: `${day} a las ${time}`,
        en: `${day} at ${time}`,
        pt: `${day} às ${time}`,
      },
      locale,
    ),

  doctor: (name: string | null, locale: ChatLocale): string =>
    name ?? pick(MY_DOCTOR, locale),

  /** El botón, cuando hay uno solo. */
  writeTo: (doctor: string, locale: ChatLocale): string =>
    pick(
      {
        es: `Escribirle a ${doctor}`,
        en: `Message ${doctor}`,
        pt: `Escrever para ${doctor}`,
      },
      locale,
    ),

  /** Una cita: de quién es y cómo pedir el cambio. */
  oneAppointment: (
    intent: ExistingIntent,
    when: string,
    doctor: string,
    locale: ChatLocale,
  ): string =>
    pick(
      {
        es: `Tu cita del ${when} es con ${doctor}. Para ${TO_DO[intent].es}, escríbele por WhatsApp con el link de abajo: ${HOW.es}.`,
        en: `Your appointment on ${when} is with ${doctor}. To ${TO_DO[intent].en}, message them on WhatsApp with the link below: ${HOW.en}.`,
        pt: `Sua consulta de ${when} é com ${doctor}. Para ${TO_DO[intent].pt}, escreva pelo WhatsApp com o link abaixo: ${HOW.pt}.`,
      },
      locale,
    ),

  /** Varias citas: un link por cita. */
  severalAppointments: (
    intent: ExistingIntent,
    total: number,
    shown: number,
    locale: ChatLocale,
  ): string => {
    const text = pick(
      {
        es: `Tienes ${total} citas programadas. Para ${TO_DO_ONE[intent].es}, escríbele a tu doctor por WhatsApp con el link de esa cita: ${HOW.es}.`,
        en: `You have ${total} upcoming appointments. To ${TO_DO_ONE[intent].en}, message your doctor on WhatsApp with the link for that appointment: ${HOW.en}.`,
        pt: `Você tem ${total} consultas marcadas. Para ${TO_DO_ONE[intent].pt}, escreva para o seu doutor pelo WhatsApp com o link dessa consulta: ${HOW.pt}.`,
      },
      locale,
    );
    if (shown >= total) return text;
    const subset = pick(
      {
        es: `Te muestro las ${shown} más próximas.`,
        en: `These are the next ${shown}.`,
        pt: `Mostro as ${shown} mais próximas.`,
      },
      locale,
    );
    return `${text} ${subset}`;
  },

  /** Alguna de sus citas es con un doctor sin número cargado. */
  otherDoctor: (locale: ChatLocale): string =>
    pick(
      {
        es: `Si tu cita es con otro doctor, escribe o llama a ${contacts('es')}.`,
        en: `If your appointment is with another doctor, message or call ${contacts('en')}.`,
        pt: `Se a sua consulta é com outro doutor, escreva ou ligue para ${contacts('pt')}.`,
      },
      locale,
    ),

  /** El doctor de esa cita no tiene un número: los contactos de la clínica. */
  appointmentByContacts: (
    intent: ExistingIntent,
    when: string | null,
    locale: ChatLocale,
  ): string => {
    const es = when ? `tu cita del ${when}` : 'una cita';
    const en = when ? `your appointment on ${when}` : 'an appointment';
    const pt = when ? `sua consulta de ${when}` : 'uma consulta';
    const verb: Record<ExistingIntent, Localized> = {
      change: { es: 'cambiar', en: 'change', pt: 'alterar' },
      cancel: { es: 'cancelar', en: 'cancel', pt: 'cancelar' },
    };
    return pick(
      {
        es: `Para ${verb[intent].es} ${es}, escribe o llama a ${contacts('es')}.`,
        en: `To ${verb[intent].en} ${en}, message or call ${contacts('en')}.`,
        pt: `Para ${verb[intent].pt} ${pt}, escreva ou ligue para ${contacts('pt')}.`,
      },
      locale,
    );
  },

  noAppointments: (locale: ChatLocale): string =>
    pick(
      {
        es: 'No tienes citas programadas.',
        en: 'You have no upcoming appointments.',
        pt: 'Você não tem consultas marcadas.',
      },
      locale,
    ),

  /** Sin citas, pero con doctor: de paso, cómo pedir una. */
  askForOne: (doctor: string, locale: ChatLocale): string =>
    pick(
      {
        es: `Si quieres pedir una, escríbele a ${doctor} por WhatsApp con el link de abajo: ${HOW.es}.`,
        en: `If you want to ask for one, message ${doctor} on WhatsApp with the link below: ${HOW.en}.`,
        pt: `Se quiser pedir uma, escreva para ${doctor} pelo WhatsApp com o link abaixo: ${HOW.pt}.`,
      },
      locale,
    ),

  request: (doctor: string, locale: ChatLocale): string =>
    pick(
      {
        es: `Las citas las coordinas con tu doctor. Escríbele a ${doctor} por WhatsApp con el link de abajo: ${HOW.es}.`,
        en: `Appointments are arranged with your doctor. Message ${doctor} on WhatsApp with the link below: ${HOW.en}.`,
        pt: `As consultas você combina com o seu doutor. Escreva para ${doctor} pelo WhatsApp com o link abaixo: ${HOW.pt}.`,
      },
      locale,
    ),

  requestByContacts: (locale: ChatLocale): string =>
    pick(
      {
        es: `Para pedir una cita, escribe o llama a ${contacts('es')}.`,
        en: `To ask for an appointment, message or call ${contacts('en')}.`,
        pt: `Para pedir uma consulta, escreva ou ligue para ${contacts('pt')}.`,
      },
      locale,
    ),
};

/** «Hola, soy Ana Rojas.» o, sin nombre, «Hola.» */
function greeting(name: string | null): string {
  return name ? `Hola, soy ${name}.` : 'Hola.';
}

/**
 * Lo que el paciente le manda a su doctor. Siempre en español, que es como
 * atiende la clínica, y sin emoji: wa.me los rompe.
 */
export const MESSAGE_TO_DOCTOR = {
  existing: (
    intent: ExistingIntent,
    name: string | null,
    day: string,
    time: string,
  ): string =>
    `${greeting(name)} Quiero ${intent === 'cancel' ? 'cancelar' : 'cambiar'} mi cita del ${day} a las ${time}.`,
  request: (
    name: string | null,
    day: string | null,
    time: string | null,
  ): string => {
    if (!day) return `${greeting(name)} Quiero pedir una cita.`;
    const at = time ? ` a las ${time}` : '';
    return `${greeting(name)} Quiero pedir una cita para el ${day}${at}.`;
  },
};
