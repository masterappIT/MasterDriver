import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PushTokenRegister, PushTokenRemove } from '@masterdriver/shared';
import type { Currency, NotificationKind } from '../../generated/prisma';
import type { SessionUser } from '../auth/auth.service';
import { PrismaService } from '../prisma.service';
import { buildNotificationPush, buildPoolOrderPush, type PushContent } from './push-copy';
import { PUSH_SENDER, type PushSender } from './push-sender';

export interface PoolPushOrder {
  id: string;
  code: string;
  dispatcherId: string;
  origin: string;
  destination: string;
  pickupAt: Date;
  immediate?: boolean;
  driverPriceMinor?: number | null;
  driverCurrency: Currency;
  inPool: boolean;
  scope: 'PUBLIC' | 'TEAM';
  status: 'OPEN' | 'ASSIGNED' | 'COMPLETED' | 'CANCELLED';
  favoritesUntil: Date | null;
  poolBroadcastAt?: Date | null;
  journeyId?: string | null;
  journeyKind?: 'TRANSFER' | 'ROUND_TRIP' | null;
  legIndex?: number | null;
}

export const MAX_TOKENS_PER_USER = 10;
const PUSH_CONCURRENCY = 20;
const FAVORITE_BROADCAST_CACHE_MAX = 2_000;

