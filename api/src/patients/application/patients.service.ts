import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Inject,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PatientRepository } from '../domain/PatientRepository';
import type {
  IPatientRepository,
  CreatePatientData,
  UpdatePatientData,
  MedicalConditionEntryData,
  HygieneHabitsData,
  ClinicalExamData,
  OdontogramEntryData,
  CreateToothProcedureData,
  DentalExamFindingData,
  ToothProceduresToCreate,
} from '../domain/PatientRepository';
import { UserRepository } from '../../auth/domain/UserRepository';
import type { UserRepository as IUserRepository } from '../../auth/domain/UserRepository';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import { ACCOUNT_DISABLED_MESSAGE } from '../../auth/domain/account-disabled';
import { PhoneLoginError } from '../../auth/domain/value-objects/PhoneLoginError';
import { SupabaseAdminService } from '../../auth/infrastructure/SupabaseAdminService';
import { toE164, toLoginE164 } from '../../shared/phone.util';
import { canonicalPlace } from '../domain/place-names';
import type { PatientFieldOptions } from '../domain/place-names';
import { TreatmentRepository } from '../../treatments/domain/TreatmentRepository';
import type { ITreatmentRepository } from '../../treatments/domain/TreatmentRepository';
import type { Treatment } from '../../treatments/domain/Treatment';
import {
  assertTeethMatchApplicationType,
  typeGeneratesOdontogramEntries,
  teethForApplicationType,
  InvalidApplicationTypeError,
} from '../../treatments/domain/TreatmentApplicationType';
import type { TreatmentApplicationType } from '../../treatments/domain/TreatmentApplicationType';
import { DiagnosisRepository } from '../../diagnoses/domain/DiagnosisRepository';
import type { IDiagnosisRepository } from '../../diagnoses/domain/DiagnosisRepository';
import type { Diagnosis } from '../../diagnoses/domain/Diagnosis';
import { MedicalConditionRepository } from '../../medical-conditions/domain/MedicalConditionRepository';
import type { IMedicalConditionRepository } from '../../medical-conditions/domain/MedicalConditionRepository';
import { toothTypeFor } from '../../shared/validators/tooth.validator';
import {
  assertValidSurfacesForTooth,
  InvalidToothSurfaceError,
} from '../../shared/validators/tooth-surface.validator';
import {
  BLACK_CLASSES,
  MOBILITY_GRADES,
} from '../../shared/validators/clinical-options';
import {
  clinicDateKey,
  clinicDayStart,
} from '../../notifications/application/notification-messages';
import type { Patient } from '../domain/Patient';
import type { AuthenticatedUser } from '../../auth/domain/AuthenticatedUser';
import type { MedicalHistory } from '../domain/MedicalHistory';
import type { HygieneHabits } from '../domain/HygieneHabits';
import type { ClinicalExam } from '../domain/ClinicalExam';
import type { PatientWithUser } from '../domain/PatientWithUser';
import type { PatientBrief } from '../domain/PatientBrief';
import type { OdontogramEntry } from '../domain/OdontogramEntry';
import type { ToothProcedure } from '../domain/ToothProcedure';
import type { PatientClinicalRecord } from '../domain/PatientClinicalRecord';
import type {
  DentalExam,
  DentalExamKind,
  DentalExamVersionSummary,
} from '../domain/DentalExam';

/** Un diente dentro de una aplicación, con sus propias superficies (CLI-41). */
export interface ToothApplicationInput {
  number: number;
  /** Códigos de tooth_surfaces (CLI-49) — p.ej. ['vestibular', 'occlusal']. */
  surfaces?: string[];
}

export interface CreateToothProcedureInput {
  teeth: ToothApplicationInput[];
  treatmentId: string;
  priceCharged: number;
  /** Para aplicaciones por unidad/caja — ver TreatmentApplicationType.typeAllowsQuantity(). */
  quantity?: number;
  procedureDate?: Date;
  notes?: string;
}

/** Un tratamiento validado y listo para registrar (CLI-226). */
export interface PreparedToothProcedure {
  treatment: Treatment;
  procedures: ToothProceduresToCreate;
}

interface CreateDentalExamFindingInput {
  diagnosisCode: string;
  toothNumbers?: number[];
  modifierValue?: string;
  description?: string;
  xrayRequested?: boolean;
  notes?: string;
}

interface CreateDentalExamInput {
  findings: CreateDentalExamFindingInput[];
  kind?: DentalExamKind;
  changeReason?: string;
  notes?: string;
}

/** Una condición dentro del historial, con SU código de catálogo (CLI-50). */
interface MedicalConditionEntryInput {
  code: string;
  notes?: string;
}

