import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AppointmentAgendaItem } from '../../../appointments/models/appointment.model';
import type { PatientBrief } from '../../../patients/models/patient-brief.model';
import { clinicToday } from '../../../../shared/utils/clinic-date.util';
import { telHref, whatsappHref } from '../../../../shared/utils/contact-links.util';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';
import { panelMoney } from '../../utils/day-band';
import type { DayBandAppointment, DayClockState, DayLink } from '../../utils/day-band';

/**
 * Cómo viene un dato que carga aparte de la agenda (antecedentes, saldos).
 * 'missing': la respuesta cargó bien pero no trae a este paciente (su ficha ya
 * no está, por ejemplo porque la dieron de baja).
 */
export type PanelLoadState = 'loading' | 'ready' | 'error' | 'missing';

const PATIENTS_ROUTE = '/dashboard/pacientes';
const FINANCES_ROUTE = '/dashboard/finanzas';
const AGENDA_ROUTE = '/dashboard/agenda';
const DEFAULT_TREATMENT = 'Consulta odontológica';
/** Antecedentes o medicamentos que se listan por fila; el resto se cuenta ("+2 más") y se ve en la ficha. */
const MAX_LISTED = 3;
/** Con cuatro acciones secundarias, en el celular van dos filas de dos. */
const PAIRED_ACTIONS = 4;

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  doctor: 'Agendada por el doctor',
  public_web: 'Consulta reservada por la web',
  whatsapp: 'Reservada por WhatsApp',
};

type ActionKind =
  'treatment' | 'diagnosis' | 'charge' | 'file' | 'book' | 'record' | 'call' | 'whatsapp';

/** 'pending': todavía no se sabe (falta un dato que está cargando); 'none': no hay ninguna. */
type PrimaryKind = ActionKind | 'pending' | 'none';

interface ActionText {
  readonly label: string;
  /** Ícono de Material Symbols; vacío en WhatsApp, que lleva su propio logo. */
  readonly icon: string;
}

const ACTION_TEXTS: Readonly<Record<ActionKind, ActionText>> = {
  treatment: { label: 'Registrar tratamiento', icon: 'healing' },
  diagnosis: { label: 'Registrar diagnóstico', icon: 'dentistry' },
  charge: { label: 'Cobrar', icon: 'payments' },
  file: { label: 'Ver ficha', icon: 'folder_shared' },
  book: { label: 'Agendar otra cita', icon: 'event' },
  record: { label: 'Registrar ficha', icon: 'person_add' },
  call: { label: 'Llamar', icon: 'call' },
  whatsapp: { label: 'WhatsApp', icon: '' },
};

/** Una acción del panel: enlace dentro del panel o de contacto (llamar, WhatsApp). */
interface PanelAction extends ActionText {
  readonly kind: ActionKind;
  /** Destino dentro del panel; null en llamar y WhatsApp. */
  readonly link: DayLink | null;
  /** `tel:` o wa.me; null si navega dentro del panel. */
  readonly href: string | null;
}

interface Contact {
  readonly phone: string | null;
  readonly call: string | null;
  readonly whatsapp: string | null;
}

/** Lo que decide las acciones: el estado por reloj y lo que se sabe del paciente. */
interface PanelContext {
  readonly appointmentId: string;
  readonly state: DayClockState;
  readonly patientId: string | null;
  readonly briefState: PanelLoadState;
  readonly balanceState: PanelLoadState;
  /** La ficha existe y no tiene ningún diagnóstico. */
  readonly lacksDiagnosis: boolean;
  /** Tiene saldo pendiente; false si los saldos no cargaron. */
  readonly owes: boolean;
  /** Hoy ya se le registró un tratamiento. */
  readonly treatedToday: boolean;
}

type FactTone = 'plain' | 'owed';

/** Un dato del panel: "Saldo · Debe Bs. 1,170.00". */
interface Fact {
  readonly key: string;
  readonly label: string;
  readonly state: PanelLoadState;
  readonly text: string;
  readonly tone: FactTone;
  /** Ocupa el renglón entero (las notas). */
  readonly wide: boolean;
  /** Antecedentes o medicamentos que no entraron en la lista: enlace "+N más" a la ficha. */
  readonly more: number;
  /** Lo que lee el lector de pantalla en ese enlace. */
  readonly moreLabel: string;
  /** Lleva "Reintentar" al lado. */
  readonly retry: boolean;
}

