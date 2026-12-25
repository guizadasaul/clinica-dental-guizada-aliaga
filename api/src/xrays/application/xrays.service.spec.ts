import {
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { XraysService } from './xrays.service';
import { XrayRepository } from '../domain/XrayRepository';
import { XrayStorage } from '../domain/XrayStorage';
import type { Xray } from '../domain/Xray';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const NOW = new Date('2026-12-23T15:00:00Z');
const ORIGINAL = 'patients/p1/xrays/x1/original';
const THUMBNAIL = 'patients/p1/xrays/x1/thumbnail';
const DETAILS = {
  takenDate: new Date('2026-12-23'),
  toothNumbers: [36],
  notes: null,
};

function xray(overrides: Partial<Xray> = {}): Xray {
  return {
    id: 'x1',
    patientId: 'p1',
    fileName: 'molar.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 1000,
    hasThumbnail: true,
    takenDate: new Date('2026-12-23'),
    toothNumbers: [],
    notes: null,
    createdAt: NOW,
    uploadedAt: NOW,
    ...overrides,
  };
}

describe('XraysService', () => {
  const repo = {
    patientExists: jest.fn(),
    findByPatient: jest.fn(),
    findOne: jest.fn(),
    createPending: jest.fn(),
    complete: jest.fn(),
    updateDetails: jest.fn(),
    softDelete: jest.fn(),
    restore: jest.fn(),
    deletePending: jest.fn(),
    findAbandoned: jest.fn(),
    findExamRequests: jest.fn(),
  };
  const storage = {
    isEnabled: jest.fn(),
    signUpload: jest.fn(),
    signDownload: jest.fn(),
    inspect: jest.fn(),
    delete: jest.fn(),
  };
  let service: XraysService;

  beforeEach(async () => {
    jest.resetAllMocks();
    storage.isEnabled.mockReturnValue(true);
    storage.signUpload.mockImplementation((key: string) =>
      Promise.resolve(`put:${key}`),
    );
    storage.signDownload.mockImplementation((key: string) =>
      Promise.resolve(`get:${key}`),
    );
    repo.patientExists.mockResolvedValue(true);
    repo.findExamRequests.mockResolvedValue([]);
    const module = await Test.createTestingModule({
      providers: [
        XraysService,
        { provide: XrayRepository, useValue: repo },
        { provide: XrayStorage, useValue: storage },
      ],
    }).compile();
    service = module.get(XraysService);
  });

  describe('findByPatient', () => {
    it('devuelve las radiografías con enlaces de una hora y lo pendiente', async () => {
      repo.findByPatient.mockResolvedValue([
        xray({ toothNumbers: [11] }),
        xray({ id: 'x2', contentType: 'application/pdf', hasThumbnail: false }),
      ]);
      repo.findExamRequests.mockResolvedValue([
        {
          kind: 'diagnosis',
          recordedAt: new Date('2026-12-24T00:00:00Z'),
          toothNumbers: [36],
        },
      ]);

      const result = await service.findByPatient('p1', NOW);

      expect(result.enabled).toBe(true);
      expect(result.xrays[0]).toMatchObject({
        fileUrl: `get:${ORIGINAL}`,
        thumbnailUrl: `get:${THUMBNAIL}`,
      });
      expect(result.xrays[1].thumbnailUrl).toBeNull();
      expect(result.requests).toEqual([
        {
          requestedAt: new Date('2026-12-24T00:00:00Z'),
          toothNumbers: [36],
        },
      ]);
      expect(result.urlsExpireAt).toEqual(new Date('2026-12-23T16:00:00Z'));
    });

    it('sin radiografías no hay enlaces que venzan', async () => {
      repo.findByPatient.mockResolvedValue([]);

      await expect(service.findByPatient('p1')).resolves.toEqual({
        enabled: true,
        xrays: [],
        requests: [],
        urlsExpireAt: null,
      });
    });

    it('sin R2 configurado avisa que está apagado y no consulta nada', async () => {
      storage.isEnabled.mockReturnValue(false);

      await expect(service.findByPatient('p1')).resolves.toMatchObject({
        enabled: false,
        xrays: [],
      });
      expect(repo.findByPatient).not.toHaveBeenCalled();
    });

    it('404 si la ficha no existe', async () => {
      repo.patientExists.mockResolvedValue(false);

      await expect(service.findByPatient('p1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('findInventory', () => {
    it('lista las radiografías y lo pendiente sin firmar ningún enlace', async () => {
      repo.findByPatient.mockResolvedValue([xray({ toothNumbers: [11] })]);
      repo.findExamRequests.mockResolvedValue([
        {
          kind: 'diagnosis',
          recordedAt: new Date('2026-12-24T00:00:00Z'),
          toothNumbers: [36],
        },
      ]);

      const result = await service.findInventory('p1');

      expect(result).toEqual({
        enabled: true,
        xrays: [xray({ toothNumbers: [11] })],
        requests: [
          {
            requestedAt: new Date('2026-12-24T00:00:00Z'),
            toothNumbers: [36],
          },
        ],
      });
      expect(storage.signDownload).not.toHaveBeenCalled();
    });

    it('sin R2 configurado avisa que está apagado y no consulta nada', async () => {
      storage.isEnabled.mockReturnValue(false);

      await expect(service.findInventory('p1')).resolves.toEqual({
        enabled: false,
        xrays: [],
        requests: [],
      });
      expect(repo.findByPatient).not.toHaveBeenCalled();
    });

    it('404 si la ficha no existe', async () => {
      repo.patientExists.mockResolvedValue(false);

      await expect(service.findInventory('p1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('startUploads', () => {
    it('reserva las filas y firma original y miniatura', async () => {
      const files = [
        {
          fileName: 'molar.jpg',
          contentType: 'image/jpeg' as const,
          sizeBytes: 1000,
          hasThumbnail: true,
        },
      ];
      repo.createPending.mockResolvedValue([
        xray({ uploadedAt: null }),
        xray({
          id: 'x2',
          uploadedAt: null,
          hasThumbnail: false,
          contentType: 'application/pdf',
        }),
      ]);

      await expect(
        service.startUploads('p1', 'doctor-1', files),
      ).resolves.toEqual([
        {
          id: 'x1',
          uploadUrl: `put:${ORIGINAL}`,
          thumbnailUploadUrl: `put:${THUMBNAIL}`,
        },
        {
          id: 'x2',
          uploadUrl: 'put:patients/p1/xrays/x2/original',
          thumbnailUploadUrl: null,
        },
      ]);
      expect(repo.createPending).toHaveBeenCalledWith('p1', 'doctor-1', files);
      expect(storage.signUpload).toHaveBeenCalledWith(
        ORIGINAL,
        'image/jpeg',
        900,
      );
    });

    it('503 sin R2 configurado', async () => {
      storage.isEnabled.mockReturnValue(false);

      await expect(service.startUploads('p1', 'd1', [])).rejects.toThrow(
        ServiceUnavailableException,
      );
    });
  });

  describe('completeUpload', () => {
    beforeEach(() => {
      repo.findOne.mockResolvedValue(xray({ uploadedAt: null }));
      repo.complete.mockImplementation(
        (_id: string, _details: unknown, hasThumbnail: boolean) =>
          Promise.resolve(xray({ hasThumbnail })),
      );
      storage.inspect.mockResolvedValue({ sizeBytes: 1000, head: JPEG });
    });

    it('guarda los datos si lo que llegó es lo declarado', async () => {
      const result = await service.completeUpload('p1', 'x1', DETAILS);

      expect(repo.complete).toHaveBeenCalledWith('x1', DETAILS, true);
      expect(result.fileUrl).toBe(`get:${ORIGINAL}`);
      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('repetir el guardado devuelve la misma, sin volver a mirar R2', async () => {
      repo.findOne.mockResolvedValue(xray());

      await expect(
        service.completeUpload('p1', 'x1', DETAILS),
      ).resolves.toMatchObject({ id: 'x1' });
      expect(storage.inspect).not.toHaveBeenCalled();
      expect(repo.complete).not.toHaveBeenCalled();
    });

    it('422 si el archivo todavía no está en R2, sin descartar la fila', async () => {
      storage.inspect.mockResolvedValue(null);

      await expect(service.completeUpload('p1', 'x1', DETAILS)).rejects.toThrow(
        UnprocessableEntityException,
      );
      expect(repo.deletePending).not.toHaveBeenCalled();
    });

    it.each([
      ['otro tipo', { sizeBytes: 1000, head: Buffer.from('<html>') }],
      ['otro tamaño', { sizeBytes: 999_999_999, head: JPEG }],
    ])('422 y descarta el archivo si es de %s', async (_name, stored) => {
      storage.inspect.mockResolvedValue(stored);

      await expect(service.completeUpload('p1', 'x1', DETAILS)).rejects.toThrow(
        UnprocessableEntityException,
      );
      expect(storage.delete).toHaveBeenCalledWith(ORIGINAL);
      expect(storage.delete).toHaveBeenCalledWith(THUMBNAIL);
      expect(repo.deletePending).toHaveBeenCalledWith('x1');
      expect(repo.complete).not.toHaveBeenCalled();
    });

    it('una miniatura que no llegó no impide guardar', async () => {
      storage.inspect.mockImplementation((key: string) =>
        Promise.resolve(
          key === ORIGINAL ? { sizeBytes: 1000, head: JPEG } : null,
        ),
      );

      const result = await service.completeUpload('p1', 'x1', DETAILS);

      expect(repo.complete).toHaveBeenCalledWith('x1', DETAILS, false);
      expect(result.thumbnailUrl).toBeNull();
    });

    it('una miniatura enorme se borra y la radiografía queda sin ella', async () => {
      storage.inspect.mockImplementation((key: string) =>
        Promise.resolve({
          sizeBytes: key === ORIGINAL ? 1000 : 5_000_000,
          head: JPEG,
        }),
      );

      await service.completeUpload('p1', 'x1', DETAILS);

      expect(storage.delete).toHaveBeenCalledWith(THUMBNAIL);
      expect(repo.complete).toHaveBeenCalledWith('x1', DETAILS, false);
    });

    it('un PDF no busca miniatura', async () => {
      repo.findOne.mockResolvedValue(
        xray({
          uploadedAt: null,
          contentType: 'application/pdf',
          hasThumbnail: false,
        }),
      );
      storage.inspect.mockResolvedValue({
        sizeBytes: 1000,
        head: Buffer.from('%PDF-1.7'),
      });

      await service.completeUpload('p1', 'x1', DETAILS);

      expect(storage.inspect).toHaveBeenCalledTimes(1);
      expect(repo.complete).toHaveBeenCalledWith('x1', DETAILS, false);
    });

    it('404 si es de otro paciente', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(service.completeUpload('p1', 'x1', DETAILS)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('updateDetails', () => {
    it('corrige los datos', async () => {
      repo.findOne.mockResolvedValue(xray());
      repo.updateDetails.mockResolvedValue(xray({ toothNumbers: [36] }));

      await expect(
        service.updateDetails('p1', 'x1', DETAILS),
      ).resolves.toMatchObject({ toothNumbers: [36] });
      expect(repo.updateDetails).toHaveBeenCalledWith('x1', DETAILS);
    });

    it('404 si todavía no se terminó de subir', async () => {
      repo.findOne.mockResolvedValue(xray({ uploadedAt: null }));

      await expect(service.updateDetails('p1', 'x1', DETAILS)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('delete y restore', () => {
    it('elimina sin borrar el archivo', async () => {
      repo.softDelete.mockResolvedValue(true);

      await service.delete('p1', 'x1', 'doctor-1');

      expect(repo.softDelete).toHaveBeenCalledWith('p1', 'x1', 'doctor-1');
      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('404 si no había qué eliminar', async () => {
      repo.softDelete.mockResolvedValue(false);

      await expect(service.delete('p1', 'x1', 'doctor-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('deshacer la devuelve con sus enlaces', async () => {
      repo.restore.mockResolvedValue(xray());

      await expect(service.restore('p1', 'x1')).resolves.toMatchObject({
        fileUrl: `get:${ORIGINAL}`,
      });
    });

    it('404 si no estaba eliminada', async () => {
      repo.restore.mockResolvedValue(null);

      await expect(service.restore('p1', 'x1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('purgeAbandoned', () => {
    it('borra primero los archivos y después la fila', async () => {
      repo.findAbandoned.mockResolvedValue([xray({ uploadedAt: null })]);

      await expect(service.purgeAbandoned(NOW)).resolves.toBe(1);

      expect(repo.findAbandoned).toHaveBeenCalledWith(NOW);
      expect(storage.delete).toHaveBeenCalledTimes(2);
      expect(storage.delete.mock.invocationCallOrder[1]).toBeLessThan(
        repo.deletePending.mock.invocationCallOrder[0],
      );
    });

    it('sin R2 no hace nada', async () => {
      storage.isEnabled.mockReturnValue(false);

      await expect(service.purgeAbandoned(NOW)).resolves.toBe(0);
      expect(repo.findAbandoned).not.toHaveBeenCalled();
    });
  });
});
