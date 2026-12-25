import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaModule } from '../shared/prisma/prisma.module';
import { ChatbotModule } from './chatbot.module';
import { UserRole } from '../auth/domain/value-objects/UserRole';
import { ChatActionsService } from './application/chat-actions.service';
import { ChatService } from './application/chat.service';
import {
  WEB_PUBLIC,
  WEB_SESSION,
  WHATSAPP_LINKED,
  WHATSAPP_PHONE,
} from './application/testing/tool-contexts';
import { ToolExecutor } from './application/tool-executor';
import { CHAT_ACTION_KINDS } from './domain/ChatAction';
import { CHAT_ACTION_HANDLERS } from './domain/ChatActionHandler';
import type { ChatActionHandler } from './domain/ChatActionHandler';
import type { ChatActor } from './domain/ChatActor';
import { ToolExecutionPort } from './domain/ToolExecution';
import type { ToolContext } from './domain/ToolContext';

/**
 * Compila el módulo real (sin conectar a la base: onModuleInit no corre en
 * compile()) para detectar errores de inyección de dependencias sin tener
 * que levantar toda la app.
 */
// ScheduleModule es global en la app (lo registra PaymentsModule); desde
// CLI-234 el chatbot importa FinancesModule, cuyo QrChargeReconciler lo usa.
const MODULE_IMPORTS = [PrismaModule, ScheduleModule.forRoot(), ChatbotModule];

const ANONYMOUS: ChatActor = { kind: 'anonymous' };
const PATIENT: ChatActor = {
  kind: 'user',
  userId: 'u1',
  role: UserRole.PATIENT,
  patientId: 'p1',
};
const DOCTOR: ChatActor = {
  kind: 'user',
  userId: 'd1',
  role: UserRole.ODONTOLOGIST,
  patientId: null,
};
const ADMIN: ChatActor = {
  kind: 'user',
  userId: 'a1',
  role: UserRole.ADMIN,
  patientId: null,
};
/** Un doctor al que el administrador le dio su permiso en el asistente. */
const DELEGATE: ChatActor = { ...DOCTOR, adminAccess: true };

