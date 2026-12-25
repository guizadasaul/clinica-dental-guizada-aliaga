import { CLINIC_TIMEZONE } from '../../appointments/domain/ClinicSchedule';
import type { ChatActionKind } from '../domain/ChatAction';
import type { ChatLocale } from '../domain/ChatLocale';

/**
 * Textos de las tarjetas de propuesta. Los arma el servidor (no el modelo ni
 * el navegador): lo que el doctor lee es lo que quedó guardado para ejecutar,
 * y las horas van siempre en el huso de la clínica. Cada texto va en sus tres
 * idiomas en la misma línea, para que ninguno quede sin traducir.
 */
type Localized = Record<ChatLocale, string>;

function l(es: string, en: string, pt: string): Localized {
  return { es, en, pt };
}

/** El texto en el idioma pedido; español si no existe. */
export function tr(text: Localized, locale: ChatLocale = 'es'): string {
  return text[locale] ?? text.es;
}

interface KindTexts {
  /** Qué es la propuesta (encabezado de la tarjeta). */
  title: Localized;
  /** El botón: verbo y objeto. */
  confirm: Localized;
  /** Lo que dice la tarjeta cuando quedó hecho. */
  done: Localized;
  /**
   * Cómo se le cuenta al modelo que quedó hecha, si «guardada» puede leerse
   * de más (un QR generado no es un pago recibido). Solo lo lee el modelo.
   */
  history?: string;
}