interface PatientMedicationInput {
  drugName: string;
  dose?: string;
  frequency?: string;
  startedAt?: Date;
}

interface UpsertMedicalHistoryInput {
  conditions?: MedicalConditionEntryInput[];
  otherDiseases?: string;
  gestationLmpDate?: Date;
  // Tri-estado (Sí / No / No sabe) — `null` es un valor legítimo, distinto
  // de "no enviado" (`undefined`).
  anesthesiaReactions?: boolean | null;
  medications?: PatientMedicationInput[];
}

/** "Nombre Apellido Paterno Materno" de una ficha o de los datos de alta. */
function patientFullName(p: {
  firstName: string;
  lastNamePaternal: string;
  lastNameMaternal?: string | null;
}): string {
  return [p.firstName, p.lastNamePaternal, p.lastNameMaternal]
    .filter(Boolean)
    .join(' ');
}

/** Mensaje al intentar tratar o presupuestar a un paciente sin diagnóstico (CLI-189). */
export const NO_DIAGNOSIS_MESSAGE =
  'Primero termina el diagnóstico del paciente.';

@Injectable()
export class PatientsService {
  constructor(
    @Inject(PatientRepository)
    private readonly patientRepo: IPatientRepository,
    @Inject(UserRepository)
    private readonly userRepo: IUserRepository,
    @Inject(TreatmentRepository)
    private readonly treatmentRepo: ITreatmentRepository,
    @Inject(DiagnosisRepository)
    private readonly diagnosisRepo: IDiagnosisRepository,
    @Inject(MedicalConditionRepository)
    private readonly medicalConditionRepo: IMedicalConditionRepository,
    private readonly supabaseAdminService: SupabaseAdminService,
  ) {}

  /** doctorId es un filtro de conveniencia (no de seguridad) — visibilidad compartida sin él, igual que siempre. */
  findAll(doctorId?: string): Promise<PatientWithUser[]> {
    return this.patientRepo.findAllWithUsers(doctorId);
  }

  /** La ficha de un paciente para su página propia en el panel del doctor. */
  async findOneWithUser(patientId: string): Promise<PatientWithUser> {
    const found = await this.patientRepo.findWithUserByPatientId(patientId);
    if (!found) {
      throw new NotFoundException(`Paciente con id ${patientId} no encontrado`);
    }
    return found;
  }

  /** CLI-266: para agendar, primero los pacientes que el doctor atendió hace poco. */
  findRecentlyTreatedIds(doctorId: string, limit: number): Promise<string[]> {
    return this.patientRepo.findRecentlyTreatedIds(doctorId, limit);
  }

  /**
   * El resumen de varias fichas para el Inicio del doctor, en el orden en que
   * se pidieron. Las que no existen o están dadas de baja se omiten. La
   * última visita es la última cita anterior al inicio de hoy en la hora de
   * la clínica: la cita de hoy nunca cuenta como "última visita".
   */
  async findBriefs(
    patientIds: string[],
    now: Date = new Date(),
  ): Promise<PatientBrief[]> {
    // Postgres devuelve los UUID en minúsculas: se piden y se buscan así.
    const ids = [...new Set(patientIds.map((id) => id.toLowerCase()))];
    const briefs = await this.patientRepo.findBriefs(
      ids,
      clinicDayStart(clinicDateKey(now)),
    );
    const byId = new Map(briefs.map((brief) => [brief.patientId, brief]));
    return ids
      .map((id) => byId.get(id))
      .filter((brief): brief is PatientBrief => brief !== undefined);
  }

  /**
   * El dashboard del doctor ya usa este endpoint para crear la ficha de OTRO
   * usuario (selecciona un userId de la lista) — por eso la resolución del
   * target no puede ser simplemente "usar el propio id del caller". Un
   * odontólogo puede targetear cualquier userId; un paciente solo el suyo.
   */
  /**
   * Baja lógica de un paciente (CLI-184). No borra ninguna fila: ver
   * PatientRepository.softDeletePatient. Se rechaza si todavía tiene citas
   * futuras o saldo pendiente, diciendo cuáles.
   */
  async deletePatient(callerAuthUserId: string, userId: string): Promise<void> {
    const caller = await this.userRepo.findByAuthUserId(callerAuthUserId);
    if (!caller) {
      throw new NotFoundException(
        'Usuario autenticado no encontrado en la base de datos',
      );
    }
    const target = await this.userRepo.findById(userId);
    if (target?.role !== UserRole.PATIENT || !target.isActive) {
      throw new NotFoundException('Paciente no encontrado');
    }

    const { futureAppointments, balance } =
      await this.patientRepo.findDeletionBlockers(userId);
    // El nombre de la ficha, el mismo que ve el doctor en la lista; el de la
    // cuenta (users.display_name) puede ser otro.
    const ficha = await this.patientRepo.findByUserId(userId);
    const name = ficha
      ? patientFullName(ficha)
      : (target.displayName ?? 'este paciente');
    const reasons: string[] = [];
    if (futureAppointments > 0) {
      reasons.push(
        futureAppointments === 1
          ? '1 cita pendiente'
          : `${futureAppointments} citas pendientes`,
      );
    }
    if (balance > 0) {
      reasons.push(`un saldo pendiente de Bs ${balance.toFixed(2)}`);
    }
    if (reasons.length > 0) {
      throw new ConflictException(
        `No se puede eliminar a ${name}: tiene ${reasons.join(' y ')}. Resuélvelo antes de eliminarlo.`,
      );
    }

    await this.patientRepo.softDeletePatient(userId, caller.id);
  }

