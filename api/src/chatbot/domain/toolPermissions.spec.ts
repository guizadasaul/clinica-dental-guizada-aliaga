import { UserRole } from '../../auth/domain/value-objects/UserRole';
import type { ChatActor } from './ChatActor';
import { ChatChannel } from './ChatChannel';
import { assuranceAtLeast, CHANNEL_ASSURANCE } from './ToolContext';
import type { ChannelAssurance, ToolContext } from './ToolContext';
import {
  DELEGATED_TO_DOCTORS,
  isKnownToolName,
  isProposalTool,
  isToolAllowed,
  proposalsReachable,
  replacedFeature,
  TOOL_NAMES,
  TOOL_REQUIREMENTS,
  toolFeatures,
  toolsAllowedFor,
} from './toolPermissions';

type Where = Pick<ToolContext, 'channel' | 'assurance'>;

const anonymous: ChatActor = { kind: 'anonymous' };
/** Sesión iniciada en la web: la identidad más cierta. */
const WEB: Where = { channel: ChatChannel.WEB, assurance: 'session' };
/** Visitante de la landing. */
const WEB_PUBLIC: Where = { channel: ChatChannel.WEB, assurance: 'none' };
/** WhatsApp, número vinculado con un código desde la sesión. */
const WA_LINKED: Where = { channel: ChatChannel.WHATSAPP, assurance: 'linked' };
/** WhatsApp, número que solo coincide con el del perfil. */
const WA_PHONE: Where = { channel: ChatChannel.WHATSAPP, assurance: 'phone' };

function userActor(role: UserRole): ChatActor {
  return {
    kind: 'user',
    userId: 'user-1',
    role,
    patientId: role === UserRole.PATIENT ? 'patient-1' : null,
  };
}

const doctor = userActor(UserRole.ODONTOLOGIST);
const patient = userActor(UserRole.PATIENT);

const PUBLIC_TOOLS = [
  'get_clinic_info',
  'get_faq',
  'list_services',
  'list_doctors',
  'get_available_slots',
];
const PATIENT_TOOLS = [
  'get_my_next_appointment',
  'get_my_appointments',
  'get_my_visits',
  'get_my_quotes',
  'get_my_balance',
  'get_my_treatments',
  'get_my_pending_treatments',
  'create_my_qr_payment',
  'check_my_qr_payment',
  'cancel_my_qr_payment',
  // No cambian nada: el botón a su doctor y a una pantalla de su panel.
  'contact_my_doctor',
  'get_my_panel_link',
];
/** Su propia historia clínica: identidad comprobada y el interruptor de la historia clínica. */
const PATIENT_CLINICAL_TOOLS = ['get_my_clinical_record'];
/** Lo que el doctor ya veía con el número de su perfil. */
const DOCTOR_BASIC_TOOLS = [
  'get_my_agenda',
  'get_my_next_patient',
  'get_my_free_slots',
  'find_patients',
  'get_patient_summary',
  'get_my_patients_with_balance',
  'get_my_monthly_stats',
  'get_my_top_treatments',
  'get_panel_link',
];
/** Datos de cualquier paciente o del dinero de la clínica. */
const DOCTOR_VERIFIED_TOOLS = [
  'get_patient_treatments',
  'get_patient_payments',
  'get_payments_received',
];
/** La historia clínica: identidad comprobada y, además, su propio interruptor. */
const DOCTOR_CLINICAL_READ_TOOLS = ['get_patient_clinical_record'];
/** Cambios a la historia clínica y a los datos del paciente: propuestas con los dos interruptores. */
const DOCTOR_CLINICAL_PROPOSAL_TOOLS = [
  'propose_medical_history_update',
  'propose_diagnosis_update',
  'propose_patient_update',
  'propose_patient_invite',
];
/** Las que cambian datos: solo dejan una propuesta. */
const DOCTOR_PROPOSAL_TOOLS = [
  'propose_appointment',
  'propose_appointment_change',
  'propose_time_block',
  'propose_qr_charge',
  'propose_treatment_record',
  'propose_quote_change',
  ...DOCTOR_CLINICAL_PROPOSAL_TOOLS,
];
/** Donde no se puede proponer: en su lugar, solo el link a la pantalla del panel. */
const DOCTOR_STAND_IN_TOOLS = ['agenda_change_link'];
const DOCTOR_TOOLS = [
  ...DOCTOR_BASIC_TOOLS,
  ...DOCTOR_VERIFIED_TOOLS,
  ...DOCTOR_CLINICAL_READ_TOOLS,
  ...DOCTOR_PROPOSAL_TOOLS,
  ...DOCTOR_STAND_IN_TOOLS,
];
/** Lo que el administrador ve aunque solo se lo reconozca por el número de su perfil. */
const ADMIN_BASIC_TOOLS = [
  'get_clinic_agenda',
  // No lee nada: deja el link a una pantalla de su panel.
  'admin_panel_link',
];
/** Los números de la clínica entera: sesión o número vinculado. */
const ADMIN_VERIFIED_TOOLS = [
  'get_clinic_operational_report',
  'get_clinic_financial_report',
  'get_top_treatments',
  'get_clinic_doctors',
  'get_clinic_collections',
  'get_pending_comments',
  'get_assistant_usage',
];
const ADMIN_TOOLS = [...ADMIN_BASIC_TOOLS, ...ADMIN_VERIFIED_TOOLS];
const admin = userActor(UserRole.ADMIN);

