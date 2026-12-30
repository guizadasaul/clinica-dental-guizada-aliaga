import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { computed, signal } from '@angular/core';
import { provideRouter, Router } from '@angular/router';
import { AuthService } from '../../../../auth/application/auth.service';
import { NEVER, of, throwError, type Observable } from 'rxjs';
import { MyProfileComponent } from './my-profile';
import { PatientsService } from '../../services/patients.service';
import type { PatientClinicalRecord } from '../../models/clinical-record.model';
import type { Patient } from '../../models/patient.model';
import type { DentalExamFinding } from '../../models/dental-exam.model';
import { PushNotificationsService, type PushStatus } from '../../../pwa/services/push-notifications.service';
import { PwaInstallService } from '../../../pwa/services/pwa-install.service';
import { PwaSheetService } from '../../../pwa/services/pwa-sheet.service';
import { WhatsappAssistantService } from '../../../settings/services/whatsapp-assistant.service';

function patient(overrides: Partial<Patient> = {}): Patient {
  return {
    id: 'patient-1',
    userId: 'user-1',
    firstName: 'María',
    lastNamePaternal: 'Quispe',
    lastNameMaternal: 'Mamani',
    birthDate: '1992-03-14T00:00:00.000Z',
    birthPlace: 'La Paz',
    sex: 'femenino',
    occupation: 'Contadora',
    address: 'Calle 21 #45',
    zona: 'Calacoto',
    ciudad: 'La Paz',
    phone: '+59171234567',
    email: 'maria@correo.com',
    emergencyContactFirstName: 'Juan',
    emergencyContactLastName: 'Quispe',
    emergencyContactPhone: '+59170000000',
    emergencyContactRelationship: 'Esposo',
    consultationReason: 'Dolor en una muela',
    lastDentistVisit: null,
    lastVisitTreatment: null,
    familyHistory: null,
    documentType: 'ci',
    dni: '6543210',
    createdAt: '2025-03-14T12:00:00.000Z',
    updatedAt: '2025-03-14T12:00:00.000Z',
    assignedDoctorId: null,
    ...overrides,
  };
}

function finding(overrides: Partial<DentalExamFinding> = {}): DentalExamFinding {
  return {
    id: 'f-1',
    diagnosisId: 'd-1',
    diagnosisCode: 'caries',
    diagnosisName: 'Caries',
    diagnosisScope: 'tooth',
    diagnosisColor: '#e89858',
    categoryName: 'Caries',
    toothNumber: 16,
    toothType: 'permanent',
    applicationGroupId: null,
    modifierValue: 'clase_ii',
    description: 'Oclusal profunda',
    xrayRequested: true,
    notes: null,
    ...overrides,
  } as DentalExamFinding;
}

function record(overrides: Partial<PatientClinicalRecord> = {}): PatientClinicalRecord {
  return {
    patient: patient(),
    medicalHistory: {
      id: 'mh-1',
      patientId: 'patient-1',
      conditions: [{ code: 'hipertension', name: 'Hipertensión', notes: null }],
      otherDiseases: 'Gastritis',
      gestationLmpDate: null,
      gestationTrimester: null,
      anesthesiaReactions: false,
      medications: [{ id: 'm-1', drugName: 'Losartán', dose: '50 mg', frequency: 'cada 24 h', startedAt: null }],
      updatedAt: '2025-03-14T12:00:00.000Z',
    },
    hygieneHabits: {
      id: 'h-1',
      patientId: 'patient-1',
      usesToothbrush: true,
      brushingFrequency: 'thrice_daily',
      usesDentalFloss: false,
      usesToothpick: false,
      brushesTongue: true,
      usesMouthwash: true,
      updatedAt: '2025-03-14T12:00:00.000Z',
    },
    clinicalExam: {
      id: 'c-1',
      patientId: 'patient-1',
      tartar: true,
      saburra: false,
      bacterialPlaque: true,
      halitosis: false,
      occlusion: 'Normal',
      examDate: '2025-03-14T00:00:00.000Z',
      createdAt: '2025-03-14T12:00:00.000Z',
    },
    initialDiagnosis: {
      id: 'dx-1',
      patientId: 'patient-1',
      version: 1,
      kind: 'diagnosis',
      recordedBy: 'doctor-1',
      recordedByName: 'Dra. Lucía Mamani',
      recordedAt: '2025-03-14T15:00:00.000Z',
      changeReason: null,
      notes: 'Volver en seis meses para control.',
      findings: [
        finding({ id: 'f-2', toothNumber: 36, diagnosisName: 'Lesión periapical', modifierValue: null, description: null }),
        finding(),
        finding({ id: 'f-3', toothNumber: null, diagnosisName: 'Gingivitis', modifierValue: null, xrayRequested: false }),
      ],
    },
    ...overrides,
  };
}