  /** Sugerencias para lugar de nacimiento, zona y ciudad (CLI-178). */
  findFieldOptions(): Promise<PatientFieldOptions> {
    return this.patientRepo.findFieldOptions();
  }

  /**
   * Lugar de nacimiento, zona y ciudad se guardan unificados (CLI-178): si el
   * valor coincide sin importar mayúsculas ni tildes con uno ya usado, se usa
   * ese; si no, queda con mayúscula inicial por palabra.
   */
  private async withCanonicalPlaces<
    T extends { birthPlace?: string; zona?: string; ciudad?: string },
  >(data: T): Promise<T> {
    if (!data.birthPlace && !data.zona && !data.ciudad) {
      return data;
    }
    const known = await this.patientRepo.findFieldOptions();
    return {
      ...data,
      ...(data.birthPlace && {
        birthPlace: canonicalPlace(data.birthPlace, known.birthPlaces),
      }),
      ...(data.zona && { zona: canonicalPlace(data.zona, known.zonas) }),
      ...(data.ciudad && {
        ciudad: canonicalPlace(data.ciudad, known.ciudades),
      }),
    };
  }

  async createPatient(
    callerAuthUserId: string,
    requestedUserId: string | undefined,
    rawData: CreatePatientData,
  ): Promise<Patient> {
    const caller = await this.userRepo.findByAuthUserId(callerAuthUserId);
    if (!caller) {
      throw new NotFoundException(
        'Usuario autenticado no encontrado en la base de datos',
      );
    }
    const data = await this.withCanonicalPlaces(rawData);

    // Un odontólogo sin userId registra a un paciente nuevo, que llegó a la
    // clínica sin reserva previa (CLI-171). Antes caía en caller.id, o sea,
    // intentaba hacerle una ficha al propio doctor.
    if (caller.role === UserRole.ODONTOLOGIST && !requestedUserId) {
      return this.registerNewPatient(caller.id, data);
    }

    let targetUserId: string;
    if (caller.role === UserRole.ODONTOLOGIST) {
      targetUserId = requestedUserId!;
    } else {
      if (requestedUserId && requestedUserId !== caller.id) {
        throw new ForbiddenException(
          'No puedes crear la ficha de otro usuario',
        );
      }
      targetUserId = caller.id;
    }

    // Teléfono o correo (CLI-181): vale lo que llega ahora o lo que la
    // persona ya tenga guardado (una cuenta de Google ya trae su correo).
    this.assertHasContact(data, await this.userRepo.findById(targetUserId));
    if (data.email !== undefined) {
      await this.assertEmailFree(data.email, targetUserId);
    }

    // El teléfono vive en users.phone (CLI-51) y el correo en users.email —
    // se sincronizan ANTES de crear la ficha para que la respuesta ya refleje
    // el valor nuevo (se leen via join a users, igual que en updatePatient).
    if (data.phone !== undefined || data.email !== undefined) {
      await this.userRepo.updateContactInfo(targetUserId, {
        ...(data.phone !== undefined && { phone: data.phone }),
        ...(data.email !== undefined && { email: data.email }),
      });
    }

    // CLI-58: doctor asignado = quien hace el alta, solo cuando quien la hace
    // es un odontólogo — un paciente autorregistrando su propia ficha (rama
    // de arriba) no tiene doctor asignado todavía.
    const assignedDoctorId =
      caller.role === UserRole.ODONTOLOGIST ? caller.id : undefined;

    try {
      return await this.patientRepo.create(targetUserId, {
        ...data,
        assignedDoctorId,
      });
    } catch (error: unknown) {
      throw this.toCreateConflict(error) ?? error;
    }
  }

