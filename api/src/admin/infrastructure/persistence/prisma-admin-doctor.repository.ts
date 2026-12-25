import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import { UserMapper } from '../../../auth/infrastructure/persistence/user.mapper.js';
import {
  findPhoneOwner,
  isPhoneIndexViolation,
  settleSharedPhone,
  writeUserPhone,
} from '../../../auth/infrastructure/persistence/phone-writes.js';
import { PhoneTakenError } from '../../../auth/domain/exceptions/PhoneTakenError.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import type {
  AdminDoctorDetail,
  AdminDoctorSummary,
  CreateAdminDoctorData,
  UpdateAdminDoctorData,
} from '../../domain/AdminDoctor.js';
import type { IAdminDoctorRepository } from '../../domain/AdminDoctorRepository.js';
import { AdminDoctorMapper } from './admin-doctor.mapper.js';
import { nextDoctorColor } from '../../../shared/doctor-color-palette.js';

const SCHEDULE_ORDER_BY = [
  { weekday: 'asc' as const },
  { start_time: 'asc' as const },
];

@Injectable()
export class PrismaAdminDoctorRepository implements IAdminDoctorRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(): Promise<AdminDoctorSummary[]> {
    const records = await this.prisma.doctor_profiles.findMany({
      orderBy: { display_order: 'asc' },
      include: { users: true },
    });
    return records.map((record) => AdminDoctorMapper.toSummary(record));
  }

  async findById(id: string): Promise<AdminDoctorDetail | null> {
    const record = await this.prisma.doctor_profiles.findUnique({
      where: { user_id: id },
      include: { users: true },
    });
    if (!record) {
      return null;
    }
    const scheduleBlocks = await this.prisma.doctor_schedule_blocks.findMany({
      where: { doctor_id: id },
      orderBy: SCHEDULE_ORDER_BY,
    });
    return AdminDoctorMapper.toDetail(record, scheduleBlocks);
  }

  async countAssignedPatients(): Promise<Record<string, number>> {
    const groups = await this.prisma.patients.groupBy({
      by: ['assigned_doctor_id'],
      where: {
        assigned_doctor_id: { not: null },
        // La ficha eliminada (baja lógica) deja a su persona inactiva.
        deleted_at: null,
        users: { is_active: true },
      },
      _count: { _all: true },
    });
    return Object.fromEntries(
      groups.flatMap((group) =>
        group.assigned_doctor_id
          ? [[group.assigned_doctor_id, group._count._all]]
          : [],
      ),
    );
  }

  async create(data: CreateAdminDoctorData): Promise<AdminDoctorDetail> {
    try {
      return await this.prisma.transaction(async (tx) => {
        const user = await tx.users.create({
          data: UserMapper.toPlaceholderCreateInput({
            displayName: data.displayName,
            phone: data.phone,
            email: data.email,
            role: UserRole.ODONTOLOGIST,
          }),
        });
        const takenColors = await tx.doctor_profiles.findMany({
          select: { color: true },
        });
        const profile = await tx.doctor_profiles.create({
          data: {
            user_id: user.id,
            color: nextDoctorColor(takenColors.map((p) => p.color)),
            first_name: data.firstName,
            last_name_paternal: data.lastNamePaternal,
            last_name_maternal: data.lastNameMaternal,
            specialty: data.specialty,
            bio: data.bio,
            photo_url: data.photoUrl,
            display_order: data.displayOrder ?? 0,
            // Nace no reservable: recién pasa a true cuando el doctor canjea su
            // invitación (CLI-77), así no aparece en la reserva pública sin
            // poder ver todavía su agenda.
            is_bookable: false,
          },
        });
        if (data.scheduleBlocks.length > 0) {
          await tx.doctor_schedule_blocks.createMany({
            data: data.scheduleBlocks.map((block) => ({
              doctor_id: user.id,
              weekday: block.weekday,
              start_time: block.start,
              end_time: block.end,
            })),
          });
        }
        const scheduleBlocks = await tx.doctor_schedule_blocks.findMany({
          where: { doctor_id: user.id },
          orderBy: SCHEDULE_ORDER_BY,
        });
        return AdminDoctorMapper.toDetail(
          { ...profile, users: user },
          scheduleBlocks,
        );
      });
    } catch (error: unknown) {
      throw PrismaAdminDoctorRepository.translateConflict(error);
    }
  }

  /** Solo los campos presentes del PATCH, en columnas de doctor_profiles. */
  private static toProfileUpdate(
    data: UpdateAdminDoctorData,
  ): Prisma.doctor_profilesUpdateInput {
    return {
      ...(data.firstName !== undefined && { first_name: data.firstName }),
      ...(data.lastNamePaternal !== undefined && {
        last_name_paternal: data.lastNamePaternal,
      }),
      ...(data.lastNameMaternal !== undefined && {
        last_name_maternal: data.lastNameMaternal,
      }),
      ...(data.specialty !== undefined && { specialty: data.specialty }),
      ...(data.bio !== undefined && { bio: data.bio }),
      ...(data.photoUrl !== undefined && { photo_url: data.photoUrl }),
      ...(data.displayOrder !== undefined && {
        display_order: data.displayOrder,
      }),
      ...(data.isBookable !== undefined && { is_bookable: data.isBookable }),
      ...(data.color !== undefined && { color: data.color }),
      updated_at: new Date(),
    };
  }

  async update(
    id: string,
    data: UpdateAdminDoctorData,
  ): Promise<AdminDoctorDetail | null> {
    try {
      return await this.prisma.transaction(async (tx) => {
        const existingProfile = await tx.doctor_profiles.findUnique({
          where: { user_id: id },
        });
        if (!existingProfile) {
          return null;
        }

        await tx.users.update({
          where: { id },
          data: {
            ...(data.displayName !== undefined && {
              display_name: data.displayName,
            }),
            ...(data.email !== undefined && { email: data.email }),
            updated_at: new Date(),
          },
        });
        if (data.phone !== undefined) {
          await writeUserPhone(tx, id, data.phone);
        }

        const updatedProfile = await tx.doctor_profiles.update({
          where: { user_id: id },
          data: PrismaAdminDoctorRepository.toProfileUpdate(data),
        });

        // Reemplazo total del set (mismo patrón que upsertMedicalHistory en
        // patients/): solo si scheduleBlocks vino en el body, nunca lo borra
        // por default de un PATCH parcial que no toca horarios.
        if (data.scheduleBlocks !== undefined) {
          await tx.doctor_schedule_blocks.deleteMany({
            where: { doctor_id: id },
          });
          if (data.scheduleBlocks.length > 0) {
            await tx.doctor_schedule_blocks.createMany({
              data: data.scheduleBlocks.map((block) => ({
                doctor_id: id,
                weekday: block.weekday,
                start_time: block.start,
                end_time: block.end,
              })),
            });
          }
        }

        const [updatedUser, scheduleBlocks] = await Promise.all([
          tx.users.findUniqueOrThrow({ where: { id } }),
          tx.doctor_schedule_blocks.findMany({
            where: { doctor_id: id },
            orderBy: SCHEDULE_ORDER_BY,
          }),
        ]);

        return AdminDoctorMapper.toDetail(
          { ...updatedProfile, users: updatedUser },
          scheduleBlocks,
        );
      });
    } catch (error: unknown) {
      throw PrismaAdminDoctorRepository.translateConflict(error);
    }
  }

  async deactivate(id: string): Promise<AdminDoctorDetail | null> {
    return this.prisma.transaction(async (tx) => {
      const existingProfile = await tx.doctor_profiles.findUnique({
        where: { user_id: id },
      });
      if (!existingProfile) {
        return null;
      }

      const [updatedUser, updatedProfile] = await Promise.all([
        tx.users.update({
          where: { id },
          data: {
            is_active: false,
            phone_shared: false,
            // Pierde el permiso de administrador en el asistente: si lo
            // vuelven a habilitar, no lo recupera solo.
            chat_admin_access: false,
            updated_at: new Date(),
          },
        }),
        tx.doctor_profiles.update({
          where: { user_id: id },
          data: { is_bookable: false, updated_at: new Date() },
        }),
        // Un doctor dado de baja deja de ser él por WhatsApp (CLI-100).
        tx.chat_channel_identities.updateMany({
          where: { user_id: id, revoked_at: null },
          data: { revoked_at: new Date() },
        }),
      ]);
      // Si compartía el número con otra persona, ahora es solo de la otra.
      await settleSharedPhone(tx, updatedUser.phone);

      const scheduleBlocks = await tx.doctor_schedule_blocks.findMany({
        where: { doctor_id: id },
        orderBy: SCHEDULE_ORDER_BY,
      });

      return AdminDoctorMapper.toDetail(
        { ...updatedProfile, users: updatedUser },
        scheduleBlocks,
      );
    });
  }

  /** El correo y el teléfono son únicos en users: traduce el P2002 crudo de Prisma (mismo patrón que linkAuthIdentity en prisma-user.repository.ts). */
  private static translateConflict(error: unknown): unknown {
    if (isPhoneIndexViolation(error)) {
      return new PhoneTakenError();
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return new ConflictException('Ya existe un usuario con ese email');
    }
    return error;
  }

  async reactivate(id: string): Promise<AdminDoctorDetail | null> {
    return this.prisma.transaction(async (tx) => {
      const existingProfile = await tx.doctor_profiles.findUnique({
        where: { user_id: id },
        include: { users: { select: { auth_user_id: true, phone: true } } },
      });
      if (!existingProfile) {
        return null;
      }

      // Un doctor que no canjeó su invitación sigue sin ser reservable, igual
      // que recién dado de alta. Las identidades de WhatsApp revocadas en la
      // baja no se restauran: las vuelve a vincular él.
      const registered = existingProfile.users.auth_user_id !== null;
      // Mientras estuvo de baja, su número pudo pasar a otra persona: vuelve
      // sin teléfono y el administrador le pone el que use ahora.
      const { phone } = existingProfile.users;
      const phoneTaken =
        phone !== null && (await findPhoneOwner(tx, phone, id)) !== null;
      const [updatedUser, updatedProfile] = await Promise.all([
        tx.users.update({
          where: { id },
          data: {
            is_active: true,
            ...(phoneTaken && { phone: null }),
            updated_at: new Date(),
          },
        }),
        tx.doctor_profiles.update({
          where: { user_id: id },
          data: { is_bookable: registered, updated_at: new Date() },
        }),
      ]);

      const scheduleBlocks = await tx.doctor_schedule_blocks.findMany({
        where: { doctor_id: id },
        orderBy: SCHEDULE_ORDER_BY,
      });

      return AdminDoctorMapper.toDetail(
        { ...updatedProfile, users: updatedUser },
        scheduleBlocks,
      );
    });
  }
}