const PUBLIC_FOR_STAFF = [
  'get_clinic_info',
  'get_faq',
  'list_services',
  'list_doctors',
  'get_available_slots',
];
/** Lo que el doctor consulta aunque solo se lo reconozca por el número de su perfil. */
const DOCTOR_BASIC = [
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
/** Lo que pide una identidad comprobada: sesión en el panel o número vinculado. */
const DOCTOR_VERIFIED = [
  'get_patient_treatments',
  'get_patient_payments',
  'get_payments_received',
];
const DOCTOR_PROPOSALS = [
  'propose_appointment',
  'propose_appointment_change',
  'propose_time_block',
  'propose_qr_charge',
  'propose_treatment_record',
  'propose_quote_change',
];
/** Con CHAT_CLINICAL_ENABLED: leer la historia clínica, con la identidad comprobada. */
const DOCTOR_CLINICAL_READ = ['get_patient_clinical_record'];
/** Con los dos interruptores: cambiarla, y los datos del paciente, con tarjeta. */
const DOCTOR_CLINICAL_PROPOSALS = [
  'propose_medical_history_update',
  'propose_diagnosis_update',
  'propose_patient_update',
  'propose_patient_invite',
];
const DOCTOR_CLINICAL = [...DOCTOR_CLINICAL_READ, ...DOCTOR_CLINICAL_PROPOSALS];
const ACTIONS = 'CHAT_ACTIONS_ENABLED';
const CLINICAL = 'CHAT_CLINICAL_ENABLED';
/** Lo que el administrador tiene aunque solo se lo reconozca por el número de su perfil. */
const ADMIN_BASIC = ['get_clinic_agenda', 'admin_panel_link'];
/** Los números de la clínica entera: sesión en el panel o número vinculado. */
const ADMIN_VERIFIED = [
  'get_clinic_operational_report',
  'get_clinic_financial_report',
  'get_top_treatments',
  'get_clinic_doctors',
  'get_clinic_collections',
  'get_pending_comments',
  'get_assistant_usage',
];
/** Lo del administrador que recibe un doctor con su permiso: la agenda no, ya ve la de la clínica con la suya. */
const DELEGATED_VERIFIED = ADMIN_VERIFIED;
const DELEGATED_BASIC = ['admin_panel_link'];
/** Donde no puede proponer: en su lugar, el link a la agenda. */
const DOCTOR_STAND_IN = ['agenda_change_link'];

function sorted(names: string[]): string[] {
  return names.toSorted((a, b) => a.localeCompare(b));
}

describe('ChatbotModule', () => {
  const originalEnv = process.env;
  let moduleRef: TestingModule;
  let port: ToolExecutor;

  function toolNames(actor: ChatActor, context: ToolContext): string[] {
    return sorted(port.definitionsFor(actor, context).map((tool) => tool.name));
  }

  // SupabaseJwtVerifier (vía AuthModule) exige SUPABASE_URL al construirse;
  // alcanza con un placeholder, igual que en el job e2e del CI.
  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      SUPABASE_URL: 'https://placeholder.supabase.co',
    };
    moduleRef = await Test.createTestingModule({
      imports: MODULE_IMPORTS,
    }).compile();
    port = moduleRef.get<ToolExecutor>(ToolExecutionPort);
  });

  beforeEach(() => {
    delete process.env[ACTIONS];
    delete process.env[CLINICAL];
  });

  afterAll(async () => {
    await moduleRef.close();
    process.env = originalEnv;
  });

  it('resuelve todas sus dependencias', () => {
    expect(moduleRef.get(ChatService)).toBeInstanceOf(ChatService);
    expect(moduleRef.get(ChatActionsService)).toBeInstanceOf(
      ChatActionsService,
    );
    expect(moduleRef.get(ToolExecutionPort)).toBe(moduleRef.get(ToolExecutor));
  });

  it('cada tipo de propuesta tiene un manejador registrado, y solo uno', () => {
    const handlers = moduleRef.get<ChatActionHandler[]>(CHAT_ACTION_HANDLERS);

    expect(sorted(handlers.map((handler) => handler.kind))).toEqual(
      sorted([...CHAT_ACTION_KINDS]),
    );
  });

  // Regresión de costo (CLI-99): las definiciones de tools viajan en cada
  // llamada al LLM. Medido tras compactarlas: anónimo 1947, paciente 3383,
  // doctor 2631, admin 3355 caracteres; los topes dejan un 6-8 % de margen. Si
  // una tool nueva los supera, recortar descripciones antes de subirlos.
  // CLI-234: el doctor suma 3 tools (resumen de paciente, deudores y ranking
  // de tratamientos) y queda en 3616 → tope 3850. CLI-235: el paciente suma
  // get_my_visits y las líneas numeradas del presupuesto → 3794, tope 4050.
  // CLI-236: las 3 tools del pago con QR → 4602, tope 4900.
  //
  // Asistente del doctor (parte 1): el doctor pasa de 7 consultas a 12, más 3
  // propuestas en el panel. Medido: 5665 por WhatsApp con el número del
  // perfil, 7096 con la identidad comprobada y 9848 cuando además propone.
  // Los topes suben a propósito, con un 5 % de margen. Los demás roles no
  // cambian: no reciben ninguna de las herramientas nuevas.
  //
  // Donde el doctor solo consulta se suma agenda_change_link (486 caracteres):
  // sin ella, al pedir un cambio el modelo buscaba horarios y decía que había
  // agendado. Medido: 6151 con el número del perfil y 7582 con la identidad
  // comprobada. Cuando propone no la recibe, y sigue en 9848.
  //
  // Asistente del doctor (parte 2): 3 propuestas más en el panel (cobrar con
  // QR, registrar un tratamiento y cambiar el presupuesto). Medido tras
  // recortar sus descripciones: 12714 cuando propone → tope 13350. Donde solo
  // consulta no cambia nada (7573 y 6142). Con askedAmount en el cobro (el
  // monto que dijo el doctor, solo para compararlo): 12856, mismo tope.
  //
  // Asistente del doctor (parte 3): con CHAT_CLINICAL_ENABLED suma leer la
  // historia clínica (8246 donde solo consulta → tope 8650)
  // y, en el panel con las acciones, 4 propuestas sobre ella y los datos del
  // paciente (17528 → tope 18400). Con el interruptor apagado nada
  // cambia, y con el número del perfil tampoco: ahí no recibe ninguna.
  //
  // Asistente del paciente: suma el botón a su doctor (contact_my_doctor) y a
  // una pantalla de su panel (get_my_panel_link): 4602 → 5558, tope 5850. Con
  // CHAT_CLINICAL_ENABLED y la identidad comprobada suma leer su propia
  // historia clínica: 5989, tope 6300. Con el número de su ficha no la
  // recibe y queda en 5558. Los demás roles no cambian.
  //
  // Asistente del administrador: suma doctores, cobros por forma de pago,
  // comentarios por aprobar, uso del asistente y el link a su panel. Medido:
  // 3355 → 5490 con sesión o con el número vinculado, tope 5800. Con el
  // número de su perfil baja a 2428 (tope 2550): ahí ya no recibe los
  // reportes ni las finanzas, solo la agenda y el link.
  //
  // Doctor con permiso de administrador: a lo suyo le suma 8 herramientas del
  // administrador (3599 caracteres) con sesión o número vinculado, y solo el
  // link (537) con el número de su perfil. Medido: 6679, 11172, 16455 cuando
  // propone, 11845 con la historia clínica y 21127 con las dos. Topes con un
  // 5 % de margen. Lo pagan solo esos doctores: los demás no cambian.
  it.each<[string, ChatActor, ToolContext, string[], number]>([
    ['un visitante', ANONYMOUS, WEB_PUBLIC, [], 2100],
    ['un paciente', PATIENT, WEB_SESSION, [ACTIONS], 5850],
    [
      'un paciente con su historia clínica',
      PATIENT,
      WEB_SESSION,
      [ACTIONS, CLINICAL],
      6300,
    ],
    [
      'un paciente por WhatsApp con el número de su ficha',
      PATIENT,
      WHATSAPP_PHONE,
      [ACTIONS, CLINICAL],
      5850,
    ],
    ['el administrador', ADMIN, WEB_SESSION, [ACTIONS, CLINICAL], 5800],
    [
      'el administrador por WhatsApp vinculado',
      ADMIN,
      WHATSAPP_LINKED,
      [ACTIONS, CLINICAL],
      5800,
    ],
    [
      'el administrador por WhatsApp con el número del perfil',
      ADMIN,
      WHATSAPP_PHONE,
      [ACTIONS, CLINICAL],
      2550,
    ],
    [
      'el doctor por WhatsApp con el número del perfil',
      DOCTOR,
      WHATSAPP_PHONE,
      [ACTIONS, CLINICAL],
      6450,
    ],
    [
      'el doctor por WhatsApp vinculado',
      DOCTOR,
      WHATSAPP_LINKED,
      [ACTIONS],
      7950,
    ],
    ['el doctor en el panel, solo consultas', DOCTOR, WEB_SESSION, [], 7950],
    [
      'el doctor en el panel, con propuestas',
      DOCTOR,
      WEB_SESSION,
      [ACTIONS],
      13350,
    ],
    [
      'el doctor por WhatsApp vinculado, con la historia clínica',
      DOCTOR,
      WHATSAPP_LINKED,
      [ACTIONS, CLINICAL],
      8650,
    ],
    [
      'el doctor en el panel, consultas e historia clínica',
      DOCTOR,
      WEB_SESSION,
      [CLINICAL],
      8650,
    ],
    [
      'el doctor en el panel, con propuestas e historia clínica',
      DOCTOR,
      WEB_SESSION,
      [ACTIONS, CLINICAL],
      18400,
    ],
    [
      'el doctor con permiso de administrador por WhatsApp con el número del perfil',
      DELEGATE,
      WHATSAPP_PHONE,
      [ACTIONS, CLINICAL],
      7000,
    ],
    [
      'el doctor con permiso de administrador por WhatsApp vinculado',
      DELEGATE,
      WHATSAPP_LINKED,
      [ACTIONS],
      11750,
    ],
    [
      'el doctor con permiso de administrador en el panel, solo consultas',
      DELEGATE,
      WEB_SESSION,
      [],
      11750,
    ],
    [
      'el doctor con permiso de administrador en el panel, con propuestas',
      DELEGATE,
      WEB_SESSION,
      [ACTIONS],
      17300,
    ],
    [
      'el doctor con permiso de administrador por WhatsApp vinculado, con la historia clínica',
      DELEGATE,
      WHATSAPP_LINKED,
      [ACTIONS, CLINICAL],
      12450,
    ],
    [
      'el doctor con permiso de administrador en el panel, con propuestas e historia clínica',
      DELEGATE,
      WEB_SESSION,
      [ACTIONS, CLINICAL],
      22200,
    ],
  ])(
    'las definiciones de tools de %s no superan su tope de caracteres',
    (_who, actor, context, switches, maxChars) => {
      for (const name of switches) process.env[name] = 'true';

      expect(
        JSON.stringify(port.definitionsFor(actor, context)).length,
      ).toBeLessThanOrEqual(maxChars);
    },
  );

  it('registra las tools públicas para un visitante anónimo', () => {
    process.env[ACTIONS] = 'true';

    expect(toolNames(ANONYMOUS, WEB_PUBLIC)).toEqual([
      'get_available_slots',
      'get_booking_link',
      'get_clinic_info',
      'get_faq',
      'list_doctors',
      'list_services',
    ]);
  });

  it('registra las tools del paciente, visibles solo para un paciente', () => {
    process.env[ACTIONS] = 'true';
    const patientTools = toolNames(PATIENT, WEB_SESSION);

    expect(patientTools).toEqual(
      expect.arrayContaining([
        'get_my_next_appointment',
        'get_my_appointments',
        'get_my_quotes',
        'get_my_balance',
        'get_my_treatments',
        'get_my_pending_treatments',
        'get_my_visits',
        'create_my_qr_payment',
        'check_my_qr_payment',
        'cancel_my_qr_payment',
      ]),
    );
    expect(toolNames(ANONYMOUS, WEB_PUBLIC)).not.toContain('get_my_balance');
    // Ninguna de las del doctor, tampoco con las acciones encendidas.
    process.env[CLINICAL] = 'true';
    const withEverythingOn = toolNames(PATIENT, WEB_SESSION);
    for (const tool of [
      ...DOCTOR_BASIC,
      ...DOCTOR_VERIFIED,
      ...DOCTOR_PROPOSALS,
      ...DOCTOR_CLINICAL,
    ]) {
      expect(patientTools).not.toContain(tool);
      expect(withEverythingOn).not.toContain(tool);
    }
  });

  describe('tools del paciente', () => {
    const OWN = [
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
      'contact_my_doctor',
      'get_my_panel_link',
    ];
    const PUBLIC_FOR_PATIENT = [...PUBLIC_FOR_STAFF, 'get_booking_link'];
    const CLINICAL_RECORD = 'get_my_clinical_record';

    it.each([
      ['en su panel', WEB_SESSION],
      ['por WhatsApp con el número vinculado', WHATSAPP_LINKED],
      ['por WhatsApp con el número de su ficha', WHATSAPP_PHONE],
    ])(
      '%s, con la historia clínica apagada, tiene lo suyo y los dos botones, sin la historia clínica',
      (_where, context) => {
        process.env[ACTIONS] = 'true';

        expect(toolNames(PATIENT, context)).toEqual(
          sorted([...PUBLIC_FOR_PATIENT, ...OWN]),
        );
      },
    );

    it.each([
      ['en su panel', WEB_SESSION],
      ['por WhatsApp con el número vinculado', WHATSAPP_LINKED],
    ])(
      '%s, con la historia clínica encendida, suma leer la suya',
      (_where, context) => {
        process.env[CLINICAL] = 'true';

        expect(toolNames(PATIENT, context)).toEqual(
          sorted([...PUBLIC_FOR_PATIENT, ...OWN, CLINICAL_RECORD]),
        );
      },
    );

    it('con el número de su ficha no recibe su historia clínica, aunque esté encendida', () => {
      process.env[ACTIONS] = 'true';
      process.env[CLINICAL] = 'true';

      expect(toolNames(PATIENT, WHATSAPP_PHONE)).toEqual(
        sorted([...PUBLIC_FOR_PATIENT, ...OWN]),
      );
    });

    it('nunca recibe una herramienta que proponga un cambio', () => {
      process.env[ACTIONS] = 'true';
      process.env[CLINICAL] = 'true';

      for (const context of [WEB_SESSION, WHATSAPP_LINKED, WHATSAPP_PHONE]) {
        expect(
          toolNames(PATIENT, context).filter((name) =>
            name.startsWith('propose_'),
          ),
        ).toEqual([]);
      }
    });

    it('nadie más recibe las herramientas nuevas del paciente', () => {
      process.env[ACTIONS] = 'true';
      process.env[CLINICAL] = 'true';
      const others: [ChatActor, ToolContext][] = [
        [ANONYMOUS, WEB_PUBLIC],
        [DOCTOR, WEB_SESSION],
        [DOCTOR, WHATSAPP_LINKED],
        [ADMIN, WEB_SESSION],
      ];

      for (const [actor, context] of others) {
        const names = toolNames(actor, context);
        for (const tool of [
          'contact_my_doctor',
          'get_my_panel_link',
          CLINICAL_RECORD,
        ]) {
          expect(names).not.toContain(tool);
        }
      }
    });
  });

  describe('tools del doctor', () => {
    it('en el panel consulta todo; sin el interruptor no propone nada y le queda el link a la agenda', () => {
      expect(toolNames(DOCTOR, WEB_SESSION)).toEqual(
        sorted([
          ...PUBLIC_FOR_STAFF,
          ...DOCTOR_BASIC,
          ...DOCTOR_VERIFIED,
          ...DOCTOR_STAND_IN,
        ]),
      );
    });

    it('en el panel, con las acciones encendidas, suma las propuestas', () => {
      process.env[ACTIONS] = 'true';

      expect(toolNames(DOCTOR, WEB_SESSION)).toEqual(
        sorted([
          ...PUBLIC_FOR_STAFF,
          ...DOCTOR_BASIC,
          ...DOCTOR_VERIFIED,
          ...DOCTOR_PROPOSALS,
        ]),
      );
    });

    it('por WhatsApp vinculado consulta todo y no propone nada', () => {
      process.env[ACTIONS] = 'true';

      expect(toolNames(DOCTOR, WHATSAPP_LINKED)).toEqual(
        sorted([
          ...PUBLIC_FOR_STAFF,
          ...DOCTOR_BASIC,
          ...DOCTOR_VERIFIED,
          ...DOCTOR_STAND_IN,
        ]),
      );
    });

    it('por WhatsApp con el número del perfil se queda con lo de siempre', () => {
      process.env[ACTIONS] = 'true';

      expect(toolNames(DOCTOR, WHATSAPP_PHONE)).toEqual(
        sorted([...PUBLIC_FOR_STAFF, ...DOCTOR_BASIC, ...DOCTOR_STAND_IN]),
      );
    });

    it.each(['true', undefined])(
      'el link a la agenda no lo recibe nadie más (acciones: %s)',
      (actions) => {
        if (actions) process.env[ACTIONS] = actions;

        for (const [actor, context] of [
          [ANONYMOUS, WEB_PUBLIC],
          [PATIENT, WEB_SESSION],
          [PATIENT, WHATSAPP_PHONE],
          [ADMIN, WEB_SESSION],
          [ADMIN, WHATSAPP_LINKED],
        ] as [ChatActor, ToolContext][]) {
          expect(toolNames(actor, context)).not.toContain(DOCTOR_STAND_IN[0]);
        }
      },
    );

    describe('con la historia clínica', () => {
      it('apagada, no recibe ninguna de sus herramientas, ni con las acciones encendidas', () => {
        process.env[ACTIONS] = 'true';

        for (const context of [WEB_SESSION, WHATSAPP_LINKED, WHATSAPP_PHONE]) {
          const names = toolNames(DOCTOR, context);
          for (const tool of DOCTOR_CLINICAL) {
            expect(names).not.toContain(tool);
          }
        }
      });

      it('encendida sola, la lee en el panel y con el número vinculado, y no la cambia', () => {
        process.env[CLINICAL] = 'true';

        for (const context of [WEB_SESSION, WHATSAPP_LINKED]) {
          expect(toolNames(DOCTOR, context)).toEqual(
            sorted([
              ...PUBLIC_FOR_STAFF,
              ...DOCTOR_BASIC,
              ...DOCTOR_VERIFIED,
              ...DOCTOR_CLINICAL_READ,
              ...DOCTOR_STAND_IN,
            ]),
          );
        }
      });

      it('con los dos interruptores, en el panel suma las propuestas sobre ella', () => {
        process.env[ACTIONS] = 'true';
        process.env[CLINICAL] = 'true';

        expect(toolNames(DOCTOR, WEB_SESSION)).toEqual(
          sorted([
            ...PUBLIC_FOR_STAFF,
            ...DOCTOR_BASIC,
            ...DOCTOR_VERIFIED,
            ...DOCTOR_PROPOSALS,
            ...DOCTOR_CLINICAL,
          ]),
        );
      });

      it('por WhatsApp vinculado la lee y nunca la cambia, con los dos interruptores', () => {
        process.env[ACTIONS] = 'true';
        process.env[CLINICAL] = 'true';

        expect(toolNames(DOCTOR, WHATSAPP_LINKED)).toEqual(
          sorted([
            ...PUBLIC_FOR_STAFF,
            ...DOCTOR_BASIC,
            ...DOCTOR_VERIFIED,
            ...DOCTOR_CLINICAL_READ,
            ...DOCTOR_STAND_IN,
          ]),
        );
      });

      it('con solo el número del perfil no recibe ninguna, con los dos interruptores', () => {
        process.env[ACTIONS] = 'true';
        process.env[CLINICAL] = 'true';

        expect(toolNames(DOCTOR, WHATSAPP_PHONE)).toEqual(
          sorted([...PUBLIC_FOR_STAFF, ...DOCTOR_BASIC, ...DOCTOR_STAND_IN]),
        );
      });

      it('nadie más las recibe, por ningún medio, con los dos interruptores', () => {
        process.env[ACTIONS] = 'true';
        process.env[CLINICAL] = 'true';

        for (const [actor, context] of [
          [ANONYMOUS, WEB_PUBLIC],
          [PATIENT, WEB_SESSION],
          [PATIENT, WHATSAPP_LINKED],
          [ADMIN, WEB_SESSION],
          [ADMIN, WHATSAPP_LINKED],
        ] as [ChatActor, ToolContext][]) {
          const names = toolNames(actor, context);
          for (const tool of DOCTOR_CLINICAL) {
            expect(names).not.toContain(tool);
          }
        }
      });
    });

    it('no ve las del paciente ni las del administrador', () => {
      const doctorTools = toolNames(DOCTOR, WEB_SESSION);

      expect(doctorTools).not.toContain('get_my_balance');
      expect(doctorTools).not.toContain('get_clinic_financial_report');
    });
  });

  describe('tools del doctor con permiso de administrador', () => {
    it.each([
      ['en su panel', WEB_SESSION],
      ['por WhatsApp con el número vinculado', WHATSAPP_LINKED],
    ])(
      '%s suma a lo suyo lo que consulta el administrador, sin su agenda',
      (_where, context) => {
        expect(toolNames(DELEGATE, context)).toEqual(
          sorted([
            ...toolNames(DOCTOR, context),
            ...DELEGATED_BASIC,
            ...DELEGATED_VERIFIED,
          ]),
        );
        expect(toolNames(DELEGATE, context)).not.toContain('get_clinic_agenda');
      },
    );

    it('por WhatsApp con el número de su perfil solo suma el link, que no lee nada', () => {
      process.env[ACTIONS] = 'true';
      process.env[CLINICAL] = 'true';

      expect(toolNames(DELEGATE, WHATSAPP_PHONE)).toEqual(
        sorted([...toolNames(DOCTOR, WHATSAPP_PHONE), ...DELEGATED_BASIC]),
      );
    });

    it('con los interruptores sigue proponiendo lo suyo, y nada del administrador', () => {
      process.env[ACTIONS] = 'true';
      process.env[CLINICAL] = 'true';

      const names = toolNames(DELEGATE, WEB_SESSION);

      expect(names.filter((name) => name.startsWith('propose_'))).toEqual(
        sorted([...DOCTOR_PROPOSALS, ...DOCTOR_CLINICAL_PROPOSALS]),
      );
      expect(names).toEqual(
        sorted([
          ...toolNames(DOCTOR, WEB_SESSION),
          ...DELEGATED_BASIC,
          ...DELEGATED_VERIFIED,
        ]),
      );
    });

    it('la marca en un paciente o en un visitante no suma nada', () => {
      const forgedPatient = { ...PATIENT, adminAccess: true } as ChatActor;
      const forgedAnonymous = {
        ...ANONYMOUS,
        adminAccess: true,
      } as ChatActor;

      for (const context of [WEB_SESSION, WHATSAPP_LINKED, WHATSAPP_PHONE]) {
        expect(toolNames(forgedPatient, context)).toEqual(
          toolNames(PATIENT, context),
        );
      }
      expect(toolNames(forgedAnonymous, WEB_PUBLIC)).toEqual(
        toolNames(ANONYMOUS, WEB_PUBLIC),
      );
    });
  });

  describe('tools del administrador', () => {
    it.each([
      ['en su panel', WEB_SESSION],
      ['por WhatsApp con el número vinculado', WHATSAPP_LINKED],
    ])('%s consulta los números de la clínica entera', (_where, context) => {
      expect(toolNames(ADMIN, context)).toEqual(
        sorted([...PUBLIC_FOR_STAFF, ...ADMIN_BASIC, ...ADMIN_VERIFIED]),
      );
    });

    it('por WhatsApp con el número de su perfil le queda la agenda y el link a su panel', () => {
      expect(toolNames(ADMIN, WHATSAPP_PHONE)).toEqual(
        sorted([...PUBLIC_FOR_STAFF, ...ADMIN_BASIC]),
      );
    });

    it('los interruptores no le suman nada: no propone cambios ni lee historias clínicas', () => {
      process.env[ACTIONS] = 'true';
      process.env[CLINICAL] = 'true';

      for (const context of [WEB_SESSION, WHATSAPP_LINKED, WHATSAPP_PHONE]) {
        const names = toolNames(ADMIN, context);

        expect(names.filter((name) => name.startsWith('propose_'))).toEqual([]);
        for (const tool of [
          ...DOCTOR_BASIC,
          ...DOCTOR_VERIFIED,
          ...DOCTOR_PROPOSALS,
          ...DOCTOR_CLINICAL,
        ]) {
          expect(names).not.toContain(tool);
        }
      }
      expect(toolNames(ADMIN, WEB_SESSION)).toEqual(
        sorted([...PUBLIC_FOR_STAFF, ...ADMIN_BASIC, ...ADMIN_VERIFIED]),
      );
    });

    it('nadie más recibe ninguna, por ningún medio', () => {
      process.env[ACTIONS] = 'true';
      process.env[CLINICAL] = 'true';

      for (const [actor, context] of [
        [ANONYMOUS, WEB_PUBLIC],
        [PATIENT, WEB_SESSION],
        [PATIENT, WHATSAPP_LINKED],
        [PATIENT, WHATSAPP_PHONE],
        [DOCTOR, WEB_SESSION],
        [DOCTOR, WHATSAPP_LINKED],
        [DOCTOR, WHATSAPP_PHONE],
      ] as [ChatActor, ToolContext][]) {
        const names = toolNames(actor, context);
        for (const tool of [...ADMIN_BASIC, ...ADMIN_VERIFIED]) {
          expect(names).not.toContain(tool);
        }
      }
    });
  });
});