  /**
   * Alta de un paciente nuevo, sin cuenta (CLI-171). Antes de crear, se busca
   * si ya está en el sistema por documento o por teléfono, y el mensaje dice
   * quién es para que el doctor use esa ficha en vez de duplicarla.
   */
  private async registerNewPatient(
    doctorId: string,
    data: CreatePatientData,
  ): Promise<Patient> {
    this.assertHasContact(data, null);
    if (data.documentType && data.dni) {
      const existing = await this.patientRepo.findByDocument(
        data.documentType,
        data.dni,
      );
      if (existing) {
        throw new ConflictException(
          `Ya existe ${patientFullName(existing)} con ese documento. Búscalo en la lista de pacientes.`,
        );
      }
    }
    const e164 = data.phone ? toE164(data.phone) : null;
    if (e164) {
      const [owner] = await this.userRepo.findActiveByPhone(e164);
      if (owner) {
        throw new ConflictException(
          `Ya existe ${owner.displayName ?? 'una persona'} con ese teléfono. Búscala en la lista de pacientes.`,
        );
      }
    }
    if (data.email !== undefined) {
      await this.assertEmailFree(data.email);
    }
    try {
      return await this.patientRepo.createWithPlaceholderUser(
        {
          displayName: patientFullName(data),
          phone: data.phone ?? null,
          email: data.email ?? null,
        },
        { ...data, assignedDoctorId: doctorId },
      );
    } catch (error: unknown) {
      throw this.toCreateConflict(error) ?? error;
    }
  }

  /** Hace falta al menos un medio de contacto: teléfono o correo (CLI-181). */
  private assertHasContact(
    data: { phone?: string; email?: string },
    current: { phone: string | null; email: string | null } | null,
  ): void {
    if (data.phone || data.email || current?.phone || current?.email) {
      return;
    }
    throw new BadRequestException(
      'Indica un teléfono o un correo electrónico de contacto.',
    );
  }

  /** El correo es único: si ya es de otra persona se dice quién es, como con el teléfono. */
  private async assertEmailFree(
    email: string,
    exceptUserId?: string,
  ): Promise<void> {
    const owner = await this.userRepo.findByEmail(email);
    if (owner && owner.id !== exceptUserId) {
      throw new ConflictException(
        `Ya existe ${owner.displayName ?? 'una persona'} con ese correo. Búscala en la lista de pacientes.`,
      );
    }
  }

  /** Un choque de unicidad al crear la ficha: documento repetido o ficha ya existente para ese usuario. */
  private toCreateConflict(error: unknown): ConflictException | null {
    const msg = error instanceof Error ? error.message : '';
    if (!msg.includes('Unique constraint') && !msg.includes('unique')) {
      return null;
    }
    return new ConflictException(
      msg.includes('document_type') || msg.includes('dni')
        ? 'Ya existe un paciente con ese documento'
        : 'El paciente ya tiene una ficha registrada',
    );
  }

  async updatePatient(
    patientId: string,
    rawData: UpdatePatientData & { email?: string },
  ): Promise<Patient> {
    const data = await this.withCanonicalPlaces(rawData);
    const { email, ...patientFields } = data;
    const phone = patientFields.phone;
    if (email !== undefined) {
      const current = await this.patientRepo.findPatientById(patientId);
      if (!current) {
        throw new NotFoundException(
          `Paciente con id ${patientId} no encontrado`,
        );
      }
      await this.assertEmailFree(email, current.userId);
    }
    // Antes de guardar nada: si el teléfono está en otra cuenta de Supabase
    // Auth, el cambio se rechaza entero (CLI-143) en vez de quedar a medias.
    const phoneLoginError = phone
      ? await this.enablePhoneLogin(patientId, phone)
      : undefined;
    const patient = await this.patientRepo.updatePatient(
      patientId,
      patientFields,
    );
    if (!patient) {
      throw new NotFoundException(`Paciente con id ${patientId} no encontrado`);
    }
    if (
      email === undefined &&
      phone === undefined &&
      phoneLoginError === undefined
    ) {
      return patient;
    }
    await this.userRepo.updateContactInfo(patient.userId, {
      ...(email !== undefined && { email }),
      ...(phone !== undefined && { phone }),
      ...(phoneLoginError !== undefined && { phoneLoginError }),
    });
    // El teléfono y su marca viven en `users`: se relee para que la
    // respuesta ya los refleje.
    return (await this.patientRepo.findPatientById(patientId)) ?? patient;
  }