export const KIND_TEXTS: Record<ChatActionKind, KindTexts> = {
  appointment_create: {
    title: l('Cita nueva', 'New appointment', 'Nova consulta'),
    confirm: l('Agendar cita', 'Schedule appointment', 'Agendar consulta'),
    done: l('Cita agendada', 'Appointment scheduled', 'Consulta agendada'),
  },
  appointment_reschedule: {
    title: l('Cambio de horario', 'Time change', 'Mudança de horário'),
    confirm: l(
      'Reprogramar cita',
      'Reschedule appointment',
      'Reagendar consulta',
    ),
    done: l(
      'Cita reprogramada',
      'Appointment rescheduled',
      'Consulta reagendada',
    ),
  },
  appointment_cancel: {
    title: l('Cancelar una cita', 'Cancel an appointment', 'Cancelar consulta'),
    confirm: l('Cancelar cita', 'Cancel appointment', 'Cancelar consulta'),
    done: l('Cita cancelada', 'Appointment cancelled', 'Consulta cancelada'),
  },
  appointment_no_show: {
    title: l('No asistió a su cita', 'Missed appointment', 'Não compareceu'),
    confirm: l(
      'Marcar que no asistió',
      'Mark as no-show',
      'Marcar que não compareceu',
    ),
    done: l(
      'Marcada como «No asistió»',
      'Marked as no-show',
      'Marcada como «Não compareceu»',
    ),
  },
  appointment_undo_no_show: {
    title: l('Sí asistió a su cita', 'Did attend', 'Compareceu, sim'),
    confirm: l(
      'Deshacer «No asistió»',
      'Undo no-show',
      'Desfazer «Não compareceu»',
    ),
    done: l(
      'La cita vuelve a estar confirmada',
      'The appointment is confirmed again',
      'A consulta volta a estar confirmada',
    ),
  },
  time_block_create: {
    title: l('Horario reservado', 'Blocked time', 'Horário reservado'),
    confirm: l('Reservar horario', 'Block time', 'Reservar horário'),
    done: l('Horario reservado', 'Time blocked', 'Horário reservado'),
  },
  time_block_delete: {
    title: l('Quitar una reserva', 'Remove a block', 'Remover uma reserva'),
    confirm: l('Quitar reserva', 'Remove block', 'Remover reserva'),
    done: l('Reserva quitada', 'Block removed', 'Reserva removida'),
  },
  qr_charge_create: {
    title: l('Cobro con QR', 'QR charge', 'Cobrança com QR'),
    // El botón lleva además el monto: «Generar QR de Bs. 450,00».
    confirm: l('Generar QR de', 'Generate QR for', 'Gerar QR de'),
    done: l('QR generado', 'QR generated', 'QR gerado'),
    history:
      'el doctor generó el QR; el pago NO está confirmado todavía (se registra cuando el banco lo confirme)',
  },
  treatment_record: {
    title: l(
      'Tratamiento realizado',
      'Treatment performed',
      'Tratamento realizado',
    ),
    confirm: l(
      'Registrar tratamiento',
      'Record treatment',
      'Registrar tratamento',
    ),
    done: l(
      'Tratamiento registrado',
      'Treatment recorded',
      'Tratamento registrado',
    ),
  },
  quote_item_add: {
    title: l(
      'Tratamiento nuevo en el presupuesto',
      'New treatment in the quote',
      'Tratamento novo no orçamento',
    ),
    confirm: l(
      'Agregar al presupuesto',
      'Add to the quote',
      'Adicionar ao orçamento',
    ),
    done: l(
      'Agregado al presupuesto',
      'Added to the quote',
      'Adicionado ao orçamento',
    ),
  },
  quote_item_remove: {
    title: l(
      'Quitar un tratamiento del presupuesto',
      'Remove a treatment from the quote',
      'Remover um tratamento do orçamento',
    ),
    confirm: l(
      'Quitar del presupuesto',
      'Remove from the quote',
      'Remover do orçamento',
    ),
    done: l(
      'Quitado del presupuesto',
      'Removed from the quote',
      'Removido do orçamento',
    ),
  },
  quote_share: {
    title: l(
      'Compartir el presupuesto con el paciente',
      'Share the quote with the patient',
      'Compartilhar o orçamento com o paciente',
    ),
    confirm: l(
      'Compartir presupuesto',
      'Share quote',
      'Compartilhar orçamento',
    ),
    done: l(
      'Presupuesto compartido',
      'Quote shared',
      'Orçamento compartilhado',
    ),
  },
  medical_history_update: {
    title: l(
      'Cambio en sus antecedentes médicos',
      'Change to their medical history',
      'Mudança nos antecedentes médicos',
    ),
    confirm: l(
      'Guardar antecedentes',
      'Save medical history',
      'Salvar antecedentes',
    ),
    done: l(
      'Antecedentes actualizados',
      'Medical history updated',
      'Antecedentes atualizados',
    ),
  },
  diagnosis_update: {
    title: l(
      'Cambio en su diagnóstico',
      'Change to their diagnosis',
      'Mudança no diagnóstico',
    ),
    confirm: l('Guardar diagnóstico', 'Save diagnosis', 'Salvar diagnóstico'),
    done: l(
      'Diagnóstico actualizado',
      'Diagnosis updated',
      'Diagnóstico atualizado',
    ),
  },
  patient_contact_update: {
    title: l(
      'Cambio en los datos del paciente',
      "Change to the patient's details",
      'Mudança nos dados do paciente',
    ),
    confirm: l('Guardar datos', 'Save details', 'Salvar dados'),
    done: l('Datos actualizados', 'Details updated', 'Dados atualizados'),
  },
  patient_invite_send: {
    title: l(
      'Invitación para crear su cuenta',
      'Invitation to create their account',
      'Convite para criar a conta',
    ),
    confirm: l('Crear invitación', 'Create invitation', 'Criar convite'),
    done: l('Invitación creada', 'Invitation created', 'Convite criado'),
    history:
      'el doctor confirmó y la invitación se creó: por correo ya se envió; por WhatsApp la envía él con el botón que le quedó en la tarjeta',
  },
};

