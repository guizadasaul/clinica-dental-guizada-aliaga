import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type { INotificationDispatchRepository } from '../../domain/NotificationDispatchRepository.js';

@Injectable()
export class PrismaNotificationDispatchRepository implements INotificationDispatchRepository {
  constructor(private readonly prisma: PrismaService) {}

  async claim(dedupKey: string): Promise<boolean> {
    // createMany + skipDuplicates es un INSERT … ON CONFLICT DO NOTHING:
    // atómico aunque dos procesos pidan la misma clave a la vez.
    const result = await this.prisma.notification_dispatches.createMany({
      data: [{ dedup_key: dedupKey }],
      skipDuplicates: true,
    });
    return result.count === 1;
  }

  async purgeBefore(before: Date): Promise<number> {
    const result = await this.prisma.notification_dispatches.deleteMany({
      where: { sent_at: { lt: before } },
    });
    return result.count;
  }
}
