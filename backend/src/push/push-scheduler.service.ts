import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { IMMEDIATE_POOL_MINUTES, IMMEDIATE_UNCLAIMED_MINUTES, NOTIFICATION_KEEP_DAYS } from '@masterdriver/shared';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma.service';
import { PushService } from './push.service';

const TICK_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REVEAL_MS = 1440 * 60_000;
const MAX_UNCLAIMED_LEAD_MS = 3 * 3_600_000;

/**
 * Every 60 seconds, triggers time-elapsed notifications (`CONTACT_REVEALED`, `ORDER_UNCLAIMED`,
 * `CARPOOL_CLOSED`) for drivers with live `DevicePushToken`s so locked phones receive pushes on
 * time without having to open the App, and broadcasts `接單池` orders whose 30-minute
 * `先給常用司機` (`favoritesUntil`) window just expired while still `OPEN`.
 */
@Injectable()
export class PushSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PushSchedulerService.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(PushService) private readonly push: PushService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.runDue();
    } catch (error) {
      this.logger.warn(`Push scheduler tick failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Public for deterministic clock-driven integration tests. */
  async runDue(now = new Date()) {
    const activeTokenUserFilter = {
      suspendedAt: null,
      pushTokens: {
        some: { session: { revokedAt: null, expiresAt: { gt: now } } },
      },
    };

    const [revealDrivers, unclaimedDispatchers, immediateDispatchers, closedCarpoolDrivers, unlockedPoolOrders] =
      await Promise.all([
        this.prisma.order.findMany({
          where: {
            status: 'ASSIGNED',
            claimedById: { not: null },
            contactRevealMinutes: { not: null },
            pickupAt: { gt: now, lte: new Date(now.getTime() + MAX_REVEAL_MS) },
            claimedBy: activeTokenUserFilter,
          },
          distinct: ['claimedById'],
          select: { claimedById: true },
        }),
        this.prisma.order.findMany({
          where: {
            status: 'OPEN',
            pickupAt: { gt: now, lte: new Date(now.getTime() + MAX_UNCLAIMED_LEAD_MS) },
            dispatcher: activeTokenUserFilter,
          },
          distinct: ['dispatcherId'],
          select: { dispatcherId: true },
        }),
        this.prisma.order.findMany({
          where: {
            status: 'OPEN',
            immediate: true,
            pickupAt: {
              lte: new Date(now.getTime() - IMMEDIATE_UNCLAIMED_MINUTES * 60_000),
              gte: new Date(now.getTime() - IMMEDIATE_POOL_MINUTES * 60_000),
            },
            dispatcher: activeTokenUserFilter,
          },
          distinct: ['dispatcherId'],
          select: { dispatcherId: true },
        }),
        this.prisma.carpool.findMany({
          where: {
            status: 'OPEN',
            closesAt: { lte: now, gt: new Date(now.getTime() - NOTIFICATION_KEEP_DAYS * DAY_MS) },
            driver: activeTokenUserFilter,
          },
          distinct: ['driverId'],
          select: { driverId: true },
        }),
        this.prisma.order.findMany({
          where: {
            status: 'OPEN',
            inPool: true,
            scope: 'PUBLIC',
            poolBroadcastAt: null,
            favoritesUntil: { not: null, lte: now },
            OR: [{ pickupAt: { gt: now } }, { immediate: true }],
          },
          select: {
            id: true,
            code: true,
            dispatcherId: true,
            origin: true,
            destination: true,
            pickupAt: true,
            immediate: true,
            driverPriceMinor: true,
            driverCurrency: true,
            inPool: true,
            scope: true,
            status: true,
            favoritesUntil: true,
            poolBroadcastAt: true,
            journeyId: true,
            journeyKind: true,
            legIndex: true,
          },
        }),
      ]);

    for (const row of revealDrivers) {
      if (row.claimedById) await this.notifications.revealDue(row.claimedById, now);
    }
    const dispatchers = new Set([
      ...unclaimedDispatchers.map((row) => row.dispatcherId),
      ...immediateDispatchers.map((row) => row.dispatcherId),
    ]);
    for (const userId of dispatchers) {
      await this.notifications.unclaimedDue(userId, now);
    }
    for (const row of closedCarpoolDrivers) {
      await this.notifications.carpoolClosedDue(row.driverId, now);
    }
    for (const order of unlockedPoolOrders) {
      await this.push.broadcastPoolOrder(order, now);
    }
  }
}
