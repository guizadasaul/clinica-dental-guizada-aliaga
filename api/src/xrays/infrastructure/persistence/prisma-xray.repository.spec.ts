import { PrismaXrayRepository } from './prisma-xray.repository';

const TAKEN = new Date('2026-12-20');
const NOW = new Date('2026-12-23T15:00:00Z');

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'x1',
    patient_id: 'p1',
    file_name: 'molar.jpg',
    content_type: 'image/jpeg',
    size_bytes: 1000,
    has_thumbnail: true,
    taken_date: TAKEN,
    notes: null,
    created_at: NOW,
    uploaded_at: NOW,
    teeth: [{ tooth_number: 46 }, { tooth_number: 36 }],
    ...overrides,
  };
}

const DETAILS = { takenDate: TAKEN, toothNumbers: [36, 37], notes: 'Control' };

describe('PrismaXrayRepository', () => {
  const xray_documents = {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    findUniqueOrThrow: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  };
  const xray_document_teeth = { createMany: jest.fn() };
  const patients = { count: jest.fn() };
  const dental_exams = { findMany: jest.fn() };
  const tx = { xray_documents, xray_document_teeth };
  const repo = new PrismaXrayRepository({
    ...tx,
    patients,
    dental_exams,
    transaction: (fn: (client: typeof tx) => unknown) => fn(tx),
  } as never);

  beforeEach(() => jest.resetAllMocks());

  it('patientExists ignora las fichas dadas de baja', async () => {
    patients.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    await expect(repo.patientExists('p1')).resolves.toBe(true);
    await expect(repo.patientExists('p2')).resolves.toBe(false);
    expect(patients.count).toHaveBeenCalledWith({
      where: { id: 'p1', deleted_at: null },
    });
  });

  it('findByPatient trae solo las subidas y no eliminadas, la más reciente primero', async () => {
    xray_documents.findMany.mockResolvedValue([row()]);

    await expect(repo.findByPatient('p1')).resolves.toEqual([
      {
        id: 'x1',
        patientId: 'p1',
        fileName: 'molar.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 1000,
        hasThumbnail: true,
        takenDate: TAKEN,
        toothNumbers: [36, 46],
        notes: null,
        createdAt: NOW,
        uploadedAt: NOW,
      },
    ]);
    expect(xray_documents.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          patient_id: 'p1',
          uploaded_at: { not: null },
          deleted_at: null,
        },
        orderBy: [{ taken_date: 'desc' }, { uploaded_at: 'desc' }],
      }),
    );
  });

  it('findOne exige que sea de ese paciente', async () => {
    xray_documents.findFirst.mockResolvedValueOnce(row());
    xray_documents.findFirst.mockResolvedValueOnce(null);

    await expect(repo.findOne('p1', 'x1')).resolves.toMatchObject({ id: 'x1' });
    await expect(repo.findOne('p2', 'x1')).resolves.toBeNull();
    expect(xray_documents.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 'x1', patient_id: 'p2', deleted_at: null },
      }),
    );
  });

  it('createPending reserva una fila por archivo, en orden', async () => {
    xray_documents.create
      .mockResolvedValueOnce(row({ id: 'x1', uploaded_at: null, teeth: [] }))
      .mockResolvedValueOnce(row({ id: 'x2', uploaded_at: null, teeth: [] }));
    const file = {
      fileName: 'molar.jpg',
      contentType: 'image/jpeg' as const,
      sizeBytes: 1000,
      hasThumbnail: true,
    };

    const created = await repo.createPending('p1', 'doctor-1', [file, file]);

    expect(created.map((x) => x.id)).toEqual(['x1', 'x2']);
    expect(xray_documents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          patient_id: 'p1',
          uploaded_by: 'doctor-1',
          file_name: 'molar.jpg',
          content_type: 'image/jpeg',
          size_bytes: 1000,
          has_thumbnail: true,
        },
      }),
    );
  });

  describe('complete', () => {
    beforeEach(() => xray_documents.findUniqueOrThrow.mockResolvedValue(row()));

    it('marca la subida y guarda las piezas', async () => {
      xray_documents.updateMany.mockResolvedValue({ count: 1 });

      await repo.complete('x1', DETAILS, true);

      expect(xray_documents.updateMany).toHaveBeenCalledWith({
        where: { id: 'x1', uploaded_at: null },
        data: {
          uploaded_at: expect.any(Date) as Date,
          taken_date: TAKEN,
          notes: 'Control',
          has_thumbnail: true,
        },
      });
      expect(xray_document_teeth.createMany).toHaveBeenCalledWith({
        data: [
          { xray_document_id: 'x1', tooth_number: 36 },
          { xray_document_id: 'x1', tooth_number: 37 },
        ],
      });
    });

    it('si otro guardado llegó antes, no repite las piezas', async () => {
      xray_documents.updateMany.mockResolvedValue({ count: 0 });

      await expect(repo.complete('x1', DETAILS, true)).resolves.toMatchObject({
        id: 'x1',
      });
      expect(xray_document_teeth.createMany).not.toHaveBeenCalled();
    });

    it('sin piezas no escribe ninguna', async () => {
      xray_documents.updateMany.mockResolvedValue({ count: 1 });

      await repo.complete('x1', { ...DETAILS, toothNumbers: [] }, false);

      expect(xray_document_teeth.createMany).not.toHaveBeenCalled();
    });
  });

  it('updateDetails reemplaza las piezas', async () => {
    xray_documents.update.mockResolvedValue(row());

    await repo.updateDetails('x1', DETAILS);

    expect(xray_documents.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'x1' },
        data: {
          taken_date: TAKEN,
          notes: 'Control',
          teeth: {
            deleteMany: {},
            create: [{ tooth_number: 36 }, { tooth_number: 37 }],
          },
        },
      }),
    );
  });

  it('softDelete guarda quién y cuándo; false si no había qué eliminar', async () => {
    xray_documents.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await expect(repo.softDelete('p1', 'x1', 'doctor-1')).resolves.toBe(true);
    await expect(repo.softDelete('p1', 'x1', 'doctor-1')).resolves.toBe(false);
    expect(xray_documents.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { deleted_at: expect.any(Date) as Date, deleted_by: 'doctor-1' },
      }),
    );
  });

  it('restore deshace la baja; null si no estaba eliminada', async () => {
    xray_documents.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    xray_documents.findFirst.mockResolvedValue(row());

    await expect(repo.restore('p1', 'x1')).resolves.toMatchObject({ id: 'x1' });
    await expect(repo.restore('p1', 'x1')).resolves.toBeNull();
  });

  it('deletePending nunca borra una ya subida', async () => {
    await repo.deletePending('x1');

    expect(xray_documents.deleteMany).toHaveBeenCalledWith({
      where: { id: 'x1', uploaded_at: null },
    });
  });

  it('findAbandoned busca las que quedaron a medias antes de la fecha', async () => {
    xray_documents.findMany.mockResolvedValue([row({ uploaded_at: null })]);

    await expect(repo.findAbandoned(NOW)).resolves.toHaveLength(1);
    expect(xray_documents.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { uploaded_at: null, created_at: { lt: NOW } },
      }),
    );
  });

  it('findExamRequests trae las versiones, la vigente primero, con lo pedido', async () => {
    dental_exams.findMany.mockResolvedValue([
      {
        kind: 'diagnosis',
        recorded_at: NOW,
        dental_exam_findings: [{ tooth_number: 36 }, { tooth_number: null }],
      },
    ]);

    await expect(repo.findExamRequests('p1')).resolves.toEqual([
      { kind: 'diagnosis', recordedAt: NOW, toothNumbers: [36, null] },
    ]);
    expect(dental_exams.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { patient_id: 'p1' },
        orderBy: { version: 'desc' },
      }),
    );
  });
});