const sorted = (names: string[]) =>
  [...names].sort((a, b) => a.localeCompare(b));

const EVERY_PLACE: Where[] = [ChatChannel.WEB, ChatChannel.WHATSAPP].flatMap(
  (channel) => CHANNEL_ASSURANCE.map((assurance) => ({ channel, assurance })),
);

describe('toolPermissions', () => {
  describe('por rol', () => {
    it('anonymous only gets the public tools plus the booking link', () => {
      expect(sorted(toolsAllowedFor(anonymous, WEB_PUBLIC))).toEqual(
        sorted([...PUBLIC_TOOLS, 'get_booking_link']),
      );
    });

    it('a patient gets the public tools, the booking link and their own tools', () => {
      expect(sorted(toolsAllowedFor(patient, WEB))).toEqual(
        sorted([
          ...PUBLIC_TOOLS,
          'get_booking_link',
          ...PATIENT_TOOLS,
          ...PATIENT_CLINICAL_TOOLS,
        ]),
      );
    });

    it('never lets a patient propose a change, wherever the message comes from', () => {
      for (const place of EVERY_PLACE) {
        expect(
          toolsAllowedFor(patient, place).filter((name) =>
            isProposalTool(name),
          ),
        ).toEqual([]);
      }
    });

    it('an odontologist in the panel gets the public tools and all their own, without the booking link', () => {
      expect(sorted(toolsAllowedFor(doctor, WEB))).toEqual(
        sorted([...PUBLIC_TOOLS, ...DOCTOR_TOOLS]),
      );
    });

    it('an admin gets the public tools and the admin tools', () => {
      expect(sorted(toolsAllowedFor(userActor(UserRole.ADMIN), WEB))).toEqual(
        sorted([...PUBLIC_TOOLS, ...ADMIN_TOOLS]),
      );
    });

    it('never gives private tools to anonymous, wherever the message comes from', () => {
      for (const name of [
        ...PATIENT_TOOLS,
        ...PATIENT_CLINICAL_TOOLS,
        ...DOCTOR_TOOLS,
        ...ADMIN_TOOLS,
      ]) {
        for (const place of EVERY_PLACE) {
          expect(isToolAllowed(anonymous, name, place)).toBe(false);
        }
      }
    });

    it('does not give patient tools to odontologists or admins, wherever the message comes from', () => {
      for (const name of [...PATIENT_TOOLS, ...PATIENT_CLINICAL_TOOLS]) {
        for (const place of EVERY_PLACE) {
          expect(isToolAllowed(doctor, name, place)).toBe(false);
          expect(isToolAllowed(userActor(UserRole.ADMIN), name, place)).toBe(
            false,
          );
        }
      }
    });

    it('does not give admin tools to odontologists, patients or visitors, wherever the message comes from', () => {
      for (const name of ADMIN_TOOLS) {
        for (const place of EVERY_PLACE) {
          expect(isToolAllowed(doctor, name, place)).toBe(false);
          expect(isToolAllowed(patient, name, place)).toBe(false);
          expect(isToolAllowed(anonymous, name, place)).toBe(false);
        }
      }
    });

    it('never lets the admin propose a change, wherever the message comes from', () => {
      for (const place of EVERY_PLACE) {
        expect(
          toolsAllowedFor(admin, place).filter((name) => isProposalTool(name)),
        ).toEqual([]);
      }
    });

    it('gives the doctor tools to nobody else, wherever the message comes from', () => {
      const others = [
        anonymous,
        userActor(UserRole.PATIENT),
        userActor(UserRole.ADMIN),
      ];
      for (const name of DOCTOR_TOOLS) {
        for (const actor of others) {
          for (const place of EVERY_PLACE) {
            expect(isToolAllowed(actor, name, place)).toBe(false);
          }
        }
      }
    });

    it('denies unknown tool names for every role', () => {
      for (const actor of [
        anonymous,
        userActor(UserRole.PATIENT),
        doctor,
        userActor(UserRole.ADMIN),
      ]) {
        expect(isToolAllowed(actor, 'query_database', WEB)).toBe(false);
        expect(isToolAllowed(actor, '', WEB)).toBe(false);
      }
    });
  });

  describe('por canal y certeza de la identidad', () => {
    it('lets the doctor propose changes only from the panel with a session', () => {
      for (const name of DOCTOR_PROPOSAL_TOOLS) {
        for (const place of EVERY_PLACE) {
          const inPanel =
            place.channel === ChatChannel.WEB && place.assurance === 'session';
          expect(isToolAllowed(doctor, name, place)).toBe(inPanel);
        }
      }
    });

    it('never offers a proposal tool on WhatsApp, not even with a linked number', () => {
      const names = toolsAllowedFor(doctor, WA_LINKED);

      expect(names.filter((name) => name.startsWith('propose_'))).toEqual([]);
      expect(sorted(names)).toEqual(
        sorted([
          ...PUBLIC_TOOLS,
          ...DOCTOR_BASIC_TOOLS,
          ...DOCTOR_VERIFIED_TOOLS,
          ...DOCTOR_CLINICAL_READ_TOOLS,
          ...DOCTOR_STAND_IN_TOOLS,
        ]),
      );
    });

    it('keeps a doctor known only by the profile number to what they already had', () => {
      expect(sorted(toolsAllowedFor(doctor, WA_PHONE))).toEqual(
        sorted([
          ...PUBLIC_TOOLS,
          ...DOCTOR_BASIC_TOOLS,
          ...DOCTOR_STAND_IN_TOOLS,
        ]),
      );
    });

    it('says the doctor can reach the proposals only from the panel with a session', () => {
      for (const place of EVERY_PLACE) {
        expect(proposalsReachable(place)).toBe(
          place.channel === ChatChannel.WEB && place.assurance === 'session',
        );
      }
    });

    it.each([...DOCTOR_VERIFIED_TOOLS, ...DOCTOR_CLINICAL_READ_TOOLS])(
      'asks for a session or a linked number for %s',
      (name) => {
        const allowed = (assurance: ChannelAssurance) =>
          isToolAllowed(doctor, name, {
            channel: ChatChannel.WHATSAPP,
            assurance,
          });

        expect(allowed('none')).toBe(false);
        expect(allowed('phone')).toBe(false);
        expect(allowed('linked')).toBe(true);
        expect(isToolAllowed(doctor, name, WEB)).toBe(true);
      },
    );

    it.each(ADMIN_VERIFIED_TOOLS)(
      'asks the admin for a session or a linked number for %s',
      (name) => {
        for (const place of EVERY_PLACE) {
          expect(isToolAllowed(admin, name, place)).toBe(
            assuranceAtLeast(place.assurance, 'linked'),
          );
        }
      },
    );

    it('keeps an admin known only by the profile number to the agenda and the link to the panel', () => {
      expect(sorted(toolsAllowedFor(admin, WA_PHONE))).toEqual(
        sorted([...PUBLIC_TOOLS, ...ADMIN_BASIC_TOOLS]),
      );
    });

    it('gives the admin the same on WhatsApp with a linked number as in the panel', () => {
      expect(sorted(toolsAllowedFor(admin, WA_LINKED))).toEqual(
        sorted([...PUBLIC_TOOLS, ...ADMIN_TOOLS]),
      );
      expect(sorted(toolsAllowedFor(admin, WA_LINKED))).toEqual(
        sorted(toolsAllowedFor(admin, WEB)),
      );
    });

    it('keeps a patient known only by the number of their file without the clinical record', () => {
      expect(sorted(toolsAllowedFor(patient, WA_PHONE))).toEqual(
        sorted([...PUBLIC_TOOLS, 'get_booking_link', ...PATIENT_TOOLS]),
      );
    });

    it('gives the patient the same on WhatsApp with a linked number as in the web', () => {
      expect(sorted(toolsAllowedFor(patient, WA_LINKED))).toEqual(
        sorted(toolsAllowedFor(patient, WEB)),
      );
    });

    it.each(PATIENT_CLINICAL_TOOLS)(
      'asks the patient for a session or a linked number for %s',
      (name) => {
        for (const place of EVERY_PLACE) {
          expect(isToolAllowed(patient, name, place)).toBe(
            assuranceAtLeast(place.assurance, 'linked'),
          );
        }
      },
    );

    it('orders the assurance levels from none to session', () => {
      expect(assuranceAtLeast('session', 'linked')).toBe(true);
      expect(assuranceAtLeast('linked', 'linked')).toBe(true);
      expect(assuranceAtLeast('phone', 'linked')).toBe(false);
      expect(assuranceAtLeast('none', 'phone')).toBe(false);
      expect(assuranceAtLeast('none', 'none')).toBe(true);
    });
  });

  describe('el permiso de administrador que recibe un doctor', () => {
    const delegate: ChatActor = {
      kind: 'user',
      userId: 'user-1',
      role: UserRole.ODONTOLOGIST,
      patientId: null,
      adminAccess: true,
    };
    /** La agenda del administrador no: el doctor ya ve la de la clínica con la suya. */
    const DELEGATED = ADMIN_TOOLS.filter(
      (name) => name !== 'get_clinic_agenda',
    );

    it('decide una por una las herramientas del administrador', () => {
      expect(sorted(Object.keys(DELEGATED_TO_DOCTORS))).toEqual(
        sorted(ADMIN_TOOLS),
      );
      const shared = Object.entries(DELEGATED_TO_DOCTORS)
        .filter(([, isShared]) => isShared)
        .map(([name]) => name);
      expect(sorted(shared)).toEqual(sorted(DELEGATED));
    });

    it('en el panel suma las delegadas a lo que ya tenía como doctor', () => {
      expect(sorted(toolsAllowedFor(delegate, WEB))).toEqual(
        sorted([...toolsAllowedFor(doctor, WEB), ...DELEGATED]),
      );
    });

    it('por WhatsApp con el número vinculado suma las mismas', () => {
      expect(sorted(toolsAllowedFor(delegate, WA_LINKED))).toEqual(
        sorted([...toolsAllowedFor(doctor, WA_LINKED), ...DELEGATED]),
      );
    });

    it('con solo el número de su perfil suma el link, que no lee nada', () => {
      expect(sorted(toolsAllowedFor(delegate, WA_PHONE))).toEqual(
        sorted([...toolsAllowedFor(doctor, WA_PHONE), 'admin_panel_link']),
      );
    });

    it.each(DELEGATED)(
      'le pide para %s el mismo canal y la misma certeza que al administrador',
      (name) => {
        for (const place of EVERY_PLACE) {
          expect(isToolAllowed(delegate, name, place)).toBe(
            isToolAllowed(admin, name, place),
          );
        }
      },
    );

    it('no le da la agenda del administrador en ningún lado', () => {
      for (const place of EVERY_PLACE) {
        expect(isToolAllowed(delegate, 'get_clinic_agenda', place)).toBe(false);
      }
    });

    it('no suma ninguna herramienta que proponga cambios', () => {
      for (const place of EVERY_PLACE) {
        const proposals = (actor: ChatActor) =>
          toolsAllowedFor(actor, place).filter((name) => isProposalTool(name));
        expect(proposals(delegate)).toEqual(proposals(doctor));
      }
      for (const name of DELEGATED) {
        expect(isProposalTool(name)).toBe(false);
      }
    });

    it('la marca no vale en un paciente, en el administrador ni en un visitante', () => {
      const forged = (actor: ChatActor) =>
        ({ ...actor, adminAccess: true }) as ChatActor;
      for (const place of EVERY_PLACE) {
        expect(toolsAllowedFor(forged(patient), place)).toEqual(
          toolsAllowedFor(patient, place),
        );
        expect(toolsAllowedFor(forged(admin), place)).toEqual(
          toolsAllowedFor(admin, place),
        );
        expect(toolsAllowedFor(forged(anonymous), place)).toEqual(
          toolsAllowedFor(anonymous, place),
        );
      }
    });

    it('con la marca en false el doctor queda como cualquier doctor', () => {
      const plain = { ...delegate, adminAccess: false };
      for (const place of EVERY_PLACE) {
        expect(toolsAllowedFor(plain, place)).toEqual(
          toolsAllowedFor(doctor, place),
        );
      }
    });
  });

  describe('la matriz', () => {
    it('does not treat inherited object properties as tool names', () => {
      expect(isKnownToolName('constructor')).toBe(false);
      expect(isKnownToolName('__proto__')).toBe(false);
      expect(isKnownToolName('toString')).toBe(false);
      expect(isToolAllowed(userActor(UserRole.ADMIN), 'constructor', WEB)).toBe(
        false,
      );
    });

    it('lists every tool of the matrix exactly once', () => {
      const all = [
        ...PUBLIC_TOOLS,
        'get_booking_link',
        ...PATIENT_TOOLS,
        ...PATIENT_CLINICAL_TOOLS,
        ...DOCTOR_TOOLS,
        ...ADMIN_TOOLS,
      ];
      expect(sorted(TOOL_NAMES)).toEqual(sorted(all));
      expect(new Set(TOOL_NAMES).size).toBe(TOOL_NAMES.length);
    });

    it('classifies every tool by channel and assurance', () => {
      expect(sorted(Object.keys(TOOL_REQUIREMENTS))).toEqual(
        sorted(TOOL_NAMES),
      );
    });

    it('puts every tool that changes data behind the actions switch', () => {
      for (const name of TOOL_NAMES) {
        const proposes = name.startsWith('propose_');
        expect(isProposalTool(name)).toBe(proposes);
        expect(toolFeatures(name).includes('actions')).toBe(proposes);
      }
    });

    it('puts the clinical record, to read it or to change it, behind its own switch', () => {
      const clinical = [
        ...DOCTOR_CLINICAL_READ_TOOLS,
        ...DOCTOR_CLINICAL_PROPOSAL_TOOLS,
        ...PATIENT_CLINICAL_TOOLS,
      ];
      for (const name of TOOL_NAMES) {
        expect(toolFeatures(name).includes('clinical')).toBe(
          clinical.includes(name),
        );
      }
      for (const name of DOCTOR_CLINICAL_PROPOSAL_TOOLS) {
        expect(toolFeatures(name as (typeof TOOL_NAMES)[number])).toEqual([
          'actions',
          'clinical',
        ]);
      }
    });

    it('never lets the clinical record be read with only the profile number', () => {
      for (const name of DOCTOR_CLINICAL_READ_TOOLS) {
        expect(isToolAllowed(doctor, name, WA_PHONE)).toBe(false);
        expect(isToolAllowed(doctor, name, WA_LINKED)).toBe(true);
        expect(isToolAllowed(doctor, name, WEB)).toBe(true);
        expect(isToolAllowed(doctor, name, WEB_PUBLIC)).toBe(false);
      }
    });

    it('marks the tool that stands in for the proposals, and only that one', () => {
      for (const name of TOOL_NAMES) {
        expect(replacedFeature(name)).toBe(
          DOCTOR_STAND_IN_TOOLS.includes(name) ? 'actions' : null,
        );
      }
    });

    it('lets the stand-in be called by the doctor from anywhere: it only gives a link', () => {
      for (const name of DOCTOR_STAND_IN_TOOLS) {
        expect(isProposalTool(name)).toBe(false);
        for (const place of EVERY_PLACE) {
          expect(isToolAllowed(doctor, name, place)).toBe(true);
        }
      }
    });

    it('asks for the panel and a session for every tool that proposes', () => {
      for (const name of TOOL_NAMES.filter(isProposalTool)) {
        expect(TOOL_REQUIREMENTS[name]).toMatchObject({
          channels: [ChatChannel.WEB],
          minAssurance: 'session',
        });
      }
      expect(isProposalTool('query_database')).toBe(false);
      expect(isProposalTool('constructor')).toBe(false);
    });
  });
});
