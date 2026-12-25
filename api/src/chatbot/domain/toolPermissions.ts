import { UserRole } from '../../auth/domain/value-objects/UserRole';
import { actorRole, ANONYMOUS_ROLE, isAdminDelegate } from './ChatActor';
import type { ActorRole, ChatActor } from './ChatActor';
import { ChatChannel } from './ChatChannel';
import { assuranceAtLeast } from './ToolContext';
import type { ChannelAssurance, ToolContext } from './ToolContext';

const EVERYONE = [
  ANONYMOUS_ROLE,
  UserRole.PATIENT,
  UserRole.ODONTOLOGIST,
  UserRole.ADMIN,
] as const;
const PATIENT_ONLY = [UserRole.PATIENT] as const;
const ODONTOLOGIST_ONLY = [UserRole.ODONTOLOGIST] as const;
const ADMIN_ONLY = [UserRole.ADMIN] as const;

/**
 * Matriz rol → tools (épica CLI-81): la única fuente de verdad de qué puede
 * pedir cada actor. El LLM solo recibe las tools permitidas y, además, cada
 * ejecución se vuelve a autorizar contra esta tabla. Una tool que no figura
 * acá no existe para nadie (deny by default).
 */
export const TOOL_PERMISSIONS = {
  get_clinic_info: EVERYONE,
  get_faq: EVERYONE,
  list_services: EVERYONE,
  list_doctors: EVERYONE,
  get_available_slots: EVERYONE,
  // El doctor y el admin no reservan como pacientes desde el chat.
  get_booking_link: [ANONYMOUS_ROLE, UserRole.PATIENT],

  get_my_next_appointment: PATIENT_ONLY,
  get_my_appointments: PATIENT_ONLY,
  get_my_visits: PATIENT_ONLY,
  get_my_quotes: PATIENT_ONLY,
  get_my_balance: PATIENT_ONLY,
  get_my_treatments: PATIENT_ONLY,
  get_my_pending_treatments: PATIENT_ONLY,
  create_my_qr_payment: PATIENT_ONLY,
  check_my_qr_payment: PATIENT_ONLY,
  cancel_my_qr_payment: PATIENT_ONLY,
  // No cambian nada: el botón a su doctor, a una pantalla de su panel, y su
  // propia historia clínica (con el interruptor de la historia clínica).
  contact_my_doctor: PATIENT_ONLY,
  get_my_panel_link: PATIENT_ONLY,
  get_my_clinical_record: PATIENT_ONLY,

  get_my_agenda: ODONTOLOGIST_ONLY,
  get_my_next_patient: ODONTOLOGIST_ONLY,
  get_my_free_slots: ODONTOLOGIST_ONLY,
  find_patients: ODONTOLOGIST_ONLY,
  get_patient_summary: ODONTOLOGIST_ONLY,
  get_patient_treatments: ODONTOLOGIST_ONLY,
  get_patient_payments: ODONTOLOGIST_ONLY,
  get_payments_received: ODONTOLOGIST_ONLY,
  get_my_patients_with_balance: ODONTOLOGIST_ONLY,
  get_my_monthly_stats: ODONTOLOGIST_ONLY,
  get_my_top_treatments: ODONTOLOGIST_ONLY,
  get_panel_link: ODONTOLOGIST_ONLY,
  // Solo proponen: dejan una tarjeta que el doctor confirma con su sesión.
  propose_appointment: ODONTOLOGIST_ONLY,
  propose_appointment_change: ODONTOLOGIST_ONLY,
  propose_time_block: ODONTOLOGIST_ONLY,
  propose_qr_charge: ODONTOLOGIST_ONLY,
  propose_treatment_record: ODONTOLOGIST_ONLY,
  propose_quote_change: ODONTOLOGIST_ONLY,
  agenda_change_link: ODONTOLOGIST_ONLY,
  // Historia clínica y datos del paciente: con su propio interruptor.
  get_patient_clinical_record: ODONTOLOGIST_ONLY,
  propose_medical_history_update: ODONTOLOGIST_ONLY,
  propose_diagnosis_update: ODONTOLOGIST_ONLY,
  propose_patient_update: ODONTOLOGIST_ONLY,
  propose_patient_invite: ODONTOLOGIST_ONLY,

  get_clinic_operational_report: ADMIN_ONLY,
  get_clinic_financial_report: ADMIN_ONLY,
  get_clinic_agenda: ADMIN_ONLY,
  get_top_treatments: ADMIN_ONLY,
  // Solo consulta: doctores, cobros, comentarios por aprobar y uso del
  // asistente. Para cambiar algo, el link a la pantalla de su panel.
  get_clinic_doctors: ADMIN_ONLY,
  get_clinic_collections: ADMIN_ONLY,
  get_pending_comments: ADMIN_ONLY,
  get_assistant_usage: ADMIN_ONLY,
  admin_panel_link: ADMIN_ONLY,
} as const satisfies Record<string, readonly ActorRole[]>;

export type ToolName = keyof typeof TOOL_PERMISSIONS;

export const TOOL_NAMES = Object.keys(TOOL_PERMISSIONS) as ToolName[];