function fact(key: string, label: string, text: string, extra: Partial<Fact> = {}): Fact {
  return {
    key,
    label,
    state: 'ready',
    text,
    tone: 'plain',
    wide: false,
    more: 0,
    moreLabel: '',
    retry: false,
    ...extra,
  };
}

function loadingFact(key: string, label: string): Fact {
  return fact(key, label, '', { state: 'loading' });
}

function patientLink(patientId: string, page = ''): DayLink {
  return { route: `${PATIENTS_ROUTE}/${patientId}${page}`, queryParams: null };
}

function linkOf(
  kind: ActionKind,
  { appointmentId, patientId }: Pick<PanelContext, 'appointmentId' | 'patientId'>,
): DayLink | null {
  if (kind === 'record') {
    // Con la cita: la ficha empieza con su nombre y su teléfono, y la cita queda unida a ella.
    return { route: `${PATIENTS_ROUTE}/nuevo`, queryParams: { cita: appointmentId } };
  }
  if (patientId === null) {
    return null;
  }
  switch (kind) {
    case 'treatment':
      return patientLink(patientId, '/tratamiento');
    case 'diagnosis':
      return { ...patientLink(patientId, '/diagnostico'), queryParams: { modo: 'registrar' } };
    case 'charge':
      return { route: FINANCES_ROUTE, queryParams: { paciente: patientId } };
    case 'file':
      return patientLink(patientId);
    case 'book':
      return { route: AGENDA_ROUTE, queryParams: { agendar: patientId } };
    default:
      return null;
  }
}

function hrefOf(kind: ActionKind, contact: Contact): string | null {
  if (kind === 'call') {
    return contact.call;
  }
  return kind === 'whatsapp' ? contact.whatsapp : null;
}

/** null si la acción no tiene a dónde ir (por ejemplo, llamar sin un teléfono usable). */
function toAction(kind: ActionKind, ctx: PanelContext, contact: Contact): PanelAction | null {
  const link = linkOf(kind, ctx);
  const href = hrefOf(kind, contact);
  if (link === null && href === null) {
    return null;
  }
  return { kind, ...ACTION_TEXTS[kind], link, href };
}

/** "Cobrar" si debe; si no, "Ver ficha". Con los saldos sin cargar, "Cobrar" no es la principal. */
function moneyPrimary(ctx: PanelContext): PrimaryKind {
  if (ctx.balanceState === 'loading') {
    return 'pending';
  }
  return ctx.owes ? 'charge' : 'file';
}

/** Ya atendida y con diagnóstico: registrar lo de hoy y, si ya está, cobrar o ver la ficha. */
function attendedPrimary(ctx: PanelContext): PrimaryKind {
  if (ctx.balanceState === 'loading') {
    return 'pending';
  }
  return ctx.treatedToday ? moneyPrimary(ctx) : 'treatment';
}

/**
 * La acción principal según el estado. Sin ficha, registrarla; "No asistió",
 * agendar otra; "Después", cobrar o ver la ficha. En las demás manda el
 * diagnóstico: sin él no se puede registrar un tratamiento.
 */
function primaryKind(ctx: PanelContext): PrimaryKind {
  if (ctx.patientId === null) {
    return 'record';
  }
  if (ctx.briefState === 'missing') {
    // Sin ficha no hay a dónde ir: quedan llamar y WhatsApp.
    return 'none';
  }
  if (ctx.state === 'no_show') {
    return 'book';
  }
  if (ctx.state === 'later') {
    return moneyPrimary(ctx);
  }
  if (ctx.briefState === 'loading') {
    return 'pending';
  }
  if (ctx.briefState === 'error') {
    return 'file';
  }
  if (ctx.lacksDiagnosis) {
    return 'diagnosis';
  }
  return ctx.state === 'attended' ? attendedPrimary(ctx) : 'treatment';
}