/** Etiquetas de las filas de la tarjeta. */
export const FIELD = {
  patient: l('Paciente', 'Patient', 'Paciente'),
  when: l('Día y hora', 'Date and time', 'Dia e hora'),
  currentWhen: l('Cita actual', 'Current appointment', 'Consulta atual'),
  newWhen: l('Nuevo horario', 'New time', 'Novo horário'),
  duration: l('Duración', 'Duration', 'Duração'),
  treatment: l('Tratamiento', 'Treatment', 'Tratamento'),
  notes: l('Nota', 'Note', 'Nota'),
  reason: l('Motivo', 'Reason', 'Motivo'),
  from: l('Desde', 'From', 'De'),
  until: l('Hasta', 'Until', 'Até'),
  quote: l('Presupuesto', 'Quote', 'Orçamento'),
  tooth: l('Pieza', 'Tooth', 'Dente'),
  teeth: l('Piezas', 'Teeth', 'Dentes'),
  surfaces: l('Caras', 'Surfaces', 'Faces'),
  quantity: l('Cantidad', 'Quantity', 'Quantidade'),
  price: l('Precio', 'Price', 'Preço'),
  total: l('Total', 'Total', 'Total'),
  date: l('Fecha', 'Date', 'Data'),
  more: l('Otros tratamientos', 'Other treatments', 'Outros tratamentos'),
  phone: l('Teléfono', 'Phone', 'Telefone'),
  email: l('Correo', 'Email', 'E-mail'),
  address: l('Dirección', 'Address', 'Endereço'),
  zona: l('Zona', 'Area', 'Bairro'),
  ciudad: l('Ciudad', 'City', 'Cidade'),
  emergencyName: l(
    'Contacto de emergencia',
    'Emergency contact',
    'Contato de emergência',
  ),
  emergencyPhone: l(
    'Teléfono de emergencia',
    'Emergency phone',
    'Telefone de emergência',
  ),
  emergencyRelationship: l('Parentesco', 'Relationship', 'Parentesco'),
  sendBy: l('Se envía por', 'Sent by', 'Enviado por'),
  sendTo: l('A', 'To', 'Para'),
  adds: l('Se agrega', 'Added', 'Adiciona-se'),
  removes: l('Se quita', 'Removed', 'Remove-se'),
  replaces: l('Reemplaza a', 'Replaces', 'Substitui'),
  medicationAdded: l(
    'Medicación que se agrega',
    'Medication added',
    'Medicação adicionada',
  ),
  medicationRemoved: l(
    'Medicación que se quita',
    'Medication removed',
    'Medicação removida',
  ),
  otherDiseases: l(
    'Otras enfermedades (se suma)',
    'Other conditions (added)',
    'Outras doenças (soma-se)',
  ),
  anesthesia: l(
    'Reacción a la anestesia',
    'Reaction to anaesthesia',
    'Reação à anestesia',
  ),
  pregnancy: l('Embarazo', 'Pregnancy', 'Gravidez'),
};

/** Sí / No / No sabe, como lo muestra la ficha. */
export const TRI_STATE_LABEL = {
  yes: l('Sí', 'Yes', 'Sim'),
  no: l('No', 'No', 'Não'),
  unknown: l('No sabe', 'Does not know', 'Não sabe'),
};

export const CHANNEL_LABEL = {
  email: l('Correo', 'Email', 'E-mail'),
  whatsapp: l('WhatsApp', 'WhatsApp', 'WhatsApp'),
};

