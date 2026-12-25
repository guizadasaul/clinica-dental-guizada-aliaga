import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AccountPhoneService } from '../../auth/application/account-phone.service';
import { UserRepository } from '../../auth/domain/UserRepository';
import type { UserRepository as IUserRepository } from '../../auth/domain/UserRepository';
import { toE164 } from '../../shared/phone.util';
import {
  AdminDoctorDetail,
  AdminDoctorSummary,
  CreateAdminDoctorData,
  UpdateAdminDoctorData,
} from '../domain/AdminDoctor';
import { AdminDoctorRepository } from '../domain/AdminDoctorRepository';
import type { IAdminDoctorRepository } from '../domain/AdminDoctorRepository';
import {
  CreateInviteResult,
  PatientInvitesService,
} from '../../patient-invites/application/patient-invites.service';

export interface CreateDoctorResult {
  doctor: AdminDoctorDetail;
}

const DEACTIVATED_DOCTOR_MESSAGE = 'El doctor está dado de baja';

@Injectable()
export class AdminDoctorsService {
  constructor(
    @Inject(AdminDoctorRepository)
    private readonly adminDoctorRepo: IAdminDoctorRepository,
    private readonly patientInvitesService: PatientInvitesService,
    private readonly accountPhone: AccountPhoneService,
    @Inject(UserRepository) private readonly userRepo: IUserRepository,
  ) {}

  findAll(): Promise<AdminDoctorSummary[]> {
    return this.adminDoctorRepo.findAll();
  }

  async findById(id: string): Promise<AdminDoctorDetail> {
    const doctor = await this.adminDoctorRepo.findById(id);
    if (!doctor) {
      throw new NotFoundException('Doctor no encontrado');
    }
    return doctor;
  }

  /** Cuántos pacientes tiene asignados cada doctor, por su id. */
  countAssignedPatients(): Promise<Record<string, number>> {
    return this.adminDoctorRepo.countAssignedPatients();
  }

  /**
   * Solo crea el doctor (users + doctor_profiles + doctor_schedule_blocks) y
   * lo deja pendiente y no reservable: la invitación se manda aparte
   * (inviteDoctor), por el canal que elija el admin — igual que con los
   * pacientes (CLI-77).
   */
  async createDoctor(data: CreateAdminDoctorData): Promise<CreateDoctorResult> {
    if (data.phone) {
      await this.accountPhone.assertFree(data.phone, 'team');
    }
    const doctor = await this.accountPhone.saving('team', () =>
      this.adminDoctorRepo.create(data),
    );
    return { doctor };
  }

  /**
   * Manda (o reenvía) la invitación a un doctor que todavía no canjeó la
   * anterior. Reenviar invalida el link previo (lo hace PatientInvitesService).
   */
  async inviteDoctor(id: string, channel: string): Promise<CreateInviteResult> {
    const doctor = await this.findById(id);
    if (doctor.registrationStatus === 'active') {
      throw new ConflictException('El doctor ya se registró');
    }
    if (!doctor.isActive) {
      throw new ConflictException(DEACTIVATED_DOCTOR_MESSAGE);
    }
    return this.patientInvitesService.createInviteForUser(
      id,
      channel,
      {
        fullName: doctor.displayName ?? '',
        phone: doctor.phone,
        email: doctor.email,
      },
      'doctor',
    );
  }

  /**
   * Un doctor dado de baja ya no se edita (CLI-198): su ficha queda como
   * historial. Sin este chequeo, un PATCH podía volver a marcarlo reservable.
   * `editedBy`: 'self' si lo edita el propio doctor.
   */
  async updateDoctor(
    id: string,
    data: UpdateAdminDoctorData,
    editedBy: 'self' | 'team' = 'team',
  ): Promise<AdminDoctorDetail> {
    const current = await this.findById(id);
    if (!current.isActive) {
      throw new ConflictException(DEACTIVATED_DOCTOR_MESSAGE);
    }
    const { phone } = data;
    const phoneChanges =
      phone !== undefined &&
      toE164(phone ?? '') !== toE164(current.phone ?? '');
    const authUserId = phoneChanges
      ? await this.preparePhone(id, phone, editedBy)
      : null;
    const doctor = await this.accountPhone.saving('team', () =>
      this.adminDoctorRepo.update(id, data),
    );
    if (!doctor) {
      throw new NotFoundException('Doctor no encontrado');
    }
    if (phoneChanges && phone === null) {
      await this.accountPhone.releaseLogin(authUserId, current.phone);
    }
    return doctor;
  }

  /**
   * Antes de cambiarle el teléfono a un doctor: que esté libre y que con él
   * siga entrando a su cuenta. Si es su única forma de entrar, lo cambia el
   * administrador: escribir mal un dígito lo dejaría afuera.
   * Devuelve su cuenta de Supabase, si ya tiene.
   */
  private async preparePhone(
    id: string,
    phone: string | null,
    editedBy: 'self' | 'team',
  ): Promise<string | null> {
    const authUserId = (await this.userRepo.findById(id))?.authUserId ?? null;
    if (phone === null) {
      await this.accountPhone.assertCanRemove(id);
      return authUserId;
    }
    const onlyLogin = await this.accountPhone.isOnlyLogin(authUserId);
    if (onlyLogin && editedBy === 'self') {
      throw new BadRequestException(
        'Entras a tu cuenta con este teléfono, así que no se puede cambiar aquí. Pídeselo al administrador.',
      );
    }
    // El doctor ve todas las fichas: también a él se le dice de quién es.
    const loginError = await this.accountPhone.prepareChange(id, phone, 'team');
    if (onlyLogin && loginError) {
      throw new ServiceUnavailableException(
        'No pudimos cambiar el teléfono con el que entra a su cuenta. Prueba de nuevo en un momento.',
      );
    }
    return authUserId;
  }

  /** CLI-201: solo un doctor dado de baja se puede volver a habilitar. */
  async reactivateDoctor(id: string): Promise<AdminDoctorDetail> {
    const current = await this.findById(id);
    if (current.isActive) {
      throw new ConflictException('El doctor ya está habilitado');
    }
    const doctor = await this.adminDoctorRepo.reactivate(id);
    if (!doctor) {
      throw new NotFoundException('Doctor no encontrado');
    }
    return doctor;
  }

  async deactivateDoctor(id: string): Promise<AdminDoctorDetail> {
    const doctor = await this.adminDoctorRepo.deactivate(id);
    if (!doctor) {
      throw new NotFoundException('Doctor no encontrado');
    }
    return doctor;
  }
}
