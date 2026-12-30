import { richText } from '../../shared/utils/rich-text.util';
import type { GuideRole, GuideTask, GuideTopic } from './guide.model';

/**
 * Lo que explica el paso «Tu panel». Entre asteriscos van los nombres exactos
 * de los botones: si cambia uno en su pantalla, se cambia también aquí.
 */
function task(title: string, ...steps: string[]): GuideTask {
  return { title, steps: steps.map((text) => ({ parts: richText(text) })) };
}

const DOCTOR_TOPICS: readonly GuideTopic[] = [
  {
    icon: 'calendar_month',
    title: 'Agenda',
    summary: 'Tus citas de cada día.',
    link: { label: 'Ir a Agenda', path: '/dashboard/agenda' },
    tasks: [
      task(
        'Agendar una cita',
        'Entra a *Agenda* y busca el día. En el celular, desliza la fila de los días para llegar a los que siguen y toca el que quieras.',
        'Toca un horario libre.',
        'Elige el paciente.',
        'Revisa la hora y la duración, y toca *Agendar cita*.',
      ),
      task(
        'Dar hora a alguien que todavía no es paciente',
        'En *Agenda*, toca un horario libre y elige *Paciente nuevo*.',
        'Escribe su nombre y su apellido, y su teléfono si lo tienes. Toca *Agendar cita*.',
        'Cuando llegue, toca su cita y después *Registrar su ficha*.',
        'Si resulta que ya era paciente, toca *Ya tiene ficha* y búscalo.',
      ),
      task(
        'Cambiar una cita de horario',
        'En *Agenda*, toca la cita y después *Reprogramar*.',
        'Toca el horario nuevo.',
        'Confirma con *Reprogramar*.',
      ),
      task('Cancelar una cita', 'En *Agenda*, toca la cita y después *Cancelar cita*.', 'Confirma con *Sí, cancelar cita*.'),
      task(
        'Marcar que un paciente no vino',
        'Cuando ya pasó la hora, toca la cita en *Agenda*.',
        'Toca *No asistió*.',
        'Si te equivocaste, vuelve a tocar la cita y elige *Deshacer "No asistió"*.',
      ),
      task(
        'Apartar un horario en el que no atiendes',
        'En *Agenda*, toca *Bloquear horario*.',
        'Elige el día y las horas, o *Todo el día*.',
        'Guarda con *Bloquear horario*. Nadie puede reservar ahí.',
      ),
    ],
  },
  {
    icon: 'groups',
    title: 'Pacientes',
    summary: 'Sus fichas, diagnósticos, presupuestos y tratamientos.',
    link: { label: 'Ir a Pacientes', path: '/dashboard/pacientes' },
    tasks: [
      task(
        'Registrar un paciente',
        'Entra a *Pacientes* y toca *Nuevo paciente*.',
        'Completa sus datos, antecedentes e higiene bucal. Avanza con *Siguiente*.',
        'La ficha se guarda al llegar a *Higiene bucal*. Si sales después, la retomas desde su *Ficha* con *Registrar diagnóstico*.',
        'Marca su diagnóstico en el odontograma y toca *Guardar examen dental*. En el celular puedes acercar los dientes con dos dedos.',
      ),
      task(
        'Registrar a un niño',
        'Regístralo igual que a los demás, pero deja vacío *Teléfono*: cada número es de una sola persona.',
        'Escribe el número de su mamá o su papá en el contacto de emergencia.',
        'Desde su ficha, *Llamar* y *WhatsApp* usan ese número.',
      ),
      task(
        'Darle acceso a su cuenta',
        'Abre su *Ficha* y baja hasta *Cuenta en la web*.',
        'Toca *Enviar registro*.',
        'Elige *Enviar por WhatsApp* o *Enviar por email*. Con ese enlace crea su cuenta: dura 1 hora.',
        'Si se registró pero nunca pudo entrar, toca *Enviar registro de nuevo* en el mismo lugar.',
      ),
      task(
        'Hacer su presupuesto',
        'Abre su *Ficha* y toca *Presupuesto*. Si no aparece, primero toca *Registrar diagnóstico*.',
        'Elige cada tratamiento y toca *Agregar al presupuesto*.',
        'Toca *Guardar y compartir* para que el paciente lo vea en su cuenta.',
      ),
      task(
        'Registrar un tratamiento hecho',
        'Abre su *Ficha* y toca *Registrar tratamiento*.',
        'Si estaba en el presupuesto, toca *Registrar* a su lado.',
        'Si no, toca el diente en el odontograma, elige el tratamiento y toca *Registrar*.',
        'Termina con *Finalizar*.',
      ),
      task(
        'Corregir su teléfono',
        'Abre su *Ficha* y toca *Cambiar*, junto al número.',
        'Escribe el nuevo y toca *Guardar*, o *Quitar teléfono* si no es suyo.',
      ),
    ],
  },
  {
    icon: 'payments',
    title: 'Finanzas',
    summary: 'Quién debe, los cobros y los recibos.',
    link: { label: 'Ir a Finanzas', path: '/dashboard/finanzas' },
    tasks: [
      task(
        'Cobrar en efectivo',
        'Entra a *Finanzas*, elige el paciente y toca *Cobrar*.',
        'Marca los tratamientos que paga.',
        'Toca *Registrar pago de Bs. … en efectivo*.',
      ),
      task(
        'Cobrar solo una parte',
        'Entra a *Finanzas*, elige el paciente y toca *Cobrar*.',
        'Marca el tratamiento y cambia el monto por lo que paga hoy. Abajo dice el saldo pendiente.',
        'Termina el cobro en efectivo o con QR. El recibo dice cuánto pagó a cuenta y su saldo pendiente.',
      ),
      task(
        'Cobrar con QR',
        'Entra a *Finanzas*, elige el paciente y toca *Cobrar*.',
        'Elige *QR BANECO*, marca los tratamientos y toca *Generar QR de Bs. …*.',
        'Muéstrale el QR al paciente.',
        'Cuando haya pagado, toca *Verificar pago*.',
      ),
      task(
        'Imprimir un recibo',
        'Al terminar de cobrar, toca *Imprimir recibo*.',
        'Para uno anterior, entra a *Finanzas* y toca *Recibos*.',
      ),
    ],
  },
  {
    icon: 'person',
    title: 'Mi perfil',
    summary: 'Tu horario, tu teléfono y lo que se ve de ti en la web.',
    link: { label: 'Ir a Mi perfil', path: '/dashboard/perfil' },
    tasks: [
      task(
        'Poner o cambiar tu horario',
        'Entra a *Mi perfil*, desde tu nombre o tu foto.',
        'En *Horario de atención*, toca *Cambiar* o *Agregar*.',
        'Pon las horas de cada día y toca *Guardar*. Los pacientes solo pueden reservar en ese horario.',
      ),
      task(
        'Cambiar tu teléfono',
        'Entra a *Mi perfil*, desde tu nombre o tu foto.',
        'En *Teléfono*, toca *Cambiar*, escribe el nuevo y toca *Guardar*.',
      ),
    ],
  },
  {
    icon: 'chat',
    title: 'Asistente',
    summary: 'Responde sobre tu agenda, tus pacientes y tus cobros.',
    link: null,
    tasks: [
      task(
        'Preguntarle algo',
        'Toca el botón redondo de abajo a la derecha. Está en todas las pantallas.',
        'Escribe como le hablarías a una persona: *¿Qué citas tengo mañana?*, *¿Cuánto debe Ana Pérez?* o *¿Cuánto cobré hoy?*',
      ),
    ],
  },
];

