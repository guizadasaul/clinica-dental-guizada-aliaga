import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type {
  IPushSubscriptionRepository,
  SavePushSubscriptionData,
} from '../../domain/PushSubscriptionRepository.js';
import type { PushSubscription } from '../../domain/PushSubscription.js';
import { PushSubscriptionMapper } from './push-subscription.mapper.js';

@Injectable()
export class PrismaPushSubscriptionRepository implements IPushSubscriptionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async save(data: SavePushSubscriptionData): Promise<void> {
    const fields = {
      user_id: data.userId,
      p256dh: data.p256dh,
      auth: data.auth,
      user_agent: data.userAgent,
    };
    await this.prisma.push_subscriptions.upsert({
      where: { endpoint: data.endpoint },
      create: { ...fields, endpoint: data.endpoint },
      update: { ...fields, last_seen_at: new Date() },
    });
  }

  async deleteForUser(userId: string, endpoint: string): Promise<void> {
    await this.prisma.push_subscriptions.deleteMany({
      where: { user_id: userId, endpoint },
    });
  }

  async deleteByEndpoint(endpoint: string): Promise<void> {
    await this.prisma.push_subscriptions.deleteMany({ where: { endpoint } });
  }

  async findByUsers(userIds: string[]): Promise<PushSubscription[]> {
    const records = await this.prisma.push_subscriptions.findMany({
      where: { user_id: { in: userIds }, users: { is_active: true } },
    });
    return records.map((record) => PushSubscriptionMapper.toDomain(record));
  }
}