function secondaryKinds(ctx: PanelContext): ActionKind[] {
  if (ctx.patientId === null || ctx.briefState === 'missing') {
    return ['call', 'whatsapp'];
  }
  switch (ctx.state) {
    case 'no_show':
      return ['call', 'whatsapp', 'file'];
    case 'attended':
      return ['file', 'charge', 'whatsapp'];
    case 'later':
      return ['file', 'call', 'whatsapp'];
    default:
      return ['file', 'call', 'whatsapp', 'charge'];
  }
}

/** Una fila con hasta tres nombres; el resto se cuenta ("+2 más") y lleva a la ficha. */
function listFact(key: string, label: string, items: readonly string[], topic: string): Fact {
  const more = Math.max(items.length - MAX_LISTED, 0);
  return fact(key, label, items.slice(0, MAX_LISTED).join(', '), {
    more,
    moreLabel: `+${more} más. Ver ${topic} en la ficha`,
  });
}

/** Los antecedentes en el orden en que importan: la reacción a la anestesia y el embarazo primero. */
function historyItems(brief: PatientBrief): string[] {
  const other = brief.otherDiseases?.trim() ?? '';
  return [
    ...(brief.anesthesiaReactions === true ? ['Reacción a la anestesia'] : []),
    ...(brief.pregnant ? ['Embarazo'] : []),
    ...brief.conditions,
    ...(other === '' ? [] : [other]),
  ];
}

function medicationsOf(brief: PatientBrief): string[] {
  return brief.medications.map((name) => name.trim()).filter((name) => name !== '');
}

/**
 * Antecedentes y medicamentos, cada uno en su fila. Sin registro, "Todavía no
 * registrados"; con registro y nada cargado (ni medicamentos), "Ninguno
 * registrado". No es lo mismo: es un dato de seguridad. Con solo
 * medicamentos va solo su fila, que "Ninguno registrado" contradiría.
 */
function medicalFacts(brief: PatientBrief): Fact[] {
  if (!brief.hasMedicalHistory) {
    return [fact('history', 'Antecedentes', 'Todavía no registrados')];
  }
  const items = historyItems(brief);
  const medications = medicationsOf(brief);
  const facts: Fact[] = [];
  if (items.length > 0) {
    facts.push(listFact('history', 'Antecedentes', items, 'los antecedentes'));
  }
  if (medications.length > 0) {
    facts.push(listFact('medications', 'Medicamentos', medications, 'los medicamentos'));
  }
  return facts.length > 0 ? facts : [fact('history', 'Antecedentes', 'Ninguno registrado')];
}

/** Fecha de la última visita como "06/10/2026", en el día de Bolivia. */
function visitDate(iso: string): string {
  const [year, month, day] = clinicToday(new Date(iso)).split('-');
  return `${day}/${month}/${year}`;
}

function historyFacts(state: PanelLoadState, brief: PatientBrief | null): Fact[] {
  if (state === 'loading') {
    return [loadingFact('history', 'Antecedentes'), loadingFact('visit', 'Última visita')];
  }
  if (state === 'error' || brief === null) {
    // Nunca "Ninguno registrado" ante un error: es un dato de seguridad.
    return [
      fact('history', 'Antecedentes', 'No se pudieron cargar.', { state: 'error', retry: true }),
      fact('visit', 'Última visita', 'No se pudo cargar.', { state: 'error' }),
    ];
  }
  const visit = brief.lastVisit ? visitDate(brief.lastVisit.date) : 'Primera visita';
  return [...medicalFacts(brief), fact('visit', 'Última visita', visit)];
}

/** En una cita ya atendida de un paciente con ficha importa lo de hoy, no el contacto. */
function showsPhone(ctx: PanelContext): boolean {
  return ctx.patientId === null || ctx.state !== 'attended' || ctx.briefState === 'missing';
}

function balanceFact(state: PanelLoadState, owed: number): Fact {
  if (state === 'loading') {
    return loadingFact('balance', 'Saldo');
  }
  if (state === 'error') {
    return fact('balance', 'Saldo', 'No se pudo consultar', { state: 'error' });
  }
  return owed > 0
    ? fact('balance', 'Saldo', `Debe ${panelMoney(owed)}`, { tone: 'owed' })
    : fact('balance', 'Saldo', 'Al día');
}

