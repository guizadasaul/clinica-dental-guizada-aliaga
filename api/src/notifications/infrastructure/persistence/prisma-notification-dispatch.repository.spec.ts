import { PrismaNotificationDispatchRepository } from './prisma-notification-dispatch.repository';
import type { PrismaService } from '../../../shared/prisma/prisma.service';

describe('PrismaNotificationDispatchRepository', () => {
  const prismaMock = {
    notification_dispatches: {
      createMany: jest.fn(),
      deleteMany: jest.fn(),
    },
  };
  const repo = new PrismaNotificationDispatchRepository(
    prismaMock as unknown as PrismaService,
  );

  it('claim: true la primera vez, false si la clave ya estaba', async () => {
    prismaMock.notification_dispatches.createMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await expect(repo.claim('reminder-1d:a')).resolves.toBe(true);
    await expect(repo.claim('reminder-1d:a')).resolves.toBe(false);
    expect(prismaMock.notification_dispatches.createMany).toHaveBeenCalledWith({
      data: [{ dedup_key: 'reminder-1d:a' }],
      skipDuplicates: true,
    });
  });

  it('purgeBefore borra las marcas viejas', async () => {
    prismaMock.notification_dispatches.deleteMany.mockResolvedValue({
      count: 3,
    });
    const before = new Date('2026-12-01T00:00:00Z');

    await expect(repo.purgeBefore(before)).resolves.toBe(3);
    expect(prismaMock.notification_dispatches.deleteMany).toHaveBeenCalledWith({
      where: { sent_at: { lt: before } },
    });
  });
});
