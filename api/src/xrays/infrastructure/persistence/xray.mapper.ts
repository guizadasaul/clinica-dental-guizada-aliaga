import type {
  dental_exams,
  dental_exam_findings,
  xray_document_teeth,
  xray_documents,
} from '@prisma/client';
import type { Xray } from '../../domain/Xray';
import type { XrayContentType } from '../../domain/xray-file';
import type { ExamXrayRequests } from '../../domain/pending-xray-requests';

type XrayRecord = xray_documents & {
  teeth: Pick<xray_document_teeth, 'tooth_number'>[];
};

type ExamRecord = Pick<dental_exams, 'kind' | 'recorded_at'> & {
  dental_exam_findings: Pick<dental_exam_findings, 'tooth_number'>[];
};

export class XrayMapper {
  static toDomain(record: XrayRecord): Xray {
    return {
      id: record.id,
      patientId: record.patient_id,
      fileName: record.file_name,
      // El CHECK de la tabla solo admite estos tipos.
      contentType: record.content_type as XrayContentType,
      sizeBytes: record.size_bytes,
      hasThumbnail: record.has_thumbnail,
      takenDate: record.taken_date,
      toothNumbers: record.teeth
        .map((tooth) => tooth.tooth_number)
        .sort((a, b) => a - b),
      notes: record.notes,
      createdAt: record.created_at,
      uploadedAt: record.uploaded_at,
    };
  }

  static toExamRequests(record: ExamRecord): ExamXrayRequests {
    return {
      kind: record.kind,
      recordedAt: record.recorded_at,
      toothNumbers: record.dental_exam_findings.map((f) => f.tooth_number),
    };
  }
}