/** La consecuencia de confirmar, en una línea. */
export const NOTE = {
  notifiesPatient: l(
    'Se le avisa al paciente si tiene activados los avisos.',
    'The patient is notified if they have alerts turned on.',
    'O paciente é avisado se tiver os avisos ativados.',
  ),
  walkIn: l(
    'Paciente sin cita: se registra ahora y no se le envía aviso.',
    'Walk-in patient: registered now, no notification is sent.',
    'Paciente sem consulta: é registrado agora e não recebe aviso.',
  ),
  outsideHours: l(
    'Queda fuera de tu horario de atención.',
    'It is outside your working hours.',
    'Fica fora do seu horário de atendimento.',
  ),
  cancelFreesSlot: l(
    'El horario queda libre. Se le avisa al paciente si tiene activados los avisos.',
    'The time becomes available. The patient is notified if they have alerts turned on.',
    'O horário fica livre. O paciente é avisado se tiver os avisos ativados.',
  ),
  cancelPaidWeb: l(
    'Es una consulta reservada y pagada por la web: cancelarla no devuelve el pago.',
    'This visit was booked and paid online: cancelling it does not refund the payment.',
    'É uma consulta reservada e paga pelo site: cancelar não devolve o pagamento.',
  ),
  noShow: l(
    'Deja de contar como visita del paciente.',
    "It stops counting as one of the patient's visits.",
    'Deixa de contar como visita do paciente.',
  ),
  undoNoShow: l(
    'La cita vuelve a contar como confirmada.',
    'The appointment counts as confirmed again.',
    'A consulta volta a contar como confirmada.',
  ),
  block: l(
    'En ese horario no se podrán agendar citas.',
    'No appointments can be scheduled in that time.',
    'Nesse horário não será possível agendar consultas.',
  ),
  unblock: l(
    'El horario vuelve a quedar disponible.',
    'The time becomes available again.',
    'O horário volta a ficar disponível.',
  ),
  qrCharge: l(
    'Cada tratamiento se cobra por su saldo completo. El pago queda registrado cuando el banco lo confirma.',
    'Each treatment is charged for its full balance. The payment is recorded once the bank confirms it.',
    'Cada tratamento é cobrado pelo saldo completo. O pagamento fica registrado quando o banco confirma.',
  ),
  fulfillsPlan: l(
    'Cumple un tratamiento de su presupuesto.',
    'It fulfils a treatment in their quote.',
    'Cumpre um tratamento do orçamento.',
  ),
  addsToDebt: l(
    'No estaba en su presupuesto: se suma a lo que debe y el paciente lo ve en su cuenta.',
    'It was not in their quote: it is added to what they owe and the patient sees it in their account.',
    'Não estava no orçamento: é somado ao que deve e o paciente vê na conta dele.',
  ),
  quoteDraft: l(
    'El presupuesto queda en borrador: el paciente no lo ve hasta que lo compartas.',
    'The quote stays as a draft: the patient does not see it until you share it.',
    'O orçamento fica em rascunho: o paciente não vê até você compartilhar.',
  ),
  quoteVisible: l(
    'El paciente ya ve este presupuesto: verá también este cambio.',
    'The patient already sees this quote: they will see this change too.',
    'O paciente já vê este orçamento: verá também esta mudança.',
  ),
  newQuote: l(
    'No tiene un presupuesto abierto: se crea uno nuevo.',
    'They have no open quote: a new one is created.',
    'Não tem orçamento aberto: é criado um novo.',
  ),
  shareQuote: l(
    'El paciente lo verá en su cuenta. Se le avisa si tiene activados los avisos.',
    'The patient will see it in their account. They are notified if they have alerts turned on.',
    'O paciente verá na conta dele. É avisado se tiver os avisos ativados.',
  ),
  restUnchanged: l(
    'Lo demás queda igual.',
    'Everything else stays the same.',
    'O resto fica igual.',
  ),
  phoneLogin: l(
    'Ya tiene cuenta: pasará a entrar con este teléfono.',
    'They already have an account: they will sign in with this phone from now on.',
    'Já tem conta: passará a entrar com este telefone.',
  ),
  inviteExpires: l(
    'El link sirve una sola vez y vence en 1 hora. Si tenía una invitación anterior, deja de servir.',
    'The link works once and expires in 1 hour. Any earlier invitation stops working.',
    'O link serve uma única vez e expira em 1 hora. Se havia um convite anterior, deixa de valer.',
  ),
  inviteByWhatsapp: l(
    'Al confirmar te queda el botón para abrir WhatsApp con el mensaje escrito: lo envías tú.',
    'After you confirm you get a button that opens WhatsApp with the message written: you send it.',
    'Ao confirmar fica o botão para abrir o WhatsApp com a mensagem escrita: você envia.',
  ),
  firstDiagnosis: l(
    'Es su primer diagnóstico.',
    'This is their first diagnosis.',
    'É o primeiro diagnóstico.',
  ),
  diagnosisVersion: l(
    'Se guarda como una corrección: la versión anterior queda en el historial.',
    'It is saved as a correction: the previous version stays in the history.',
    'É salvo como correção: a versão anterior fica no histórico.',
  ),
  newMedicalHistory: l(
    'Todavía no tenía antecedentes cargados: se crean con esto.',
    'They had no medical history yet: it is created with this.',
    'Ainda não tinha antecedentes: são criados com isto.',
  ),
};

/** Las caras de una pieza, como las dice el doctor. */
export const SURFACE: Record<string, Localized> = {
  vestibular: l('vestibular', 'buccal', 'vestibular'),
  palatal: l('palatina', 'palatal', 'palatina'),
  lingual: l('lingual', 'lingual', 'lingual'),
  mesial: l('mesial', 'mesial', 'mesial'),
  distal: l('distal', 'distal', 'distal'),
  occlusal: l('oclusal', 'occlusal', 'oclusal'),
  incisal: l('incisal', 'incisal', 'incisal'),
};

