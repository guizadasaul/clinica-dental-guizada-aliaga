import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { PatientInvitesService } from '../../../patient-invites/application/patient-invites.service';
import type { PatientsService } from '../../../patients/application/patients.service';
import {
  dentalExam,
  medicalHistory,
  patientRecord,
} from '../../application/testing/clinical-fixtures';
import { DOCTOR_ID } from '../../application/testing/doctor-fixtures';
import { CHAT_ACTION_KINDS } from '../../domain/ChatAction';
import { InvalidActionPayloadError } from '../../domain/ChatActionHandler';
import type { ChatActionExecution } from '../../domain/ChatActionHandler';
import { medicalHistorySignature } from '../tools/clinical-views';
import { APPOINTMENT_ACTION_HANDLERS } from './appointment.handlers';
import {
  CLINICAL_ACTION_HANDLERS,
  DiagnosisUpdateHandler,
  MedicalHistoryUpdateHandler,
  PatientContactUpdateHandler,
  PatientInviteSendHandler,
} from './clinical.handlers';
import { PLAN_ACTION_HANDLERS } from './plan.handlers';

const EXECUTION: ChatActionExecution = {
  userId: DOCTOR_ID,
  authUserId: 'auth-1',
  locale: 'es',
};
const PATIENT = '11111111-1111-4111-8111-111111111111';
const PANEL = 'http://localhost:4200/dashboard';
const FILE = { label: 'Abrir la ficha', url: `${PANEL}/pacientes/${PATIENT}` };