const PATIENT_TOPICS: readonly GuideTopic[] = [
  {
    icon: 'calendar_month',
    title: 'Citas',
    summary: 'Tus próximas citas y las que ya tuviste.',
    link: { label: 'Ir a Citas', path: '/dashboard/citas' },
    tasks: [
      task(
        'Ver tu próxima cita',
        'Está en *Inicio*, con el día, la hora y tu doctor.',
        'Toca *Cómo llegar* para abrir el mapa.',
        'En *Citas* están todas, también las pasadas.',
      ),
      task(
        'Pedir una cita',
        'Entra a *Citas* y toca *Pedir cita*.',
        'Se abre el WhatsApp de tu doctor con el mensaje escrito: envíalo.',
        'Tu doctor te responde con el horario.',
      ),
      task(
        'Cambiar o cancelar una cita',
        'Entra a *Citas* y toca *Cambiar o cancelar* en la cita.',
        'Se abre el WhatsApp del doctor de esa cita con los datos ya escritos: envía el mensaje.',
      ),
    ],
  },
  {
    icon: 'dentistry',
    title: 'Tratamientos',
    summary: 'Lo que te hicieron en la clínica.',
    link: { label: 'Ir a Tratamientos', path: '/dashboard/tratamientos' },
    tasks: [
      task(
        'Ver tus tratamientos',
        'Entra a *Tratamientos* para ver los que ya te hicieron.',
        'Los que faltan están en *Inicio*, en *Pendientes*.',
      ),
    ],
  },
  {
    icon: 'payments',
    title: 'Pagos',
    summary: 'Tu presupuesto, tu saldo pendiente y tus recibos.',
    link: { label: 'Ir a Pagos', path: '/dashboard/pagos' },
    tasks: [
      task(
        'Pagar con QR',
        'Entra a *Pagos* y marca lo que quieres pagar.',
        'Toca *Pagar Bs. … con QR*.',
        'Toca *Descargar QR* y ábrelo en la app de tu banco.',
        'Cuando hayas pagado, vuelve y toca *Ya pagué, verificar*.',
      ),
      task(
        'Ver tu recibo',
        'Entra a *Pagos* y busca el pago en la lista.',
        'Toca *Ver recibo*. Desde ahí lo puedes guardar o imprimir.',
      ),
    ],
  },
  {
    icon: 'person',
    title: 'Mis datos',
    summary: 'Tu contacto y tu historia clínica inicial.',
    link: { label: 'Ir a Mis datos', path: '/dashboard/mis-datos' },
    tasks: [
      task(
        'Cambiar tu teléfono o tu correo',
        'Entra a *Mis datos*.',
        'Corrige el dato y toca *Guardar mis datos*.',
        'El dato con el que entras a tu cuenta lo cambia la clínica: toca *Pídeselo a la clínica*.',
      ),
    ],
  },
  {
    icon: 'chat',
    title: 'Asistente',
    summary: 'Responde sobre tus citas, tus tratamientos y tus pagos.',
    link: null,
    tasks: [
      task(
        'Preguntarle algo',
        'Toca el botón redondo de abajo a la derecha. Está en todas las pantallas.',
        'Escribe como le hablarías a una persona: *¿Cuándo es mi próxima cita?* o *¿Cuánto debo?*',
      ),
      task(
        'Escribirle por WhatsApp',
        'Entra a *Mis datos* y busca *Asistente por WhatsApp*.',
        'Toca *Vincular mi WhatsApp* y después *Abrir WhatsApp*.',
        'Envía el mensaje que ya va escrito. Desde ese número el asistente sabe que eres tú.',
      ),
    ],
  },
];

export const GUIDE_TOPICS: Record<GuideRole, readonly GuideTopic[]> = {
  odontologist: DOCTOR_TOPICS,
  patient: PATIENT_TOPICS,
};