/** true si `name` es una tool de la matriz. Usa hasOwn para no aceptar `constructor`, `__proto__`, etc. */
export function isKnownToolName(name: string): name is ToolName {
  return Object.hasOwn(TOOL_PERMISSIONS, name);
}

/** Las herramientas que la matriz deja solo al administrador. */
type AdminToolName = {
  [K in ToolName]: (typeof TOOL_PERMISSIONS)[K] extends typeof ADMIN_ONLY
    ? K
    : never;
}[ToolName];

/**
 * Permiso de administrador en el asistente: cuáles de las herramientas del
 * administrador recibe también un doctor al que él se lo dio. La lista es
 * explícita a propósito: el permiso no lo vuelve administrador, y una
 * herramienta nueva del administrador no compila hasta que se decide acá si
 * se comparte. Son todas de solo lectura, y piden el mismo canal y la misma
 * certeza que al administrador (TOOL_REQUIREMENTS).
 */
export const DELEGATED_TO_DOCTORS: Record<AdminToolName, boolean> = {
  get_clinic_operational_report: true,
  get_clinic_financial_report: true,
  // El doctor ya ve la agenda de la clínica entera con get_my_agenda (scope
  // "all"): dos herramientas para lo mismo confunden al modelo.
  get_clinic_agenda: false,
  get_top_treatments: true,
  get_clinic_doctors: true,
  get_clinic_collections: true,
  get_pending_comments: true,
  get_assistant_usage: true,
  admin_panel_link: true,
};

function isDelegated(toolName: ToolName): boolean {
  return (
    Object.hasOwn(DELEGATED_TO_DOCTORS, toolName) &&
    DELEGATED_TO_DOCTORS[toolName as AdminToolName]
  );
}

/**
 * Funciones que se encienden por entorno (apagadas si no se definen).
 * `actions`: proponer cambios con una tarjeta. `clinical`: la historia
 * clínica y los datos del paciente, que llegan al proveedor del modelo.
 */
export type ToolFeature = 'actions' | 'clinical';

/**
 * Además del rol, por dónde llega el turno y con qué certeza se sabe quién
 * escribe (ToolContext). El rol dice QUIÉN puede; esto dice DESDE DÓNDE.
 */
export interface ToolRequirement {
  readonly channels: readonly ChatChannel[];
  readonly minAssurance: ChannelAssurance;
  /** Los interruptores que necesita encendidos: si falta uno, no existe. */
  readonly features?: readonly ToolFeature[];
  /** true si no devuelve datos sino que deja una propuesta para confirmar. */
  readonly proposes?: boolean;
  /**
   * Existe solo donde NO se puede proponer con esa función (otro canal, o el
   * interruptor apagado): ahí ocupa el lugar de las propuestas.
   */
  readonly insteadOf?: ToolFeature;
}

const ALL_CHANNELS = [ChatChannel.WEB, ChatChannel.WHATSAPP] as const;

/** Alcanza con el rol, como siempre (WhatsApp incluido, aunque el número solo coincida con el del perfil). */
const BY_ROLE: ToolRequirement = {
  channels: ALL_CHANNELS,
  minAssurance: 'none',
};
/**
 * Datos de cualquier paciente o del dinero de la clínica: en la web, o por un
 * WhatsApp que el doctor vinculó con un código. El número del perfil no
 * alcanza: nadie lo verificó.
 */
const VERIFIED: ToolRequirement = {
  channels: ALL_CHANNELS,
  minAssurance: 'linked',
};
/** Proponer una acción: solo en la web con sesión iniciada. Por WhatsApp no se edita nada. */
const PROPOSAL: ToolRequirement = {
  channels: [ChatChannel.WEB],
  minAssurance: 'session',
  features: ['actions'],
  proposes: true,
};
/**
 * Leer la historia clínica de un paciente: como VERIFIED (nunca con el número
 * del perfil), y además con el interruptor propio.
 */
const CLINICAL: ToolRequirement = { ...VERIFIED, features: ['clinical'] };
/** Cambiar la historia clínica o los datos de un paciente: una propuesta, con los dos interruptores. */
const CLINICAL_PROPOSAL: ToolRequirement = {
  ...PROPOSAL,
  features: ['actions', 'clinical'],
};

/**
 * Donde el doctor no puede proponer (WhatsApp, o las acciones apagadas), en
 * lugar de la tarjeta recibe el link a la pantalla del panel. No lee ni
 * guarda nada.
 */
const INSTEAD_OF_PROPOSAL: ToolRequirement = {
  channels: ALL_CHANNELS,
  minAssurance: 'none',
  insteadOf: 'actions',
};

/**
 * Una fila por herramienta: TypeScript no compila si falta una, así que
 * ninguna herramienta nueva queda sin clasificar.
 */
