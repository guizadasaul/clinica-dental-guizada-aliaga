import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type {
  CreatePendingXrayData,
  XrayDetails,
  XrayRepository,
} from '../../domain/XrayRepository.js';
import type { Xray } from '../../domain/Xray.js';
import type { ExamXrayRequests } from '../../domain/pending-xray-requests.js';
import { XrayMapper } from './xray.mapper.js';

const INCLUDE_TEETH = {
  teeth: { select: { tooth_number: true } },
} as const;

@Injectable()
export class PrismaXrayRepository implements XrayRepository {
  constructor(private readonly prisma: PrismaService) {}

  async patientExists(patientId: string): Promise<boolean> {
    const count = await this.prisma.patients.count({
      where: { id: patientId, deleted_at: null },
    });
    return count > 0;
  }

  async findByPatient(patientId: string): Promise<Xray[]> {
    const records = await this.prisma.xray_documents.findMany({
      where: {
        patient_id: patientId,
        uploaded_at: { not: null },
        deleted_at: null,
      },
      orderBy: [{ taken_date: 'desc' }, { uploaded_at: 'desc' }],
      include: INCLUDE_TEETH,
    });
    return records.map((r) => XrayMapper.toDomain(r));
  }

  async findOne(patientId: string, xrayId: string): Promise<Xray | null> {
    const record = await this.prisma.xray_documents.findFirst({
      where: { id: xrayId, patient_id: patientId, deleted_at: null },
      include: INCLUDE_TEETH,
    });
    return record ? XrayMapper.toDomain(record) : null;
  }

  async createPending(
    patientId: string,
    uploadedBy: string,
    files: CreatePendingXrayData[],
  ): Promise<Xray[]> {
    return this.prisma.transaction(async (tx) => {
      const created: Xray[] = [];
      for (const file of files) {
        const record = await tx.xray_documents.create({
          data: {
            patient_id: patientId,
            uploaded_by: uploadedBy,
            file_name: file.fileName,
            content_type: file.contentType,
            size_bytes: file.sizeBytes,
            has_thumbnail: file.hasThumbnail,
          },
          include: INCLUDE_TEETH,
        });
        created.push(XrayMapper.toDomain(record));
      }
      return created;
    });
  }

  /**
   * El updateMany con `uploaded_at: null` deja pasar a uno solo si llegan dos
   * guardados a la vez; el otro devuelve lo que ya quedó.
   */
  async complete(
    xrayId: string,
    details: XrayDetails,
    hasThumbnail: boolean,
  ): Promise<Xray> {
    return this.prisma.transaction(async (tx) => {
      const { count } = await tx.xray_documents.updateMany({
        where: { id: xrayId, uploaded_at: null },
        data: {
          uploaded_at: new Date(),
          taken_date: details.takenDate,
          notes: details.notes,
          has_thumbnail: hasThumbnail,
        },
      });
      if (count === 1 && details.toothNumbers.length > 0) {
        await tx.xray_document_teeth.createMany({
          data: details.toothNumbers.map((toothNumber) => ({
            xray_document_id: xrayId,
            tooth_number: toothNumber,
          })),
        });
      }
      const record = await tx.xray_documents.findUniqueOrThrow({
        where: { id: xrayId },
        include: INCLUDE_TEETH,
      });
      return XrayMapper.toDomain(record);
    });
  }

  async updateDetails(xrayId: string, details: XrayDetails): Promise<Xray> {
    const record = await this.prisma.xray_documents.update({
      where: { id: xrayId },
      data: {
        taken_date: details.takenDate,
        notes: details.notes,
        teeth: {
          deleteMany: {},
          create: details.toothNumbers.map((toothNumber) => ({
            tooth_number: toothNumber,
          })),
        },
      },
      include: INCLUDE_TEETH,
    });
    return XrayMapper.toDomain(record);
  }

  async softDelete(
    patientId: string,
    xrayId: string,
    deletedBy: string,
  ): Promise<boolean> {
    const { count } = await this.prisma.xray_documents.updateMany({
      where: {
        id: xrayId,
        patient_id: patientId,
        uploaded_at: { not: null },
        deleted_at: null,
      },
      data: { deleted_at: new Date(), deleted_by: deletedBy },
    });
    return count === 1;
  }

  async restore(patientId: string, xrayId: string): Promise<Xray | null> {
    const { count } = await this.prisma.xray_documents.updateMany({
      where: {
        id: xrayId,
        patient_id: patientId,
        deleted_at: { not: null },
      },
      data: { deleted_at: null, deleted_by: null },
    });
    return count === 1 ? this.findOne(patientId, xrayId) : null;
  }

  async deletePending(xrayId: string): Promise<void> {
    await this.prisma.xray_documents.deleteMany({
      where: { id: xrayId, uploaded_at: null },
    });
  }

  async findAbandoned(createdBefore: Date): Promise<Xray[]> {
    const records = await this.prisma.xray_documents.findMany({
      where: { uploaded_at: null, created_at: { lt: createdBefore } },
      include: INCLUDE_TEETH,
    });
    return records.map((r) => XrayMapper.toDomain(r));
  }

  async findExamRequests(patientId: string): Promise<ExamXrayRequests[]> {
    const records = await this.prisma.dental_exams.findMany({
      where: { patient_id: patientId },
      orderBy: { version: 'desc' },
      select: {
        kind: true,
        recorded_at: true,
        dental_exam_findings: {
          where: { xray_requested: true },
          select: { tooth_number: true },
        },
      },
    });
    return records.map((r) => XrayMapper.toExamRequests(r));
  }
}