/** Textos con datos adentro: cada uno en sus tres idiomas. */
export const PHRASE = {
  today: l('hoy', 'today', 'hoje'),
  quoteOf: (date: string): Localized =>
    l(`el del ${date}`, `the one from ${date}`, `o de ${date}`),
  planPriceChanges: (from: string, to: string): Localized =>
    l(
      `El presupuesto decía ${from}: pasa a ${to}.`,
      `The quote said ${from}: it becomes ${to}.`,
      `O orçamento dizia ${from}: passa a ${to}.`,
    ),
  lastPeriod: (date: string): Localized =>
    l(
      `última menstruación el ${date}`,
      `last period on ${date}`,
      `última menstruação em ${date}`,
    ),
  noLongerPregnant: l(
    'ya no: se quita la fecha',
    'no longer: the date is removed',
    'não mais: a data é removida',
  ),
  inviteSentTo: (destination: string): Localized =>
    l(
      `enviada por correo a ${destination}`,
      `emailed to ${destination}`,
      `enviado por e-mail para ${destination}`,
    ),
  inviteViaWhatsapp: (name: string): Localized =>
    l(
      `toca «Abrir WhatsApp» para enviársela a ${name}`,
      `tap "Open WhatsApp" to send it to ${name}`,
      `toque em «Abrir WhatsApp» para enviar a ${name}`,
    ),
  quoteTotalChanges: (from: string, to: string): Localized =>
    l(
      `El total del presupuesto pasa de ${from} a ${to}.`,
      `The quote total goes from ${from} to ${to}.`,
      `O total do orçamento passa de ${from} para ${to}.`,
    ),
};

/**
 * Lo que contesta el asistente cuando le piden un cambio en la agenda desde
 * donde solo consulta (WhatsApp, o con las acciones apagadas). El link a la
 * agenda va debajo.
 */
export const AGENDA_IN_PANEL = l(
  'Eso se hace en tu agenda del panel: desde aquí solo puedo consultar. Te dejo el link abajo.',
  'That is done in your schedule in the panel: from here I can only look things up. Here is the link below.',
  'Isso se faz na sua agenda do painel: por aqui só posso consultar. Deixo o link abaixo.',
);

/** Texto de los botones que abren una pantalla del panel. */
export const LINK = {
  agenda: l('Ver en la agenda', 'See it in the schedule', 'Ver na agenda'),
  openAgenda: l('Abrir la agenda', 'Open the schedule', 'Abrir a agenda'),
  patients: l('Ver los pacientes', 'See the patients', 'Ver os pacientes'),
  patientFile: l('Abrir la ficha', 'Open the record', 'Abrir a ficha'),
  patientFinances: l(
    'Ver sus pagos',
    'See their payments',
    'Ver os pagamentos',
  ),
  patientQuote: l('Ver su presupuesto', 'See their quote', 'Ver o orçamento'),
  diagnosis: l(
    'Abrir su diagnóstico',
    'Open their diagnosis',
    'Abrir o diagnóstico',
  ),
  registerTreatment: l(
    'Registrar un tratamiento',
    'Record a treatment',
    'Registrar um tratamento',
  ),
  invite: l('Enviar su registro', 'Send their sign-up', 'Enviar o registro'),
  newPatient: l(
    'Registrar paciente nuevo',
    'Register a new patient',
    'Registrar paciente novo',
  ),
  finances: l('Abrir Finanzas', 'Open Finances', 'Abrir Finanças'),
  receipts: l('Ver los recibos', 'See the receipts', 'Ver os recibos'),
  profile: l('Abrir mi perfil', 'Open my profile', 'Abrir meu perfil'),
  // Para un doctor con permiso de administrador que escribe por WhatsApp sin
  // el número vinculado: por ahí el link sale escrito al final del mensaje,
  // así que su texto es la explicación.
  linkNumberForClinic: l(
    'Lo de la clínica entera te lo respondo con este número vinculado. Vincúlalo en "Mi perfil"',
    'I answer about the whole clinic with this number linked. Link it in "My profile"',
    'O que é da clínica inteira respondo com este número vinculado. Vincule em "Meu perfil"',
  ),
  // Las pantallas del panel del paciente.
  myAppointments: l(
    'Ver mis citas',
    'See my appointments',
    'Ver minhas consultas',
  ),
  myTreatments: l(
    'Ver mis tratamientos',
    'See my treatments',
    'Ver meus tratamentos',
  ),
  myPayments: l('Ver mis pagos', 'See my payments', 'Ver meus pagamentos'),
  myProfile: l('Ver mis datos', 'See my details', 'Ver meus dados'),
  guide: l('Abrir la guía', 'Open the guide', 'Abrir o guia'),
  openWhatsapp: l('Abrir WhatsApp', 'Open WhatsApp', 'Abrir WhatsApp'),
  // Las pantallas del panel del administrador.
  reports: l('Ver reportes', 'See the reports', 'Ver relatórios'),
  doctors: l('Ver doctores', 'See the doctors', 'Ver doutores'),
  doctorFile: l('Abrir su ficha', 'Open their file', 'Abrir a ficha'),
  prices: l('Cambiar precios', 'Change prices', 'Alterar preços'),
  comments: l('Revisar comentarios', 'Review comments', 'Revisar comentários'),
  receiptNumbering: l('Abrir Recibos', 'Open Receipts', 'Abrir Recibos'),
};