export const TOOL_REQUIREMENTS: Record<ToolName, ToolRequirement> = {
  get_clinic_info: BY_ROLE,
  get_faq: BY_ROLE,
  list_services: BY_ROLE,
  list_doctors: BY_ROLE,
  get_available_slots: BY_ROLE,
  get_booking_link: BY_ROLE,

  get_my_next_appointment: BY_ROLE,
  get_my_appointments: BY_ROLE,
  get_my_visits: BY_ROLE,
  get_my_quotes: BY_ROLE,
  get_my_balance: BY_ROLE,
  get_my_treatments: BY_ROLE,
  get_my_pending_treatments: BY_ROLE,
  create_my_qr_payment: BY_ROLE,
  check_my_qr_payment: BY_ROLE,
  cancel_my_qr_payment: BY_ROLE,
  contact_my_doctor: BY_ROLE,
  get_my_panel_link: BY_ROLE,
  // Su historia clínica nunca con el número de la ficha: sesión o vinculado.
  get_my_clinical_record: CLINICAL,

  // Lo que el doctor ya veía por WhatsApp con el número de su perfil. Las
  // que buscan pacientes se limitan solas a sus asignados en ese nivel.
  get_my_agenda: BY_ROLE,
  get_my_next_patient: BY_ROLE,
  get_my_free_slots: BY_ROLE,
  find_patients: BY_ROLE,
  get_patient_summary: BY_ROLE,
  get_my_patients_with_balance: BY_ROLE,
  get_my_monthly_stats: BY_ROLE,
  get_my_top_treatments: BY_ROLE,
  get_panel_link: BY_ROLE,
  get_patient_treatments: VERIFIED,
  get_patient_payments: VERIFIED,
  get_payments_received: VERIFIED,
  propose_appointment: PROPOSAL,
  propose_appointment_change: PROPOSAL,
  propose_time_block: PROPOSAL,
  propose_qr_charge: PROPOSAL,
  propose_treatment_record: PROPOSAL,
  propose_quote_change: PROPOSAL,
  agenda_change_link: INSTEAD_OF_PROPOSAL,
  get_patient_clinical_record: CLINICAL,
  propose_medical_history_update: CLINICAL_PROPOSAL,
  propose_diagnosis_update: CLINICAL_PROPOSAL,
  propose_patient_update: CLINICAL_PROPOSAL,
  propose_patient_invite: CLINICAL_PROPOSAL,

  // Los números de la clínica entera piden sesión o un WhatsApp vinculado:
  // el número del perfil del administrador tampoco lo verificó nadie. Con
  // ese número le queda la agenda, y el link a su panel, que no lee nada.
  get_clinic_operational_report: VERIFIED,
  get_clinic_financial_report: VERIFIED,
  get_clinic_agenda: BY_ROLE,
  get_top_treatments: VERIFIED,
  get_clinic_doctors: VERIFIED,
  get_clinic_collections: VERIFIED,
  get_pending_comments: VERIFIED,
  get_assistant_usage: VERIFIED,
  admin_panel_link: BY_ROLE,
};

/** Las funciones de entorno que la herramienta necesita encendidas. */
export function toolFeatures(toolName: ToolName): readonly ToolFeature[] {
  return TOOL_REQUIREMENTS[toolName].features ?? [];
}

/** La función cuyas propuestas reemplaza donde no las hay, o null. */
export function replacedFeature(toolName: ToolName): ToolFeature | null {
  return TOOL_REQUIREMENTS[toolName].insteadOf ?? null;
}

/**
 * true si por ese canal y con esa certeza se puede proponer. Falta mirar el
 * interruptor de la función, que lo lee la capa de aplicación.
 */
export function proposalsReachable(
  context: Pick<ToolContext, 'channel' | 'assurance'>,
): boolean {
  return (
    PROPOSAL.channels.includes(context.channel) &&
    assuranceAtLeast(context.assurance, PROPOSAL.minAssurance)
  );
}

/** true si la herramienta deja una propuesta (una tarjeta) en vez de datos. */
export function isProposalTool(toolName: string): boolean {
  return (
    isKnownToolName(toolName) && TOOL_REQUIREMENTS[toolName].proposes === true
  );
}

/**
 * Rol + canal + certeza. No mira los interruptores de entorno: eso lo hace
 * la capa de aplicación (tool-features.ts), que es la que lee process.env.
 */
export function isToolAllowed(
  actor: ChatActor,
  toolName: string,
  context: Pick<ToolContext, 'channel' | 'assurance'>,
): boolean {
  if (!isKnownToolName(toolName)) {
    return false;
  }
  const allowed: readonly ActorRole[] = TOOL_PERMISSIONS[toolName];
  const byRole = allowed.includes(actorRole(actor));
  // Un doctor con el permiso del administrador suma solo las delegadas.
  const byPermission = isAdminDelegate(actor) && isDelegated(toolName);
  if (!byRole && !byPermission) {
    return false;
  }
  const requirement = TOOL_REQUIREMENTS[toolName];
  return (
    requirement.channels.includes(context.channel) &&
    assuranceAtLeast(context.assurance, requirement.minAssurance)
  );
}

export function toolsAllowedFor(
  actor: ChatActor,
  context: Pick<ToolContext, 'channel' | 'assurance'>,
): ToolName[] {
  return TOOL_NAMES.filter((name) => isToolAllowed(actor, name, context));
}