const logout = vi.fn().mockResolvedValue(undefined);

interface AppOptions {
  /** Estado de los avisos en este dispositivo. */
  push?: PushStatus;
  /** El navegador ofrece instalar la app. */
  canInstall?: boolean;
  /** El navegador de una computadora, no el celular. */
  computer?: boolean;
  /** Con el número vinculado, por WhatsApp también se consulta la historia clínica. */
  clinicalByWhatsapp?: boolean;
}

function setup(response: Observable<PatientClinicalRecord>, app: AppOptions = {}) {
  // Los servicios de verdad piden HttpClient y SwPush: aquí basta con su estado.
  const canPromptInstall = signal(app.canInstall ?? false);
  TestBed.configureTestingModule({
    imports: [MyProfileComponent],
    providers: [
      provideTranslateService({ defaultLanguage: 'es' }),
      provideRouter([]),
      { provide: PatientsService, useValue: { getMyClinicalRecord: () => response, updateMyContact: vi.fn() } },
      {
        provide: WhatsappAssistantService,
        useValue: { getStatus: () => of({ enabled: true, link: null, clinicalRecord: app.clinicalByWhatsapp ?? false }) },
      },
      {
        provide: AuthService,
        useValue: { currentUser: signal({ displayName: 'María Quispe', email: 'maria@correo.com' }), logout },
      },
      {
        provide: PushNotificationsService,
        useValue: { status: signal<PushStatus>(app.push ?? 'unavailable'), busy: signal(false), receivesHere: () => false },
      },
      {
        provide: PwaInstallService,
        useValue: {
          isIos: false,
          isHandheld: !app.computer,
          isStandalone: signal(false),
          canPromptInstall,
          needsManualInstall: signal(false),
          canInstall: computed(() => canPromptInstall()),
          promptInstall: vi.fn(async () => true),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(MyProfileComponent);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('MyProfileComponent (CLI-214)', () => {
  afterEach(() => vi.useRealTimers());

  it('mientras carga lo dice', () => {
    expect(setup(NEVER).textContent).toContain('Cargando tu historia clínica...');
  });

  it('sin ficha (404) explica que la verá después de su primera visita', () => {
    expect(setup(throwError(() => ({ status: 404 }))).textContent).toContain('Todavía no tienes una ficha');
  });

  it('ante otro error lo dice', () => {
    expect(setup(throwError(() => ({ status: 500 }))).textContent).toContain('No pudimos cargar tu historia clínica');
  });

  const facts = (section: Element) =>
    Object.fromEntries(
      [...section.querySelectorAll('.facts__row')].map((r) => [
        r.querySelector('dt')?.textContent?.trim(),
        r.querySelector('dd')?.textContent?.trim().replaceAll(/\s+/g, ' '),
      ]),
    );

  it('el encabezado dice cuándo y quién hizo la historia inicial', () => {
    const root = setup(of(record()));

    expect(root.querySelector('.history__head')?.textContent).toContain('14/03/2025 · Dra. Lucía Mamani');
  });

  it('muestra los datos personales una sola vez, legibles', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-06T12:00:00Z'));
    const personal = facts(setup(of(record())).querySelectorAll('.history__part')[0]);

    expect(personal).toMatchObject({
      Nombre: 'María Quispe Mamani',
      Documento: 'CI 6543210',
      'Fecha de nacimiento': '14/03/1992 (34 años)',
      Sexo: 'Femenino',
      Dirección: 'Calle 21 #45, Calacoto, La Paz',
      'Contacto de emergencia': 'Juan Quispe (Esposo) +591 70000000',
      'Motivo de la primera consulta': 'Dolor en una muela',
    });
  });

  it('muestra antecedentes, medicamentos y reacción a la anestesia', () => {
    const medical = facts(setup(of(record())).querySelectorAll('.history__part')[1]);

    expect(medical).toMatchObject({
      Condiciones: 'Hipertensión',
      'Otras enfermedades': 'Gastritis',
      Medicamentos: 'Losartán 50 mg · cada 24 h',
      'Reacción a la anestesia': 'No',
    });
  });

  it('muestra los hábitos de higiene con Sí/No en texto', () => {
    const hygiene = facts(setup(of(record())).querySelectorAll('.history__part')[2]);

    expect(hygiene).toMatchObject({
      Cepillado: '3 veces al día',
      'Enjuague bucal': 'Sí',
      'Hilo dental': 'No',
    });
  });

  it('muestra el examen clínico', () => {
    const exam = facts(setup(of(record())).querySelectorAll('.history__part')[3]);

    expect(exam).toMatchObject({ Sarro: 'Sí', Saburra: 'No', 'Placa bacteriana': 'Sí', Oclusión: 'Normal' });
  });

  it('muestra el odontograma de solo lectura y los hallazgos ordenados por pieza', () => {
    const diagnosis = setup(of(record())).querySelectorAll('.history__part')[4];

    expect(diagnosis.querySelector('app-odontogram-chart')).not.toBeNull();
    const items = [...diagnosis.querySelectorAll('.findings__item')];
    expect(items.map((i) => i.querySelector('.findings__place')?.textContent)).toEqual(['Pieza 16', 'Pieza 36', 'General']);
    expect(items[0].textContent).toContain('Caries (Clase II)');
    expect(items[0].textContent).toContain('Oclusal profunda');
    expect(items[0].textContent).toContain('Se solicitó radiografía');
    expect(items[2].textContent).not.toContain('radiografía');
    expect(diagnosis.querySelector('.diagnosis__notes')?.textContent).toContain('Volver en seis meses');
  });

  it('sin datos clínicos muestra cada sección vacía, y la fecha sale del examen clínico', () => {
    const root = setup(
      of(
        record({
          patient: patient({ dni: null, birthDate: '', phone: null, email: null, occupation: null }),
          medicalHistory: null,
          hygieneHabits: null,
          initialDiagnosis: null,
        }),
      ),
    );
    const text = root.textContent ?? '';

    expect(root.querySelector('.history__head')?.textContent).toContain('14/03/2025');
    expect(facts(root.querySelectorAll('.history__part')[0])).not.toHaveProperty('Documento');
    expect(text).toContain('Sin antecedentes registrados');
    expect(text).toContain('Sin hábitos registrados');
    expect(text).toContain('Todavía no hay un diagnóstico registrado');
  });

  it('un diagnóstico sin hallazgos lo dice', () => {
    const base = record();
    const root = setup(of(record({ initialDiagnosis: { ...base.initialDiagnosis!, findings: [], notes: null } })));

    expect(root.textContent).toContain('No se registraron hallazgos');
    expect(root.querySelector('.diagnosis__notes')).toBeNull();
  });

  describe('Mis datos', () => {
    it('arriba van sus datos de contacto y debajo su historia clínica, entera y sin nada que abrir', () => {
      const root = setup(of(record()));

      expect(root.querySelector('h1')?.textContent).toContain('Mis datos');
      expect(root.querySelector('app-my-contact')).not.toBeNull();
      expect(root.querySelector('details')).toBeNull();
      expect(root.querySelector('.history h2')?.textContent).toContain('Tu historia clínica inicial');
      expect([...root.querySelectorAll('.history__title')].map((t) => t.textContent)).toEqual([
        'Datos personales',
        'Antecedentes médicos',
        'Hábitos de higiene',
        'Examen clínico',
        'Diagnóstico inicial',
      ]);
      // El teléfono y el correo están arriba, donde se cambian: aquí no se repiten.
      expect([...root.querySelectorAll('.history dt')].map((t) => t.textContent)).not.toContain('Teléfono');
    });

    describe('Asistente por WhatsApp', () => {
      it.each([
        ['con ficha', () => of(record())],
        ['sin ficha todavía (404)', () => throwError(() => ({ status: 404 }))],
        ['mientras carga', () => NEVER],
        ['si la ficha no cargó', () => throwError(() => ({ status: 500 }))],
      ] as const)('está %s, en su tarjeta y antes de «La app en este dispositivo»', (_case, response) => {
        const root = setup(response());

        const section = root.querySelector('app-whatsapp-assistant-section');
        expect(section?.querySelector('h2')?.textContent).toContain('Asistente por WhatsApp');
        const card = section?.closest('.profile__whatsapp');
        expect(card?.classList.contains('card')).toBe(true);
        expect(card?.nextElementSibling?.querySelector('app-pwa-device-section')).not.toBeNull();
        expect(section?.closest('details')).toBeNull();
      });

      it('le habla al paciente: vincular su número, sin prometer su historia clínica', async () => {
        const root = setup(of(record()));

        await vi.waitFor(() =>
          expect(root.querySelector('.wa__lead')?.textContent?.trim()).toBe(
            'Vincula tu número para que el asistente sepa que eres tú cuando le escribes por WhatsApp, aunque compartas el número con tu familia.',
          ),
        );
        expect(root.querySelector('[data-action="link"]')?.textContent?.trim()).toBe('Vincular mi WhatsApp');
        expect(root.querySelector('app-whatsapp-assistant-section')?.textContent).not.toContain('pacientes');
      });

      it('donde la historia clínica se consulta por WhatsApp, se lo dice', async () => {
        const root = setup(of(record()), { clinicalByWhatsapp: true });

        await vi.waitFor(() =>
          expect(root.querySelector('.wa__lead')?.textContent?.trim()).toBe(
            'Vincula tu número para que el asistente te reconozca por WhatsApp y puedas preguntarle también por tu historia clínica.',
          ),
        );
      });

      it('en el navegador de la computadora sigue estando: vincular no depende del dispositivo', () => {
        const root = setup(of(record()), { push: 'off', canInstall: true, computer: true });

        expect(root.querySelector('.profile__whatsapp app-whatsapp-assistant-section')).not.toBeNull();
        expect(root.querySelector('.profile__whatsapp')?.nextElementSibling?.querySelector('app-guide-link')).not.toBeNull();
      });
    });

    describe('La app en este dispositivo', () => {
      it.each([
        ['con ficha', () => of(record())],
        ['sin ficha todavía (404)', () => throwError(() => ({ status: 404 }))],
        ['mientras carga', () => NEVER],
        ['si la ficha no cargó', () => throwError(() => ({ status: 500 }))],
      ] as const)('está %s, después del contenido y antes de la guía y de «Cerrar sesión»', (_case, response) => {
        const root = setup(response());

        const section = root.querySelector('app-pwa-device-section');
        expect(section?.querySelector('h2')?.textContent).toContain('La app en este dispositivo');
        expect(section?.querySelectorAll('.device__row')).toHaveLength(2);
        const card = section?.closest('.profile__device');
        const guide = card?.nextElementSibling;
        expect(guide?.querySelector('app-guide-link a')?.getAttribute('href')).toBe('/dashboard/guia');
        expect(guide?.nextElementSibling?.classList.contains('profile__logout')).toBe(true);
      });

      it('en el navegador de la computadora no aparece, ni queda su tarjeta vacía', () => {
        const root = setup(of(record()), { push: 'off', canInstall: true, computer: true });

        expect(root.querySelector('.profile__device')).toBeNull();
        expect(root.querySelector('app-pwa-device-section')).toBeNull();
      });

      it('va fuera de la historia clínica', () => {
        const root = setup(of(record()));

        const section = root.querySelector('app-pwa-device-section');
        expect(section?.closest('.history')).toBeNull();
        // El título de la página sigue siendo el único h1.
        expect(root.querySelectorAll('h1')).toHaveLength(1);
      });

      it('le dice al paciente para qué le sirven los avisos y abre la hoja para activarlos', () => {
        const root = setup(of(record()), { push: 'off', canInstall: true });
        const sheet = TestBed.inject(PwaSheetService);

        const notifications = root.querySelector<HTMLElement>('[data-row="notifications"]')!;
        expect(notifications.textContent).toContain('Desactivadas');
        expect(notifications.textContent).toContain('Te recordamos tus citas y te avisamos de cualquier cambio.');
        expect(root.querySelector('[data-row="install"] button')?.textContent).toContain('Instalar');

        notifications.querySelector<HTMLButtonElement>('button')!.click();

        expect(sheet.mode()).toBe('notifications');
        sheet.close();
      });
    });

    it('"Cerrar sesión" cierra la sesión y lleva al ingreso', async () => {
      const root = setup(of(record()));
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      root.querySelector<HTMLButtonElement>('.profile__logout')!.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(logout).toHaveBeenCalled();
      expect(navigate).toHaveBeenCalledWith(['/auth/login']);
    });
  });
});