  /**
   * Habilita el teléfono como login (phone + contraseña) en Supabase Auth.
   * Solo aplica si la cuenta ya existe (authUserId no nulo): en una ficha
   * placeholder alcanza con guardarlo en `users`, y se confirma cuando el
   * paciente reclame la invitación (ver AuthService.tryLinkInvitedUser).
   *
   * Devuelve la marca a guardar en users.phone_login_error: null si quedó
   * habilitado, 'unknown' si Supabase falló por otro motivo (el resto de la
   * ficha se guarda igual y el doctor ve el aviso), o undefined si todavía no
   * hay cuenta. Un teléfono que ya usa otra cuenta es un 409.
   */
  private async enablePhoneLogin(
    patientId: string,
    phone: string,
  ): Promise<PhoneLoginError | null | undefined> {
    const current = await this.patientRepo.findPatientById(patientId);
    if (!current) {
      throw new NotFoundException(`Paciente con id ${patientId} no encontrado`);
    }
    const user = await this.userRepo.findById(current.userId);
    if (!user?.authUserId) {
      return undefined;
    }
    const result = await this.supabaseAdminService.setConfirmedPhone(
      user.authUserId,
      toLoginE164(phone),
    );
    if (result.ok) {
      return null;
    }
    if (result.reason === PhoneLoginError.PHONE_IN_USE) {
      throw new ConflictException(
        'Ese teléfono ya está registrado en otra cuenta, así que no se puede usar para iniciar sesión. Usa otro número.',
      );
    }
    return result.reason;
  }

  async upsertMedicalHistory(
    patientId: string,
    data: UpsertMedicalHistoryInput,
  ): Promise<MedicalHistory> {
    await this.requirePatient(patientId);

    const entries = data.conditions ?? [];
    const codes = [...new Set(entries.map((c) => c.code))];
    const catalog = await this.medicalConditionRepo.findByCodes(codes);
    const conditionByCode = new Map(catalog.map((c) => [c.code, c]));

    const conditions: MedicalConditionEntryData[] = entries.map((entry) => {
      const condition = conditionByCode.get(entry.code);
      if (!condition) {
        throw new BadRequestException(
          `Condición médica desconocida: ${entry.code}`,
        );
      }
      return {
        medicalConditionId: condition.id,
        notes: entry.notes,
      };
    });

    return this.patientRepo.upsertMedicalHistory(patientId, {
      conditions,
      otherDiseases: data.otherDiseases,
      gestationLmpDate: data.gestationLmpDate,
      anesthesiaReactions: data.anesthesiaReactions,
      medications: data.medications,
    });
  }

  async findMedicalHistory(patientId: string): Promise<MedicalHistory | null> {
    await this.requirePatient(patientId);
    return this.patientRepo.findMedicalHistory(patientId);
  }

  async upsertHygieneHabits(
    patientId: string,
    data: HygieneHabitsData,
  ): Promise<HygieneHabits> {
    await this.requirePatient(patientId);
    return this.patientRepo.upsertHygieneHabits(patientId, data);
  }

  async findHygieneHabits(patientId: string): Promise<HygieneHabits | null> {
    await this.requirePatient(patientId);
    return this.patientRepo.findHygieneHabits(patientId);
  }

  async createClinicalExam(
    patientId: string,
    data: ClinicalExamData,
  ): Promise<ClinicalExam> {
    await this.requirePatient(patientId);
    return this.patientRepo.createClinicalExam(patientId, data);
  }

  async findLatestClinicalExam(
    patientId: string,
  ): Promise<ClinicalExam | null> {
    await this.requirePatient(patientId);
    return this.patientRepo.findLatestClinicalExam(patientId);
  }

  async createOdontogramEntries(
    patientId: string,
    entries: OdontogramEntryData[],
  ): Promise<OdontogramEntry[]> {
    await this.requirePatient(patientId);
    return this.patientRepo.createOdontogramEntries(patientId, entries);
  }

  async findOdontogramEntries(patientId: string): Promise<OdontogramEntry[]> {
    await this.requirePatient(patientId);
    return this.patientRepo.findOdontogramEntries(patientId);
  }

  /**
   * Valida un tratamiento a registrar y arma sus filas (CLI-226: el registro
   * lo hace TreatmentPlanService, que en la misma transacción cumple o suma
   * la línea del presupuesto). 404 si falta el paciente, su diagnóstico, el
   * usuario o el tratamiento; 400 si las piezas no van con el tipo.
   */
  async prepareToothProcedure(
    patientId: string,
    authUserId: string,
    data: CreateToothProcedureInput,
  ): Promise<PreparedToothProcedure> {
    await this.requirePatient(patientId);
    await this.requireDiagnosis(patientId);
    const user = await this.userRepo.findByAuthUserId(authUserId);
    if (!user) {
      throw new NotFoundException(
        'Usuario autenticado no encontrado en la base de datos',
      );
    }
    const treatment = await this.treatmentRepo.findById(data.treatmentId);
    if (!treatment) {
      throw new NotFoundException(
        `Tratamiento con id ${data.treatmentId} no encontrado`,
      );
    }

    this.assertValidTeethSelection(treatment.applicationType, data.teeth);

    if (treatment.applicationType === 'multiple_teeth') {
      const sortedTeeth = [...data.teeth].sort((a, b) => a.number - b.number);
      return {
        treatment,
        procedures: {
          kind: 'group',
          group: {
            treatmentId: treatment.id,
            teeth: sortedTeeth.map((tooth) => ({
              toothNumber: tooth.number,
              surfaceCodes: tooth.surfaces,
            })),
            priceCharged: data.priceCharged,
            procedureDate: data.procedureDate,
            notes: data.notes,
            performedBy: user.id,
          },
        },
      };
    }
    return {
      treatment,
      procedures: {
        kind: 'rows',
        rows: this.buildToothProcedureRows(
          treatment.applicationType,
          data,
          user.id,
        ),
      },
    };
  }