/** "Hoy": si ya se le registró un tratamiento (sale de la fecha del último, junto con los saldos). */
function todayFact(state: PanelLoadState, treatedToday: boolean): Fact {
  if (state === 'loading') {
    return loadingFact('today', 'Hoy');
  }
  if (state === 'error') {
    return fact('today', 'Hoy', 'No se pudo consultar', { state: 'error' });
  }
  return fact(
    'today',
    'Hoy',
    treatedToday ? 'Tratamiento registrado' : 'Todavía no registraste nada',
  );
}

/**
 * El paciente elegido en la franja del Inicio del doctor: quién es, a qué
 * viene, lo que hay que saber antes de atenderlo y lo que se puede hacer.
 * Solo dibuja y enlaza: las acciones que navegan son enlaces; lo poco
 * frecuente de la cita (No asistió, Reprogramar, Cancelar) vive en la hoja
 * de detalle, que se pide con "Más opciones de la cita".
 */
@Component({
  selector: 'app-day-patient-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, WhatsappIconComponent],
  templateUrl: './day-patient-panel.html',
  styleUrl: './day-patient-panel.scss',
})
export class DayPatientPanelComponent {
  /** La cita elegida, como la dibuja la franja; null mientras carga la jornada. */
  readonly appointment = input.required<DayBandAppointment | null>();
  /** La misma cita tal como viene de la agenda (teléfono, notas, origen). */
  readonly item = input.required<AppointmentAgendaItem | null>();
  /** Antecedentes, diagnóstico y última visita del paciente; null si no hay. */
  readonly brief = input<PatientBrief | null>(null);
  readonly briefState = input<PanelLoadState>('ready');
  /** Se están pidiendo otra vez: el "Reintentar" dice "Reintentando…" y no vuelve a pedir. */
  readonly briefsBusy = input(false);
  /** Lo que debe el paciente; null si no se sabe. */
  readonly owed = input<number | null>(null);
  /** Hoy ya se le registró un tratamiento; null si no se sabe. */
  readonly treatedToday = input<boolean | null>(null);
  readonly balanceState = input<PanelLoadState>('ready');

  /** Volver a pedir antecedentes y diagnósticos. */
  readonly retryBriefs = output<void>();
  /** Abrir la hoja de detalle de la cita (su id). */
  readonly moreOptions = output<string>();

  /** Una respuesta sin este paciente no dice nada de él: se trata como no cargada. */
  private readonly briefStatus = computed<PanelLoadState>(() =>
    this.briefState() === 'ready' && this.brief() === null ? 'error' : this.briefState(),
  );

  private readonly context = computed<PanelContext | null>(() => {
    const appointment = this.appointment();
    if (!appointment) {
      return null;
    }
    const balanceState = this.balanceState();
    return {
      appointmentId: appointment.id,
      state: appointment.state,
      patientId: appointment.patientId,
      briefState: this.briefStatus(),
      balanceState,
      lacksDiagnosis: this.brief()?.dentalExamsCount === 0,
      owes: balanceState === 'ready' && (this.owed() ?? 0) > 0,
      treatedToday: this.treatedToday() === true,
    };
  });

  private readonly contact = computed<Contact>(() => {
    const item = this.item();
    const appointment = this.appointment();
    const phone = item?.patientPhone ?? item?.guestPhone ?? null;
    const greeting = appointment?.firstName ? `Hola ${appointment.firstName}` : 'Hola';
    return {
      phone,
      call: telHref(phone),
      // Sin emoji: wa.me los rompe.
      whatsapp: whatsappHref(
        phone,
        `${greeting}, te escribimos de la Clínica Guizada Aliaga por tu cita de hoy a las ${appointment?.time ?? ''}.`,
      ),
    };
  });

  protected readonly treatment = computed(() => {
    const name = this.item()?.treatmentName?.trim() ?? '';
    return name === '' ? DEFAULT_TREATMENT : name;
  });

  private readonly primaryKind = computed<PrimaryKind | null>(() => {
    const ctx = this.context();
    return ctx ? primaryKind(ctx) : null;
  });