@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  /** Deduplicates `favoritesUntil` priority-window broadcasts per order so `setPool` toggles never spam favorite drivers. */
  private readonly favoritePoolBroadcasts = new Map<string, number>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PUSH_SENDER) private readonly sender: PushSender,
  ) {}

  /**
   * Registers or refreshes a device push token for the current driver session.
   * If the same physical phone previously signed in as another driver, `upsert` on `token`
   * immediately moves ownership to the newly signed-in `userId` + `sessionId`.
   * Also replaces any rotated token on the same session and caps total tokens per user.
   */
  async registerToken(user: SessionUser, input: PushTokenRegister) {
    const saved = await this.prisma.devicePushToken.upsert({
      where: { token: input.token },
      create: {
        userId: user.id,
        sessionId: user.sessionId,
        platform: input.platform,
        token: input.token,
        appVersion: input.appVersion ?? null,
      },
      update: {
        userId: user.id,
        sessionId: user.sessionId,
        platform: input.platform,
        appVersion: input.appVersion ?? null,
      },
      select: { id: true, platform: true },
    });

    // One session belongs to one device: drop any older rotated token tied to this session.
    await this.prisma.devicePushToken.deleteMany({
      where: { sessionId: user.sessionId, id: { not: saved.id } },
    });

    // Bound total tokens per user so a single account can never accumulate thousands of fake tokens.
    const owned = await this.prisma.devicePushToken.findMany({
      where: { userId: user.id },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      select: { id: true },
    });
    if (owned.length > MAX_TOKENS_PER_USER) {
      const stale = owned.slice(MAX_TOKENS_PER_USER).map((row) => row.id);
      await this.prisma.devicePushToken.deleteMany({ where: { id: { in: stale } } });
    }

    // Backfill session client/version for older installed Apps that do not send version headers yet.
    await this.prisma.session.updateMany({
      where: { id: user.sessionId },
      data: {
        client: input.platform === 'IOS' ? 'IOS_APP' : 'ANDROID_APP',
        ...(input.appVersion ? { appVersion: input.appVersion } : {}),
      },
    });

    return { ok: true, id: saved.id, platform: saved.platform };
  }

  /** Removes a push token (or all tokens tied to the current session) before sign-out. */
  async removeToken(user: SessionUser, input?: PushTokenRemove) {
    const removed = await this.prisma.devicePushToken.deleteMany({
      where: {
        sessionId: user.sessionId,
        ...(input?.token ? { token: input.token } : {}),
      },
    });
    return { ok: true, removed: removed.count };
  }

  /** Delivers a system push notification to all live App devices of `userId`. */
  async notifyUser(
    userId: string,
    notification: {
      kind: NotificationKind;
      orderId?: string | null;
      bookingId?: string | null;
      carpoolId?: string | null;
      summary: string;
      pickupAt?: Date | null;
    },
    now = new Date(),
  ) {
    try {
      const tokens = await this.prisma.devicePushToken.findMany({
        where: {
          userId,
          user: { suspendedAt: null },
          session: { revokedAt: null, expiresAt: { gt: now } },
        },
        select: { id: true, platform: true, token: true, user: { select: { locale: true } } },
      });
      if (tokens.length === 0) return;
      const content = buildNotificationPush(notification, tokens[0].user.locale);
      await this.deliverToTokens(
        tokens.map((row) => ({ id: row.id, platform: row.platform, token: row.token, content })),
      );
    } catch (error) {
      this.logger.warn(`Push delivery for ${notification.kind} to ${userId} failed: ${(error as Error).message}`);
    }
  }

  /**
   * 接單池新單推播 (NotificationGroup.POOL):
   * - Never writes rows to the in-app bell inbox `Notification`.
   * - Only targets signed-in App drivers who have filled `DriverProfile` (eligible to claim),
   *   are not suspended, are not the dispatcher, and have not turned off `POOL` in `notificationsOff`.
   * - For a two-leg 往返 or 接駁 trip, only leg 1 (or the open leg if leg 1 was self-driven) broadcasts once.
   * - Respects `favoritesUntil` ("先給常用司機 30 分鐘"):
   *   1) While `favoritesUntil > now`, pushes ONLY to the dispatcher's `常用司機`, leaving `poolBroadcastAt = null`.
   *   2) Once `!favoritesUntil || favoritesUntil <= now`, atomically marks `poolBroadcastAt = now`
   *      and pushes to all eligible drivers (excluding favorite drivers if they were already notified during window 1).
   */
  async broadcastPoolOrder(order: PoolPushOrder, now = new Date()) {
    try {
      if (!order.inPool || order.status !== 'OPEN' || order.scope !== 'PUBLIC') return;
      if (order.pickupAt.getTime() <= now.getTime() && !order.immediate) return;
      if (order.legIndex && order.legIndex > 1 && order.journeyId) {
        // Leg 2 only broadcasts on its own if leg 1 is self-driven (already ASSIGNED at creation).
        const head = await this.prisma.order.findUnique({
          where: { id: order.journeyId },
          select: { status: true },
        });
        if (!head || head.status === 'OPEN') return;
      }

      const inFavoritesWindow = Boolean(order.favoritesUntil && order.favoritesUntil.getTime() > now.getTime());
      const favorites = order.favoritesUntil
        ? (
            await this.prisma.driverNote.findMany({
              where: { ownerId: order.dispatcherId, favorite: true },
              select: { driverId: true },
            })
          ).map((row) => row.driverId)
        : [];

      if (inFavoritesWindow) {
        if (favorites.length === 0) return;
        const untilMs = order.favoritesUntil!.getTime();
        const nowMs = now.getTime();
        const seenUntil = this.favoritePoolBroadcasts.get(order.id);
        if (seenUntil !== undefined && seenUntil > nowMs) return;
        if (this.favoritePoolBroadcasts.size >= FAVORITE_BROADCAST_CACHE_MAX) {
          for (const [key, exp] of this.favoritePoolBroadcasts) {
            if (exp <= nowMs) this.favoritePoolBroadcasts.delete(key);
          }
          if (this.favoritePoolBroadcasts.size >= FAVORITE_BROADCAST_CACHE_MAX) {
            const oldest = this.favoritePoolBroadcasts.keys().next().value;
            if (oldest !== undefined) this.favoritePoolBroadcasts.delete(oldest);
          }
        }
        this.favoritePoolBroadcasts.set(order.id, untilMs);
        await this.pushPoolToEligibleUsers(order, { includeUserIds: favorites, favoritePriority: true }, now);
        return;
      }

      // Public broadcast: atomically claim `poolBroadcastAt` so neither `setPool` toggles nor multiple API instances duplicate it.
      const claimed = await this.prisma.order.updateMany({
        where: { id: order.id, status: 'OPEN', inPool: true, poolBroadcastAt: null },
        data: { poolBroadcastAt: now },
      });
      if (claimed.count === 0) return;

      await this.pushPoolToEligibleUsers(
        order,
        { excludeUserIds: favorites, favoritePriority: false },
        now,
      );
    } catch (error) {
      this.logger.warn(`Pool order push for ${order.id} failed: ${(error as Error).message}`);
    }
  }

  private async pushPoolToEligibleUsers(
    order: PoolPushOrder,
    filter: { includeUserIds?: string[]; excludeUserIds?: string[]; favoritePriority: boolean },
    now: Date,
  ) {
    const excluded = new Set([order.dispatcherId, ...(filter.excludeUserIds ?? [])]);
    const allowedIds = filter.includeUserIds?.filter((id) => !excluded.has(id));
    if (allowedIds && allowedIds.length === 0) return;

    const tokens = await this.prisma.devicePushToken.findMany({
      where: {
        ...(allowedIds ? { userId: { in: allowedIds } } : { userId: { notIn: [...excluded] } }),
        session: { revokedAt: null, expiresAt: { gt: now } },
        user: {
          suspendedAt: null,
          profile: { isNot: null },
          NOT: { notificationsOff: { has: 'POOL' } },
        },
      },
      select: { id: true, platform: true, token: true, user: { select: { locale: true } } },
    });
    if (tokens.length === 0) return;

    const byLocale = new Map<string, PushContent>();
    const contentFor = (locale: string) => {
      let cached = byLocale.get(locale);
      if (!cached) {
        cached = buildPoolOrderPush(order, locale, filter.favoritePriority);
        byLocale.set(locale, cached);
      }
      return cached;
    };

    await this.deliverToTokens(
      tokens.map((row) => ({
        id: row.id,
        platform: row.platform,
        token: row.token,
        content: contentFor(row.user.locale),
      })),
    );
  }

  private async deliverToTokens(
    deliveries: { id: string; platform: 'IOS' | 'ANDROID'; token: string; content: PushContent }[],
  ) {
    if (deliveries.length === 0) return;
    const staleIds: string[] = [];
    let cursor = 0;
    const workerCount = Math.min(PUSH_CONCURRENCY, deliveries.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        for (;;) {
          const index = cursor;
          cursor += 1;
          if (index >= deliveries.length) break;
          const item = deliveries[index];
          const outcome = await this.sender.send({ platform: item.platform, token: item.token }, item.content);
          if (outcome === 'unregistered') staleIds.push(item.id);
        }
      }),
    );
    if (staleIds.length > 0) {
      await this.prisma.devicePushToken.deleteMany({ where: { id: { in: staleIds } } }).catch(() => undefined);
    }
  }
}