  /**
   * Después de registrar un tratamiento de arcada/boca completa: deja
   * constancia en el odontograma de cada pieza que abarca, conservando la
   * condición que tenía.
   */
  async recordTreatmentInOdontogram(
    patientId: string,
    treatment: Treatment,
    notes?: string,
  ): Promise<void> {
    if (!typeGeneratesOdontogramEntries(treatment.applicationType)) {
      return;
    }
    const existingEntries =
      await this.patientRepo.findOdontogramEntries(patientId);
    const conditionByTooth = new Map<number, string>();
    for (const entry of existingEntries) {
      if (!conditionByTooth.has(entry.toothNumber)) {
        conditionByTooth.set(entry.toothNumber, entry.toothCondition);
      }
    }
    // CLI-52: diagnosisDescription ya no se llena acá — duplicaba
    // treatments.name, accesible vía treatmentId sin necesidad de copiarlo.
    const entries: OdontogramEntryData[] = teethForApplicationType(
      treatment.applicationType,
    ).map((toothNumber) => ({
      toothNumber,
      toothCondition: conditionByTooth.get(toothNumber) ?? 'sano',
      treatmentId: treatment.id,
      notes,
    }));
    await this.patientRepo.appendOdontogramEntries(patientId, entries);
  }

  /** Dientes y superficies coherentes con el tipo de aplicación, o 400. */
  private assertValidTeethSelection(
    applicationType: TreatmentApplicationType,
    teeth: CreateToothProcedureInput['teeth'],
  ): void {
    try {
      assertTeethMatchApplicationType(
        applicationType,
        teeth.map((t) => t.number),
      );
      for (const tooth of teeth) {
        if (tooth.surfaces?.length) {
          assertValidSurfacesForTooth(tooth.number, tooth.surfaces);
        }
      }
    } catch (error: unknown) {
      if (
        error instanceof InvalidApplicationTypeError ||
        error instanceof InvalidToothSurfaceError
      ) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  /**
   * Filas sueltas, cada una con su propio precio — `single_tooth` es un
   * único diente, el resto de los tipos no llevan diente. `multiple_teeth`
   * NO pasa por acá: usa createToothProcedureGroup (CLI-53), con el precio
   * a nivel de grupo en vez de repartido/mentido por fila.
   */
  private buildToothProcedureRows(
    applicationType: TreatmentApplicationType,
    data: CreateToothProcedureInput,
    performedBy: string,
  ): CreateToothProcedureData[] {
    const shared = {
      treatmentId: data.treatmentId,
      procedureDate: data.procedureDate,
      notes: data.notes,
      performedBy,
    };

    if (applicationType === 'single_tooth') {
      const tooth = data.teeth[0];
      return [
        {
          ...shared,
          toothNumber: tooth.number,
          priceCharged: data.priceCharged,
          quantity: data.quantity ?? 1,
          surfaceCodes: tooth.surfaces,
        },
      ];
    }

    return [
      {
        ...shared,
        quantity: data.quantity ?? 1,
        toothNumber: null,
        priceCharged: data.priceCharged,
      },
    ];
  }

  /** 404 si la ficha no existe (CLI-260: citas del paciente vistas por el doctor). */
  async assertPatientExists(patientId: string): Promise<void> {
    await this.requirePatient(patientId);
  }

  async findToothProcedures(patientId: string): Promise<ToothProcedure[]> {
    await this.requirePatient(patientId);
    return this.patientRepo.findToothProcedures(patientId);
  }

  /**
   * Valida cada finding contra el catálogo (existe, alcance coherente con
   * las piezas enviadas, modificador presente/ausente según corresponda) y
   * crea la próxima versión del examen — append-only, ver
   * PatientRepository.createDentalExam.
   */
  async createDentalExam(
    patientId: string,
    authUserId: string,
    data: CreateDentalExamInput,
  ): Promise<DentalExam> {
    await this.requirePatient(patientId);
    const user = await this.userRepo.findByAuthUserId(authUserId);
    if (!user) {
      throw new NotFoundException(
        'Usuario autenticado no encontrado en la base de datos',
      );
    }

    const codes = [...new Set(data.findings.map((f) => f.diagnosisCode))];
    const diagnoses = await this.diagnosisRepo.findByCodes(codes);
    const diagnosisByCode = new Map(diagnoses.map((d) => [d.code, d]));

    const findings = data.findings.flatMap((finding) =>
      this.buildDentalExamFindingRows(finding, diagnosisByCode),
    );

    return this.patientRepo.createDentalExam(patientId, user.id, {
      findings,
      kind: data.kind,
      changeReason: data.changeReason,
      notes: data.notes,
    });
  }

  private buildDentalExamFindingRows(
    finding: CreateDentalExamFindingInput,
    diagnosisByCode: Map<string, Diagnosis>,
  ): DentalExamFindingData[] {
    const diagnosis = diagnosisByCode.get(finding.diagnosisCode);
    if (!diagnosis) {
      throw new BadRequestException(
        `Diagnóstico desconocido: ${finding.diagnosisCode}`,
      );
    }

    const teeth = finding.toothNumbers ?? [];
    if (diagnosis.scope === 'general' && teeth.length > 0) {
      throw new BadRequestException(
        `"${diagnosis.name}" es un hallazgo general, no admite piezas.`,
      );
    }
    if (diagnosis.scope === 'single_tooth' && teeth.length !== 1) {
      throw new BadRequestException(
        `"${diagnosis.name}" requiere exactamente una pieza.`,
      );
    }
    if (diagnosis.scope === 'multiple_teeth' && teeth.length < 1) {
      throw new BadRequestException(
        `"${diagnosis.name}" requiere al menos una pieza.`,
      );
    }

    if (diagnosis.modifier === 'none' && finding.modifierValue) {
      throw new BadRequestException(
        `"${diagnosis.name}" no admite modificador.`,
      );
    }
    if (
      diagnosis.modifier === 'black_class' &&
      !(BLACK_CLASSES as readonly string[]).includes(
        finding.modifierValue ?? '',
      )
    ) {
      throw new BadRequestException(
        `"${diagnosis.name}" requiere una clase de Black (I–V).`,
      );
    }
    if (
      diagnosis.modifier === 'mobility_grade' &&
      !(MOBILITY_GRADES as readonly string[]).includes(
        finding.modifierValue ?? '',
      )
    ) {
      throw new BadRequestException(
        `"${diagnosis.name}" requiere un grado de movilidad (I–IV).`,
      );
    }

    const shared = {
      diagnosisId: diagnosis.id,
      modifierValue: finding.modifierValue,
      description: finding.description,
      xrayRequested: finding.xrayRequested,
      notes: finding.notes,
    };

    if (teeth.length === 0) {
      return [{ ...shared }];
    }

    const applicationGroupId = teeth.length > 1 ? randomUUID() : undefined;
    return teeth.map((toothNumber) => ({
      ...shared,
      toothNumber,
      toothType: toothTypeFor(toothNumber) ?? undefined,
      applicationGroupId,
    }));
  }

  async findDentalExamVersions(
    patientId: string,
  ): Promise<DentalExamVersionSummary[]> {
    await this.requirePatient(patientId);
    return this.patientRepo.findDentalExamVersions(patientId);
  }

  async findCurrentDentalExam(patientId: string): Promise<DentalExam | null> {
    await this.requirePatient(patientId);
    return this.patientRepo.findCurrentDentalExam(patientId);
  }

  async findDentalExam(patientId: string, examId: string): Promise<DentalExam> {
    await this.requirePatient(patientId);
    const exam = await this.patientRepo.findDentalExam(patientId, examId);
    if (!exam) {
      throw new NotFoundException(
        `Examen dental con id ${examId} no encontrado`,
      );
    }
    return exam;
  }

  async findMyPatient(authUserId: string): Promise<Patient> {
    const user = await this.userRepo.findByAuthUserId(authUserId);
    if (!user) {
      throw new NotFoundException(
        'Usuario autenticado no encontrado en la base de datos',
      );
    }
    if (!user.isActive) {
      throw new ForbiddenException(ACCOUNT_DISABLED_MESSAGE);
    }
    const patient = await this.patientRepo.findByUserId(user.id);
    if (!patient) {
      throw new NotFoundException('No tienes un perfil de paciente registrado');
    }
    return patient;
  }

  /**
   * El paciente corrige su teléfono o su correo desde "Mis datos". El dato con
   * el que inicia sesión no se cambia aquí: el correo de su cuenta (Google o
   * correo y contraseña) se vuelve a escribir en cada login, y si entra con
   * teléfono, cambiarlo por error lo dejaría afuera. Ese lo cambia la clínica.
   */
  async updateMyContact(
    authUser: AuthenticatedUser,
    change: { phone?: string; email?: string },
  ): Promise<Patient> {
    const patient = await this.findMyPatient(authUser.uid);
    const loginEmail = authUser.email?.trim().toLowerCase() ?? null;
    if (
      loginEmail !== null &&
      change.email !== undefined &&
      change.email.toLowerCase() !== loginEmail
    ) {
      throw new BadRequestException(
        'Entras a tu cuenta con este correo, así que no se puede cambiar aquí. Escríbele a la clínica para cambiarlo.',
      );
    }
    if (
      loginEmail === null &&
      change.phone !== undefined &&
      toE164(change.phone) !== toE164(patient.phone ?? '')
    ) {
      throw new BadRequestException(
        'Entras a tu cuenta con este teléfono, así que no se puede cambiar aquí. Escríbele a la clínica para cambiarlo.',
      );
    }
    const update: { phone?: string; email?: string } = {};
    if (
      change.phone !== undefined &&
      toE164(change.phone) !== toE164(patient.phone ?? '')
    ) {
      update.phone = change.phone;
    }
    // El correo de login ya quedó validado arriba: igual al de la cuenta, no se toca.
    if (
      loginEmail === null &&
      change.email !== undefined &&
      change.email !== patient.email
    ) {
      // Sin el nombre de quien ya lo usa: esto lo ve un paciente, no el doctor.
      const owner = await this.userRepo.findByEmail(change.email);
      if (owner && owner.id !== patient.userId) {
        throw new ConflictException(
          'Ese correo ya está en uso en otra cuenta.',
        );
      }
      update.email = change.email;
    }
    if (update.phone === undefined && update.email === undefined) {
      return patient;
    }
    return this.updatePatient(patient.id, update);
  }

  async findMyToothProcedures(authUserId: string): Promise<ToothProcedure[]> {
    const patient = await this.findMyPatient(authUserId);
    return this.patientRepo.findToothProcedures(patient.id);
  }

  /**
   * CLI-213: la historia clínica inicial del propio paciente, de solo
   * lectura. La ficha sale siempre de la sesión, nunca de un parámetro.
   */
  async findMyClinicalRecord(
    authUserId: string,
  ): Promise<PatientClinicalRecord> {
    const patient = await this.findMyPatient(authUserId);
    const [medicalHistory, hygieneHabits, clinicalExam, versions] =
      await Promise.all([
        this.patientRepo.findMedicalHistory(patient.id),
        this.patientRepo.findHygieneHabits(patient.id),
        this.patientRepo.findFirstClinicalExam(patient.id),
        this.patientRepo.findDentalExamVersions(patient.id),
      ]);
    // El primer diagnóstico desde cero; si (datos viejos) no hay ninguno
    // marcado así, la primera versión que exista.
    const byVersion = versions.toSorted((a, b) => a.version - b.version);
    const first =
      byVersion.find((v) => v.kind === 'diagnosis') ?? byVersion.at(0);
    const initialDiagnosis = first
      ? await this.patientRepo.findDentalExam(patient.id, first.id)
      : null;
    return {
      patient,
      medicalHistory,
      hygieneHabits,
      clinicalExam,
      initialDiagnosis,
    };
  }

  async findMyPatientStatus(
    authUserId: string,
  ): Promise<{ exists: boolean; patient: Patient | null }> {
    const user = await this.userRepo.findByAuthUserId(authUserId);
    if (!user) {
      return { exists: false, patient: null };
    }
    if (!user.isActive) {
      throw new ForbiddenException(ACCOUNT_DISABLED_MESSAGE);
    }
    const patient = await this.patientRepo.findByUserId(user.id);
    return { exists: patient !== null, patient };
  }

  /**
   * Un tratamiento solo se registra después de terminar el diagnóstico
   * (CLI-189): sin un examen dental vigente se rechaza.
   */
  private async requireDiagnosis(patientId: string): Promise<void> {
    const exam = await this.patientRepo.findCurrentDentalExam(patientId);
    if (!exam) {
      throw new ConflictException(NO_DIAGNOSIS_MESSAGE);
    }
  }

  private async requirePatient(patientId: string): Promise<void> {
    const patient = await this.patientRepo.findPatientById(patientId);
    if (!patient) {
      throw new NotFoundException(`Paciente con id ${patientId} no encontrado`);
    }
  }
}
