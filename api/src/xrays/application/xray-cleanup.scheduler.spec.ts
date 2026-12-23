import { Logger } from '@nestjs/common';
import { XrayCleanupScheduler } from './xray-cleanup.scheduler';
import type { XraysService } from './xrays.service';

const NOW = new Date('2026-12-23T12:00:00Z');

describe('XrayCleanupScheduler', () => {
  const purgeAbandoned = jest.fn();
  const scheduler = new XrayCleanupScheduler({
    purgeAbandoned,
  } as unknown as XraysService);
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    purgeAbandoned.mockReset();
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => jest.restoreAllMocks());

  it('descarta lo que quedó a medias hace más de un día', async () => {
    purgeAbandoned.mockResolvedValue(2);

    await scheduler.purgeAbandoned(NOW);

    expect(purgeAbandoned).toHaveBeenCalledWith(
      new Date('2026-12-22T12:00:00Z'),
    );
    expect(log).toHaveBeenCalledWith(
      'Radiografías a medio subir: 2 descartada(s)',
    );
  });

  it('no escribe nada si no había ninguna', async () => {
    purgeAbandoned.mockResolvedValue(0);

    await scheduler.purgeAbandoned(NOW);

    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    [new Error('R2 caído'), 'R2 caído'],
    ['timeout', 'timeout'],
  ])('si falla lo registra y no lanza', async (error, message) => {
    purgeAbandoned.mockRejectedValue(error);

    await expect(scheduler.purgeAbandoned(NOW)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.any(String), message);
  });
});