  /** La principal es una barra gris mientras falta el dato que la decide. */
  protected readonly primaryPending = computed(() => this.primaryKind() === 'pending');

  protected readonly primary = computed<PanelAction | null>(() => {
    const kind = this.primaryKind();
    const ctx = this.context();
    if (!ctx || kind === null || kind === 'pending' || kind === 'none') {
      return null;
    }
    return toAction(kind, ctx, this.contact());
  });

  protected readonly secondary = computed<PanelAction[]>(() => {
    const ctx = this.context();
    if (!ctx) {
      return [];
    }
    const main = this.primaryKind();
    const contact = this.contact();
    return secondaryKinds(ctx)
      .filter((kind) => kind !== main && (kind !== 'charge' || ctx.owes))
      .map((kind) => toAction(kind, ctx, contact))
      .filter((action): action is PanelAction => action !== null);
  });

  /** En el celular: secundarias en una fila; con cuatro, dos filas de dos. */
  protected readonly perRow = computed(() => {
    const count = this.secondary().length;
    return count === PAIRED_ACTIONS ? 2 : Math.max(count, 1);
  });

  protected readonly facts = computed<Fact[]>(() => {
    const ctx = this.context();
    if (!ctx) {
      return [];
    }
    const facts = ctx.patientId === null ? [] : this.recordFacts(ctx);
    const item = this.item();
    const phone = this.contact().phone;
    if (phone && showsPhone(ctx)) {
      facts.push(fact('phone', 'Teléfono', phone));
    }
    if (ctx.patientId === null) {
      facts.push(fact('origin', 'Origen', SOURCE_LABELS[item?.source ?? ''] ?? 'Reserva'));
    }
    const notes = item?.notes?.trim() ?? '';
    if (notes !== '') {
      facts.push(fact('notes', 'Notas', notes, { wide: true }));
    }
    return facts;
  });

  /** Los datos que solo tiene un paciente con ficha, según el estado de la cita. */
  private recordFacts(ctx: PanelContext): Fact[] {
    if (ctx.briefState === 'missing') {
      // Sin ficha no hay saldo ni registro de hoy que mostrar: solo por qué.
      return [fact('history', 'Antecedentes', 'La ficha ya no está disponible.')];
    }
    const balance = balanceFact(ctx.balanceState, this.owed() ?? 0);
    if (ctx.state === 'no_show') {
      return [balance];
    }
    if (ctx.state !== 'attended') {
      return [...historyFacts(ctx.briefState, this.brief()), balance];
    }
    const facts = [todayFact(ctx.balanceState, ctx.treatedToday)];
    if (ctx.briefState === 'ready' && ctx.lacksDiagnosis) {
      facts.push(fact('diagnosis', 'Diagnóstico', 'Todavía no está registrado'));
    }
    return [...facts, balance];
  }

  /**
   * No se pudo revisar si tiene diagnóstico: se avisa en los estados donde de
   * eso depende la acción principal (que pasa a ser "Ver ficha").
   */
  protected readonly diagnosisUnknown = computed(() => {
    const ctx = this.context();
    return (
      ctx !== null &&
      ctx.patientId !== null &&
      ctx.briefState === 'error' &&
      ctx.state !== 'later' &&
      ctx.state !== 'no_show'
    );
  });

  /** En una cita atendida no hay fila de antecedentes: el aviso lleva su "Reintentar". */
  protected readonly retryInNote = computed(() => this.context()?.state === 'attended');

  /** La ficha, para ver los antecedentes que no entraron en la lista. */
  protected readonly fileLink = computed(() => {
    const patientId = this.context()?.patientId ?? null;
    return patientId === null ? null : patientLink(patientId);
  });

  /** "Agendar otra cita", discreto, cuando la cita ya fue atendida (y la ficha sigue). */
  protected readonly bookAgain = computed(() => {
    const ctx = this.context();
    return ctx?.state === 'attended' && ctx.briefState !== 'missing'
      ? linkOf('book', ctx)
      : null;
  });

  /** "Reintentar": mientras ya está pidiendo, otro toque no hace nada. */
  protected retry(): void {
    if (!this.briefsBusy()) {
      this.retryBriefs.emit();
    }
  }
}