describe('manejadores de la historia clínica y los datos del paciente', () => {
  const patientsService = {
    findOneWithUser: jest.fn(),
    updatePatient: jest.fn(),
    findMedicalHistory: jest.fn(),
    upsertMedicalHistory: jest.fn(),
    findCurrentDentalExam: jest.fn(),
    createDentalExam: jest.fn(),
  };
  const invitesService = { createInvite: jest.fn() };
  const patients = patientsService as unknown as PatientsService;
  const invites = invitesService as unknown as PatientInvitesService;

  const contact = () => new PatientContactUpdateHandler(patients);
  const invite = () => new PatientInviteSendHandler(patients, invites);
  const history = () => new MedicalHistoryUpdateHandler(patients);
  const diagnosis = () => new DiagnosisUpdateHandler(patients);

  function expectNothingWritten(): void {
    expect(patientsService.updatePatient).not.toHaveBeenCalled();
    expect(patientsService.upsertMedicalHistory).not.toHaveBeenCalled();
    expect(patientsService.createDentalExam).not.toHaveBeenCalled();
    expect(invitesService.createInvite).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    jest.clearAllMocks();
    patientsService.findOneWithUser.mockResolvedValue(patientRecord());
    patientsService.findMedicalHistory.mockResolvedValue(null);
    patientsService.findCurrentDentalExam.mockResolvedValue(null);
    patientsService.createDentalExam.mockResolvedValue(
      dentalExam([], { id: 'exam-nuevo' }),
    );
    invitesService.createInvite.mockResolvedValue({});
  });

  it('con los de la agenda y los de cobros, hay un manejador por cada tipo de propuesta', () => {
    const kinds = [contact(), invite(), history(), diagnosis()].map(
      (handler) => handler.kind,
    );

    expect(CLINICAL_ACTION_HANDLERS).toHaveLength(kinds.length);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect(
      APPOINTMENT_ACTION_HANDLERS.length +
        PLAN_ACTION_HANDLERS.length +
        CLINICAL_ACTION_HANDLERS.length,
    ).toBe(CHAT_ACTION_KINDS.length);
    for (const kind of kinds) {
      expect(CHAT_ACTION_KINDS).toContain(kind);
    }
  });

  it('cada uno pide la historia clínica encendida, además de las acciones', () => {
    for (const handler of [contact(), invite(), history(), diagnosis()]) {
      expect(handler.requires).toBe('clinical');
    }
  });

  describe('el botón para hacerlo a mano si no se pudo guardar', () => {
    it.each([
      ['los datos de contacto', contact, FILE.label, FILE.url],
      ['los antecedentes', history, FILE.label, FILE.url],
      [
        'el diagnóstico',
        diagnosis,
        'Abrir su diagnóstico',
        `${PANEL}/pacientes/${PATIENT}/diagnostico`,
      ],
      [
        'la invitación',
        invite,
        'Enviar su registro',
        `${PANEL}/pacientes/${PATIENT}/registro`,
      ],
    ])('%s lleva a la pantalla de ese paciente', (_case, make, label, url) => {
      expect(make().manualLink('es', { patientId: PATIENT })).toEqual({
        label,
        url,
      });
    });

    it.each([
      ['sin datos (ya se borraron)', null],
      ['con algo que no es un id', { patientId: '../../admin' }],
    ])('%s lleva a la lista de pacientes, sin fallar', (_case, payload) => {
      expect(diagnosis().manualLink('es', payload)).toEqual({
        label: 'Ver los pacientes',
        url: `${PANEL}/pacientes`,
      });
    });
  });

  describe('cambiar datos de contacto', () => {
    const payload = {
      patientId: PATIENT,
      changes: { phone: '+59171234567', zona: 'Sopocachi' },
      previous: { phone: '+59170012345', zona: null },
    };

    it('guarda solo lo que mostró la tarjeta, con el servicio del panel', async () => {
      await expect(contact().execute(EXECUTION, payload)).resolves.toEqual({
        ref: PATIENT,
        links: [FILE],
      });

      expect(patientsService.updatePatient).toHaveBeenCalledTimes(1);
      expect(patientsService.updatePatient).toHaveBeenCalledWith(PATIENT, {
        phone: '+59171234567',
        zona: 'Sopocachi',
      });
    });

    it('si el dato cambió desde que se armó la tarjeta, no guarda nada', async () => {
      patientsService.findOneWithUser.mockResolvedValue(
        patientRecord({ phone: '+59170000009' }),
      );

      await expect(contact().execute(EXECUTION, payload)).rejects.toThrow(
        new ConflictException(
          'La ficha cambió mientras tanto. Pídemelo otra vez para ver los datos de ahora',
        ),
      );
      expectNothingWritten();
    });

    it('si alguien cargó un dato que estaba vacío, tampoco', async () => {
      patientsService.findOneWithUser.mockResolvedValue(
        patientRecord({ zona: 'Calacoto' }),
      );

      await expect(contact().execute(EXECUTION, payload)).rejects.toThrow(
        ConflictException,
      );
      expectNothingWritten();
    });

    it('un usuario sin ficha de paciente no se toca', async () => {
      patientsService.findOneWithUser.mockResolvedValue({
        ...patientRecord(),
        patient: null,
      });

      await expect(contact().execute(EXECUTION, payload)).rejects.toThrow(
        NotFoundException,
      );
      expectNothingWritten();
    });

    it('deja pasar el rechazo del servicio (un teléfono que ya usa otra cuenta)', async () => {
      patientsService.updatePatient.mockRejectedValue(
        new ConflictException('Ese teléfono ya está en uso'),
      );

      await expect(contact().execute(EXECUTION, payload)).rejects.toThrow(
        'Ese teléfono ya está en uso',
      );
    });

    it.each<[string, Record<string, unknown>]>([
      ['sin cambios', { ...payload, changes: {} }],
      [
        'con el nombre del paciente',
        { ...payload, changes: { firstName: 'Anita' } },
      ],
      ['con el documento', { ...payload, changes: { dni: '123' } }],
      [
        'con el doctor asignado',
        { ...payload, changes: { assignedDoctorId: 'doctor-2' } },
      ],
      ['con un valor que no es texto', { ...payload, changes: { phone: 7 } }],
      ['con un valor vacío', { ...payload, changes: { zona: '' } }],
      [
        'sin lo que había antes en ese dato',
        { ...payload, previous: { phone: '+59170012345' } },
      ],
      ['sin los datos de antes', { patientId: PATIENT, changes: {} }],
      ['sin paciente', { changes: payload.changes, previous: {} }],
    ])('una propuesta %s no se ejecuta', async (_case, bad) => {
      await expect(contact().execute(EXECUTION, bad)).rejects.toThrow(
        InvalidActionPayloadError,
      );
      expectNothingWritten();
    });
  });

  describe('invitar a crear la cuenta', () => {
    const byEmail = {
      patientId: PATIENT,
      channel: 'email',
      destination: 'ana@example.com',
    };
    const byWhatsapp = {
      patientId: PATIENT,
      channel: 'whatsapp',
      destination: '+59170012345',
    };
    const WA_URL = 'https://wa.me/59170012345?text=Hola%20Ana';

    it('por correo la envía el servicio del panel y deja el botón a la ficha', async () => {
      await expect(invite().execute(EXECUTION, byEmail)).resolves.toEqual({
        ref: null,
        links: [FILE],
      });

      expect(invitesService.createInvite).toHaveBeenCalledTimes(1);
      expect(invitesService.createInvite).toHaveBeenCalledWith(
        PATIENT,
        'email',
      );
    });

    it('por WhatsApp devuelve el botón que abre el mensaje, y no guarda el link en ningún lado', async () => {
      invitesService.createInvite.mockResolvedValue({ whatsappUrl: WA_URL });

      await expect(invite().execute(EXECUTION, byWhatsapp)).resolves.toEqual({
        ref: null,
        links: [{ label: 'Abrir WhatsApp', url: WA_URL }],
      });
      expect(invitesService.createInvite).toHaveBeenCalledWith(
        PATIENT,
        'whatsapp',
      );
    });

    it('si mientras tanto creó su cuenta, no invita', async () => {
      patientsService.findOneWithUser.mockResolvedValue(
        patientRecord({ hasAccount: true }),
      );

      await expect(invite().execute(EXECUTION, byEmail)).rejects.toThrow(
        new ConflictException(
          'El paciente ya creó su cuenta: no necesita invitación',
        ),
      );
      expectNothingWritten();
    });

    it.each([
      ['el correo', byEmail, { email: 'otra@example.com' }],
      ['el teléfono', byWhatsapp, { phone: '+59170000009' }],
      ['el correo (ya no tiene)', byEmail, { email: null }],
    ])(
      'si cambió %s que mostró la tarjeta, no invita',
      async (_case, payload, record) => {
        patientsService.findOneWithUser.mockResolvedValue(
          patientRecord(record),
        );

        await expect(invite().execute(EXECUTION, payload)).rejects.toThrow(
          'La ficha cambió mientras tanto',
        );
        expectNothingWritten();
      },
    );

    it.each<[string, Record<string, unknown>]>([
      ['por otro medio', { ...byEmail, channel: 'sms' }],
      ['sin medio', { patientId: PATIENT, destination: 'ana@example.com' }],
      ['sin destino', { patientId: PATIENT, channel: 'email' }],
      ['sin paciente', { channel: 'email', destination: 'ana@example.com' }],
    ])('una propuesta %s no se ejecuta', async (_case, bad) => {
      await expect(invite().execute(EXECUTION, bad)).rejects.toThrow(
        InvalidActionPayloadError,
      );
      expectNothingWritten();
    });
  });

  describe('cambiar los antecedentes', () => {
    const SINCE = new Date('2025-01-15T00:00:00Z');
    const RECORDED = medicalHistory({
      conditions: [{ code: 'diabetes', name: 'Diabetes', notes: 'Tipo 2' }],
      otherDiseases: 'Migraña',
      anesthesiaReactions: false,
      medications: [
        {
          id: 'm-1',
          drugName: 'Metformina',
          dose: '850 mg',
          frequency: null,
          startedAt: SINCE,
        },
      ],
    });
    const change = {
      addConditions: [{ code: 'alergias', notes: 'Penicilina' }],
      removeConditions: [],
      addMedications: [{ drugName: 'Losartán', dose: '50 mg' }],
      removeMedications: [],
      addOtherDiseases: 'Gastritis',
      anesthesiaReactions: 'yes',
    };
    const payload = {
      patientId: PATIENT,
      expected: medicalHistorySignature(RECORDED),
      change,
    };

    beforeEach(() => {
      patientsService.findMedicalHistory.mockResolvedValue(RECORDED);
    });

    it('manda el conjunto completo: lo que había más el cambio', async () => {
      await expect(history().execute(EXECUTION, payload)).resolves.toEqual({
        ref: PATIENT,
        links: [FILE],
      });

      expect(patientsService.upsertMedicalHistory).toHaveBeenCalledTimes(1);
      expect(patientsService.upsertMedicalHistory).toHaveBeenCalledWith(
        PATIENT,
        {
          conditions: [
            { code: 'diabetes', notes: 'Tipo 2' },
            { code: 'alergias', notes: 'Penicilina' },
          ],
          otherDiseases: 'Migraña; Gastritis',
          gestationLmpDate: undefined,
          anesthesiaReactions: true,
          medications: [
            { drugName: 'Metformina', dose: '850 mg', startedAt: SINCE },
            { drugName: 'Losartán', dose: '50 mg', frequency: undefined },
          ],
        },
      );
    });

    it('si los antecedentes cambiaron desde que se armó la tarjeta, no pisa nada', async () => {
      patientsService.findMedicalHistory.mockResolvedValue(
        medicalHistory({
          ...RECORDED,
          conditions: [
            ...RECORDED.conditions,
            { code: 'asma', name: 'Asma', notes: null },
          ],
        }),
      );

      await expect(history().execute(EXECUTION, payload)).rejects.toThrow(
        new ConflictException(
          'La ficha cambió mientras tanto. Pídemelo otra vez para ver los datos de ahora',
        ),
      );
      expectNothingWritten();
    });

    it('si se armó sin antecedentes y ahora los hay, tampoco', async () => {
      await expect(
        history().execute(EXECUTION, { ...payload, expected: 'none' }),
      ).rejects.toThrow(ConflictException);
      expectNothingWritten();
    });

    it('sin antecedentes previos los crea con el cambio', async () => {
      patientsService.findMedicalHistory.mockResolvedValue(null);

      await history().execute(EXECUTION, {
        patientId: PATIENT,
        expected: 'none',
        change: {
          addConditions: [{ code: 'asma' }],
          removeConditions: [],
          addMedications: [],
          removeMedications: [],
          lastPeriodDate: '2026-11-05',
        },
      });

      expect(patientsService.upsertMedicalHistory).toHaveBeenCalledWith(
        PATIENT,
        {
          conditions: [{ code: 'asma', notes: undefined }],
          otherDiseases: undefined,
          gestationLmpDate: new Date('2026-11-05T00:00:00Z'),
          anesthesiaReactions: null,
          medications: [],
        },
      );
    });

    it('«ya no está embarazada» borra la fecha y deja lo demás', async () => {
      const pregnant = medicalHistory({
        ...RECORDED,
        gestationLmpDate: new Date('2026-10-01T00:00:00Z'),
      });
      patientsService.findMedicalHistory.mockResolvedValue(pregnant);

      await history().execute(EXECUTION, {
        patientId: PATIENT,
        expected: medicalHistorySignature(pregnant),
        change: {
          addConditions: [],
          removeConditions: [],
          addMedications: [],
          removeMedications: [],
          notPregnant: true,
        },
      });

      expect(patientsService.upsertMedicalHistory).toHaveBeenCalledWith(
        PATIENT,
        expect.objectContaining({
          gestationLmpDate: undefined,
          conditions: [{ code: 'diabetes', notes: 'Tipo 2' }],
          otherDiseases: 'Migraña',
          anesthesiaReactions: false,
        }),
      );
    });

    it.each<[string, Record<string, unknown>]>([
      ['sin la versión que leyó', { patientId: PATIENT, change }],
      ['sin el cambio', { patientId: PATIENT, expected: 'none' }],
      [
        'sin una de las listas',
        { ...payload, change: { ...change, removeConditions: undefined } },
      ],
      [
        'con un antecedente sin código',
        { ...payload, change: { ...change, addConditions: [{}] } },
      ],
      [
        'con un medicamento sin nombre',
        { ...payload, change: { ...change, addMedications: [{ dose: '1' }] } },
      ],
      [
        'con un valor de anestesia que no existe',
        { ...payload, change: { ...change, anesthesiaReactions: 'maybe' } },
      ],
      [
        'con una fecha mal escrita',
        { ...payload, change: { ...change, lastPeriodDate: '05/11/2026' } },
      ],
      [
        'con una fecha que no existe',
        { ...payload, change: { ...change, lastPeriodDate: '2026-13-45' } },
      ],
    ])('una propuesta %s no se ejecuta', async (_case, bad) => {
      await expect(history().execute(EXECUTION, bad)).rejects.toThrow(
        InvalidActionPayloadError,
      );
      expectNothingWritten();
    });
  });

  describe('cambiar el diagnóstico', () => {
    const findings = [
      {
        diagnosisCode: 'caries_segundo_grado',
        toothNumbers: [16],
        modifierValue: 'clase_ii',
        description: 'Cara oclusal',
        xrayRequested: true,
        notes: 'Controlar',
      },
      { diagnosisCode: 'gingivitis', toothNumbers: [31, 32] },
      { diagnosisCode: 'lesion_lengua', xrayRequested: false },
    ];
    const payload = {
      patientId: PATIENT,
      expectedExamId: 'exam-7',
      findings,
      changeReason: 'Control de diciembre',
    };

    beforeEach(() => {
      patientsService.findCurrentDentalExam.mockResolvedValue(
        dentalExam([], { id: 'exam-7' }),
      );
    });

    it('guarda la versión nueva con el servicio del panel, a nombre de quien confirma', async () => {
      await expect(diagnosis().execute(EXECUTION, payload)).resolves.toEqual({
        ref: 'exam-nuevo',
        links: [FILE],
      });

      expect(patientsService.createDentalExam).toHaveBeenCalledTimes(1);
      expect(patientsService.createDentalExam).toHaveBeenCalledWith(
        PATIENT,
        'auth-1',
        {
          findings: [
            findings[0],
            {
              diagnosisCode: 'gingivitis',
              toothNumbers: [31, 32],
              modifierValue: undefined,
              description: undefined,
              xrayRequested: false,
              notes: undefined,
            },
            {
              diagnosisCode: 'lesion_lengua',
              toothNumbers: undefined,
              modifierValue: undefined,
              description: undefined,
              xrayRequested: false,
              notes: undefined,
            },
          ],
          changeReason: 'Control de diciembre',
        },
      );
    });

    it('no decide el tipo de versión ni quién la registró: eso lo pone el servicio', async () => {
      await diagnosis().execute(EXECUTION, {
        ...payload,
        kind: 'diagnosis',
        recordedBy: 'doctor-2',
      });

      const [, authUserId, data] = patientsService.createDentalExam.mock
        .calls[0] as [string, string, Record<string, unknown>];
      expect(authUserId).toBe('auth-1');
      expect(Object.keys(data)).toEqual(['findings', 'changeReason']);
    });

    it('el primer diagnóstico va sin motivo', async () => {
      patientsService.findCurrentDentalExam.mockResolvedValue(null);

      await diagnosis().execute(EXECUTION, {
        patientId: PATIENT,
        expectedExamId: null,
        findings: [findings[0]],
      });

      expect(patientsService.createDentalExam).toHaveBeenCalledWith(
        PATIENT,
        'auth-1',
        { findings: [findings[0]], changeReason: undefined },
      );
    });

    it('un diagnóstico sin hallazgos (boca sana) es válido', async () => {
      await diagnosis().execute(EXECUTION, { ...payload, findings: [] });

      expect(patientsService.createDentalExam).toHaveBeenCalledWith(
        PATIENT,
        'auth-1',
        { findings: [], changeReason: 'Control de diciembre' },
      );
    });

    it('si alguien guardó otra versión mientras tanto, no la pisa', async () => {
      patientsService.findCurrentDentalExam.mockResolvedValue(
        dentalExam([], { id: 'exam-8' }),
      );

      await expect(diagnosis().execute(EXECUTION, payload)).rejects.toThrow(
        new ConflictException(
          'El diagnóstico cambió mientras tanto. Pídemelo otra vez para ver los datos de ahora',
        ),
      );
      expectNothingWritten();
    });

    it('si se armó como primer diagnóstico y ya hay uno, tampoco', async () => {
      await expect(
        diagnosis().execute(EXECUTION, { ...payload, expectedExamId: null }),
      ).rejects.toThrow(ConflictException);
      expectNothingWritten();
    });

    it('sin la identidad de la sesión que confirma no guarda nada', async () => {
      await expect(
        diagnosis().execute({ ...EXECUTION, authUserId: null }, payload),
      ).rejects.toThrow(ForbiddenException);
      expect(patientsService.findCurrentDentalExam).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it.each<[string, Record<string, unknown>]>([
      ['sin la versión que leyó', { patientId: PATIENT, findings }],
      ['sin hallazgos', { patientId: PATIENT, expectedExamId: 'exam-7' }],
      [
        'con un hallazgo sin diagnóstico',
        { ...payload, findings: [{ toothNumbers: [16] }] },
      ],
      [
        'con una pieza que no existe',
        {
          ...payload,
          findings: [{ diagnosisCode: 'endodoncia', toothNumbers: [99] }],
        },
      ],
      [
        'con una pieza que no es un número',
        {
          ...payload,
          findings: [{ diagnosisCode: 'endodoncia', toothNumbers: ['16'] }],
        },
      ],
      [
        'con una clase que no existe',
        {
          ...payload,
          findings: [
            {
              diagnosisCode: 'caries_segundo_grado',
              toothNumbers: [16],
              modifierValue: 'clase_ix',
            },
          ],
        },
      ],
      [
        'con más hallazgos que el tope del panel',
        {
          ...payload,
          findings: Array.from({ length: 101 }, () => ({
            diagnosisCode: 'lesion_lengua',
          })),
        },
      ],
      ['con un motivo que no es texto', { ...payload, changeReason: 7 }],
    ])('una propuesta %s no se ejecuta', async (_case, bad) => {
      await expect(diagnosis().execute(EXECUTION, bad)).rejects.toThrow(
        InvalidActionPayloadError,
      );
      expectNothingWritten();
    });
  });
});