/** Lo que dice la tarjeta según cómo terminó. */
export const OUTCOME = {
  expired: l(
    'Esta propuesta venció. Pídemela otra vez.',
    'This proposal expired. Ask me again.',
    'Esta proposta expirou. Peça de novo.',
  ),
  discarded: l('Descartada.', 'Discarded.', 'Descartada.'),
  executing: l('Guardando…', 'Saving…', 'Salvando…'),
  pending: l(
    'Falta que confirmes.',
    'Waiting for you to confirm.',
    'Falta você confirmar.',
  ),
  unexpected: l(
    'No pudimos confirmar si se guardó. Revísalo en el panel antes de intentarlo otra vez.',
    "We couldn't confirm whether it was saved. Check the panel before trying again.",
    'Não conseguimos confirmar se foi salvo. Confira no painel antes de tentar de novo.',
  ),
  gone: l(
    'Eso ya no existe o cambió mientras tanto. Pídemelo otra vez.',
    'That no longer exists or changed in the meantime. Ask me again.',
    'Isso não existe mais ou mudou nesse meio-tempo. Peça de novo.',
  ),
  nothingSaved: l(
    'No se guardó nada.',
    'Nothing was saved.',
    'Nada foi salvo.',
  ),
};

const LOCALE_TAG: Record<ChatLocale, string> = {
  es: 'es-BO',
  en: 'en-GB',
  pt: 'pt-BR',
};

function clinicYear(instant: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIMEZONE,
    year: 'numeric',
  }).format(instant);
}

function dateTime(
  instant: Date,
  locale: ChatLocale,
  now: Date,
  width: 'long' | 'short',
): string {
  // El año solo cuando no es el actual: «martes, 29 de diciembre, 10:30».
  const year = clinicYear(instant) === clinicYear(now) ? undefined : 'numeric';
  return new Intl.DateTimeFormat(LOCALE_TAG[locale] ?? LOCALE_TAG.es, {
    timeZone: CLINIC_TIMEZONE,
    weekday: width,
    day: 'numeric',
    month: width,
    year,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
}

/** Día y hora completos, en el huso de la clínica («martes, 29 de diciembre, 10:30»). */
export function longDateTime(
  instant: Date,
  locale: ChatLocale = 'es',
  now: Date = new Date(),
): string {
  return dateTime(instant, locale, now, 'long');
}

/** Día y hora cortos, para el resultado («mar, 29 dic, 10:30»). */
export function shortDateTime(
  instant: Date,
  locale: ChatLocale = 'es',
  now: Date = new Date(),
): string {
  return dateTime(instant, locale, now, 'short');
}

export function minutesLabel(minutes: number): string {
  return `${minutes} min`;
}

// El mismo formato de montos que el resto del sistema (formatBs del
// frontend): «1.250,00», en cualquier idioma de la interfaz.
const AMOUNT_FORMATTER = new Intl.NumberFormat('es-BO', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Un monto en bolivianos: «Bs. 1.250,00». */
export function bobLabel(amount: number): string {
  return `Bs. ${AMOUNT_FORMATTER.format(amount)}`;
}

/** Un monto en dólares: «USD 50,00». */
export function usdLabel(amount: number): string {
  return `USD ${AMOUNT_FORMATTER.format(amount)}`;
}

/** Un día sin hora, en el huso de la clínica («sábado, 20 de diciembre»). */
export function longDate(
  instant: Date,
  locale: ChatLocale = 'es',
  now: Date = new Date(),
): string {
  const year = clinicYear(instant) === clinicYear(now) ? undefined : 'numeric';
  return new Intl.DateTimeFormat(LOCALE_TAG[locale] ?? LOCALE_TAG.es, {
    timeZone: CLINIC_TIMEZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year,
  }).format(instant);
}

/** Un día corto, para nombrar un presupuesto («12 dic 2026»). */
export function shortDate(instant: Date, locale: ChatLocale = 'es'): string {
  return new Intl.DateTimeFormat(LOCALE_TAG[locale] ?? LOCALE_TAG.es, {
    timeZone: CLINIC_TIMEZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(instant);
}
