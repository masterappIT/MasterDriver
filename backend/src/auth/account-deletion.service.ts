import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { JourneyKind, Prisma } from '../../generated/prisma';
import { apiError } from '../common/errors';
import { MasterBoxCustomers } from '../masterbox/masterbox-customers';
import { PrismaService } from '../prisma.service';
import { MEDIA_STORAGE, type MediaStorage } from '../storage/media-storage';

export interface BlockingTrip {
  id: string;
  role: 'DISPATCHED' | 'CLAIMED' | 'CARPOOL';
  pickupAt: string;
  origin: string;
  destination: string;
  legIndex: number | null;
  journeyKind: JourneyKind | null;
  parties: number | null;
}

export interface DeletionPreview {
  dispatchedOrders: number;
  claimedOrdersKept: number;
  blocking: BlockingTrip[];
}

export interface DeletedAccountSummary {
  phone: string;
  name: string | null;
  dispatchedOrders: number;
  claimedOrdersKept: number;
}

/**
 * Shared row-locked account deletion used by both driver self-service (`DELETE /api/me`,
 * required by Apple Guideline 5.1.1(v) and Google Play) and staff deletion (`AdminDataService.deleteUser`).
 */
@Injectable()
export class AccountDeletionService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(MasterBoxCustomers) private readonly masterbox: MasterBoxCustomers,
  ) {}

  async preview(userId: string, now = new Date()): Promise<DeletionPreview> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw apiError(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'User not found');
    return this.deletionOf(this.prisma, userId, now);
  }

  async deleteAccount(
    userId: string,
    options?: {
      now?: Date;
      inTransaction?: (tx: Prisma.TransactionClient, summary: DeletedAccountSummary) => Promise<void>;
    },
  ) {
    const now = options?.now ?? new Date();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        code: true,
        countryCode: true,
        phone: true,
        profile: { select: { name: true } },
        profilePage: { select: { photos: { select: { storageKey: true } } } },
        supportConversation: { select: { media: { select: { storageKey: true } } } },
      },
    });
    if (!user) throw apiError(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'User not found');
    const before = await this.deletionOf(this.prisma, userId, now);
    if (before.blocking.length > 0) throw this.activeOrders(before.blocking);

    const files = [...(user.profilePage?.photos ?? []), ...(user.supportConversation?.media ?? [])];
    for (const file of files) await this.storage.remove(file.storageKey);

    const counts = await this.prisma.$transaction(
      async (tx) => {
        // Holds the user row: a claim of theirs still running waits, then fails on the missing user.
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
        // Holds their carpools too: a seat being taken waits, as it locks its carpool first.
        await tx.$queryRaw`SELECT "id" FROM "Carpool" WHERE "driverId" = ${userId} AND "status" IN ('OPEN', 'CLOSED') FOR UPDATE`;
        const current = await this.deletionOf(tx, userId, now);
        if (current.blocking.length > 0) throw this.activeOrders(current.blocking);
        const dispatched = (await tx.order.findMany({ where: { dispatcherId: userId }, select: { id: true } })).map((order) => order.id);
        await tx.notification.deleteMany({ where: { orderId: { in: dispatched } } });
        await tx.orderClaim.deleteMany({ where: { driverId: userId } });
        const kept = await tx.order.updateMany({ where: { claimedById: userId, dispatcherId: { not: userId } }, data: { claimedById: null } });
        // A claim that came in after the check moves its order out of this delete; then nothing is deleted.
        const removed = await tx.order.deleteMany({
          where: { id: { in: dispatched }, OR: [{ status: { not: 'ASSIGNED' } }, { claimedById: userId }] },
        });
        if (removed.count !== dispatched.length) throw this.activeOrders((await this.deletionOf(tx, userId, now)).blocking);
        // Expire live unused codes so pre-deletion OTPs cannot sign back in, while preserving
        // VerificationCode and SmsMessage rows for SMS cost/delivery stats, wait-time metrics, and rate limits.
        await tx.verificationCode.updateMany({
          where: { countryCode: user.countryCode, phone: user.phone, consumedAt: null, expiresAt: { gt: now } },
          data: { expiresAt: now },
        });
        await tx.user.delete({ where: { id: userId } });
        const summary: DeletedAccountSummary = {
          phone: `${user.countryCode} ${user.phone}`,
          name: user.profile?.name ?? null,
          dispatchedOrders: removed.count,
          claimedOrdersKept: kept.count,
        };
        if (options?.inTransaction) await options.inTransaction(tx, summary);
        return { dispatchedOrders: removed.count, claimedOrdersKept: kept.count };
      },
      { timeout: 30_000 },
    );

    const masterbox = await this.masterbox.remove(user.code);
    return { deleted: true, ...counts, masterbox };
  }

  async deletionOf(db: Prisma.TransactionClient, id: string, now = new Date()): Promise<DeletionPreview> {
    const [blocking, dispatched, claimedKept, carpools] = await Promise.all([
      db.order.findMany({
        where: {
          status: 'ASSIGNED',
          OR: [
            { dispatcherId: id, claimedById: { not: id } },
            { claimedById: id, dispatcherId: { not: id } },
          ],
        },
        orderBy: { pickupAt: 'asc' },
        select: { id: true, dispatcherId: true, pickupAt: true, origin: true, destination: true, legIndex: true, journeyKind: true },
      }),
      db.order.count({ where: { dispatcherId: id } }),
      db.order.count({ where: { claimedById: id, dispatcherId: { not: id } } }),
      db.carpool.findMany({
        where: {
          driverId: id,
          status: { in: ['OPEN', 'CLOSED'] },
          OR: [
            { status: 'OPEN', closesAt: { gt: now } },
            { seatsList: { some: { OR: [{ status: 'CONFIRMED' }, { status: 'PENDING', expiresAt: { gt: now } }] } } },
          ],
        },
        orderBy: { pickupAt: 'asc' },
        select: {
          id: true,
          pickupAt: true,
          origin: true,
          destination: true,
          seatsList: { where: { OR: [{ status: 'CONFIRMED' }, { status: 'PENDING', expiresAt: { gt: now } }] }, select: { id: true } },
        },
      }),
    ]);
    return {
      dispatchedOrders: dispatched,
      claimedOrdersKept: claimedKept,
      blocking: [
        ...blocking.map((order) => ({
          id: order.id,
          role: order.dispatcherId === id ? ('DISPATCHED' as const) : ('CLAIMED' as const),
          pickupAt: order.pickupAt.toISOString(),
          origin: order.origin,
          destination: order.destination,
          legIndex: order.legIndex,
          journeyKind: order.journeyKind,
          parties: null,
        })),
        ...carpools.map((carpool) => ({
          id: carpool.id,
          role: 'CARPOOL' as const,
          pickupAt: carpool.pickupAt.toISOString(),
          origin: carpool.origin,
          destination: carpool.destination,
          legIndex: null,
          journeyKind: null,
          parties: carpool.seatsList.length,
        })),
      ],
    };
  }

  private activeOrders(blocking: { id: string }[]) {
    return apiError(HttpStatus.CONFLICT, 'USER_HAS_ACTIVE_ORDERS', 'Trips with someone else are under way', { orders: blocking });
  }
}
