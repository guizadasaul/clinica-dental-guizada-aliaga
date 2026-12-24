import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { XraysController } from './xrays.controller';
import type { XraysService } from '../../application/xrays.service';
import type { User } from '../../../auth/domain/User';
import { XrayDetailsDto } from './dto/xray-details.dto';
import { StartXrayUploadsDto } from './dto/start-xray-uploads.dto';

describe('XraysController', () => {
  const service = {
    findByPatient: jest.fn().mockResolvedValue('lista'),
    startUploads: jest.fn().mockResolvedValue('tickets'),
    completeUpload: jest.fn().mockResolvedValue('guardada'),
    updateDetails: jest.fn().mockResolvedValue('corregida'),
    delete: jest.fn().mockResolvedValue(undefined),
    restore: jest.fn().mockResolvedValue('restaurada'),
  };
  const controller = new XraysController(service as unknown as XraysService);
  const doctor = { id: 'doctor-1' } as User;

  it('lista, sube, elimina y restaura con el doctor de la sesión', async () => {
    const files = [
      {
        fileName: 'a.jpg',
        contentType: 'image/jpeg' as const,
        sizeBytes: 1,
        hasThumbnail: false,
      },
    ];

    await expect(controller.findByPatient('p1')).resolves.toBe('lista');
    await controller.startUploads('p1', doctor, { files });
    expect(service.startUploads).toHaveBeenCalledWith('p1', 'doctor-1', files);
    await controller.delete('p1', 'x1', doctor);
    expect(service.delete).toHaveBeenCalledWith('p1', 'x1', 'doctor-1');
    await expect(controller.restore('p1', 'x1')).resolves.toBe('restaurada');
  });

  it('pasa los datos como fecha, piezas y nota (null si no hay)', async () => {
    const dto = { takenDate: '2026-12-20', toothNumbers: [36] };

    await controller.complete('p1', 'x1', dto);
    await controller.update('p1', 'x1', { ...dto, notes: 'Control' });

    expect(service.completeUpload).toHaveBeenCalledWith('p1', 'x1', {
      takenDate: new Date('2026-12-20'),
      toothNumbers: [36],
      notes: null,
    });
    expect(service.updateDetails).toHaveBeenCalledWith('p1', 'x1', {
      takenDate: new Date('2026-12-20'),
      toothNumbers: [36],
      notes: 'Control',
    });
  });
});

describe('DTOs de radiografías', () => {
  const invalidFields = async (
    dto: new () => object,
    body: object,
  ): Promise<string[]> =>
    (await validate(plainToInstance(dto, body))).map((e) => e.property);

  it('acepta los datos mínimos y convierte una nota vacía en ninguna', async () => {
    const dto = plainToInstance(XrayDetailsDto, {
      takenDate: '2026-12-20',
      toothNumbers: [],
      notes: '',
    });

    await expect(validate(dto)).resolves.toEqual([]);
    expect(dto.notes).toBeUndefined();
  });

  it.each([
    [{ takenDate: '2999-01-01', toothNumbers: [] }, 'takenDate'],
    [{ takenDate: '2026-12-20', toothNumbers: [19] }, 'toothNumbers'],
    [{ takenDate: '2026-12-20', toothNumbers: [36, 36] }, 'toothNumbers'],
    [{ takenDate: '2026-12-20', toothNumbers: [], notes: '<b>x</b>' }, 'notes'],
  ])('rechaza %j', async (body, field) => {
    await expect(invalidFields(XrayDetailsDto, body)).resolves.toEqual([field]);
  });

  it.each([
    ['un tipo no admitido', { contentType: 'image/svg+xml' }],
    ['más de 25 MB', { sizeBytes: 25 * 1024 * 1024 + 1 }],
    ['un archivo vacío', { sizeBytes: 0 }],
    ['un nombre vacío', { fileName: '  ' }],
  ])('no deja subir %s', async (_name, override) => {
    const file = {
      fileName: 'a.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 10,
      hasThumbnail: true,
    };

    await expect(
      invalidFields(StartXrayUploadsDto, { files: [file] }),
    ).resolves.toEqual([]);
    await expect(
      invalidFields(StartXrayUploadsDto, { files: [{ ...file, ...override }] }),
    ).resolves.toEqual(['files']);
  });

  it('no deja empezar sin archivos', async () => {
    await expect(
      invalidFields(StartXrayUploadsDto, { files: [] }),
    ).resolves.toEqual(['files']);
  });
});
