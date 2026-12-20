import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  DEAL_CLASH_HOURS,
  PROFILE_PHOTO_MAX,
  PROFILE_PHOTO_MAX_BYTES,
  formatPassengerPhone,
  normalizePublicLocale,
  plateRegions,
  splitPassengerPhone,
  type BookingCreate,
  type BookingDecline,
  type BookingQuote,
  type ProfilePageUpdate,
} from '@masterdriver/shared';
import { Prisma, type BookingStatus } from '../../generated/prisma';
import { APP_CONFIG, type AppConfig } from '../config';
import { assertNotBot, createWindowLimiter, MAX_BOOKING_ADVANCE_DAYS } from '../common/anti-abuse';
import { randomCode } from '../common/crypto';
import { apiError } from '../common/errors';
import { readLimits } from '../common/limits';
import { ACTIVE } from '../deals/deal-hold';
import { MasterBoxCustomers } from '../masterbox/masterbox-customers';
import { NotificationsService } from '../notifications/notifications.service';
import { telemetry } from '../observability/telemetry';
import { phonesOf } from '../orders/order-view';
import { PrismaService } from '../prisma.service';
import { profileShareText } from './profile-share-text';
import { MEDIA_STORAGE, type MediaStorage } from '../storage/media-storage';
import { sniffMedia } from '../support/media-file';

const PAGE_CODE_LENGTH = 8;
const BOOKING_CODE_LENGTH = 16;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const DUPLICATE_BOOKING_WINDOW_MS = 5 * MINUTE_MS;
const CROSS_DRIVER_WINDOW_MS = 10 * MINUTE_MS;
const PUSH_COALESCE_WINDOW_MS = 5 * MINUTE_MS;
const LIST_LIMIT = 100;
const allowProfileBookingBurst = createWindowLimiter(10, MINUTE_MS);
const allowProfilePageBurst = createWindowLimiter(20, MINUTE_MS);
/** A request stays open to the passenger's and the driver's actions in these states. */
const OPEN: BookingStatus[] = ['PENDING', 'QUOTED', 'ACCEPTED'];
const DEFAULT_PASSENGER_HISTORY = { completedTrips: 0, cancelledBookings: 0, blocked: false };

const pageInclude = {
  photos: { orderBy: { createdAt: 'asc' } },
  user: {
    select: {
      countryCode: true,
      phone: true,
      profile: {
        select: { name: true, vehicleType: true, seats: true, color: true, plateType: true, hkMacauPhone: true, mainlandPhone: true, hkPlate: true, macauPlate: true, mainlandPlate: true },
      },
    },
  },
} satisfies Prisma.ProfilePageInclude;
type PageRow = Prisma.ProfilePageGetPayload<{ include: typeof pageInclude }>;
const bookingInclude = {
  order: { select: { id: true, confirmCode: true } },
  // 特價車: the deal the request was sent from, at its price.
  deal: { select: { id: true, code: true, deletedAt: true } },
} satisfies Prisma.BookingRequestInclude;
type BookingRow = Prisma.BookingRequestGetPayload<{ include: typeof bookingInclude }>;

const money = (minor: number | null, currency: string) => (minor === null ? null : { amount: minor / 100, currency });

/**
 * 名片頁: a driver's own public page, and the booking requests passengers
 * send from it. The platform shows the page to whoever has its link, and
 * passes requests and answers between the two; the price and the trip are
 * theirs to agree.
 */
@Injectable()
export class ProfilePagesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(MasterBoxCustomers) private readonly masterbox: MasterBoxCustomers,
  ) {}

  // ------------------------------------------------------------ the owner

  /** The user's page, made (unpublished) the first time they open the editor. */
  async mine(userId: string) {
    return this.ownerView(await this.findOrCreate(userId));
  }

  async update(userId: string, input: ProfilePageUpdate) {
    const page = await this.findOrCreate(userId);
    if (input.published && !page.user.profile) {
      throw apiError(HttpStatus.CONFLICT, 'PROFILE_REQUIRED', 'Fill in your driver details before publishing the page');
    }
    if (input.published && page.blockedAt) {
      throw apiError(HttpStatus.CONFLICT, 'PROFILE_PAGE_BLOCKED', 'The platform took this page down; contact support');
    }
    const updated = await this.prisma.profilePage.update({ where: { id: page.id }, data: input, include: pageInclude });
    // 名片連結 in MasterBox follows whether passengers can open the page.
    if (updated.published !== page.published) this.masterbox.sync(userId);
    return this.ownerView(updated);
  }

  /** A vehicle photo: a real picture, within the size limit, at most a few per page. */
  async addPhoto(userId: string, bytes: Buffer) {
    const page = await this.findOrCreate(userId);
    const type = sniffMedia(bytes);
    if (!type || type.kind !== 'IMAGE') throw apiError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'PHOTO_TYPE', 'Only PNG, JPEG and WebP pictures are accepted');
    if (bytes.length > PROFILE_PHOTO_MAX_BYTES) throw apiError(HttpStatus.PAYLOAD_TOO_LARGE, 'PHOTO_TOO_LARGE', 'The picture is too large');
    if (!this.storage.available) throw apiError(HttpStatus.SERVICE_UNAVAILABLE, 'SUPPORT_MEDIA_UNAVAILABLE', 'Media storage is not configured');
    if (page.photos.length >= PROFILE_PHOTO_MAX) throw apiError(HttpStatus.CONFLICT, 'PHOTO_LIMIT', `At most ${PROFILE_PHOTO_MAX} photos`);

    const id = randomCode(24);
    const storageKey = `profile/${page.id}/${id}.${type.extension}`;
    await this.storage.put(storageKey, bytes, type.mime);
    try {
      await this.prisma.profilePhoto.create({ data: { id, pageId: page.id, storageKey, mimeType: type.mime, sizeBytes: bytes.length } });
    } catch (error) {
      await this.storage.remove(storageKey).catch(() => undefined);
      throw error;
    }
    return this.mine(userId);
  }

  async removePhoto(userId: string, photoId: string) {
    const photo = await this.prisma.profilePhoto.findFirst({ where: { id: photoId, page: { userId } } });
    if (!photo) throw apiError(HttpStatus.NOT_FOUND, 'PHOTO_NOT_FOUND', 'Photo not found');
    await this.prisma.profilePhoto.delete({ where: { id: photo.id } });
    await this.storage.remove(photo.storageKey);
    return this.mine(userId);
  }

  /** The owner previews their own photos before publishing; everyone else needs the page to be published. */
  async photo(code: string, photoId: string, viewerId?: string) {
    const photo = await this.prisma.profilePhoto.findFirst({
      where: {
        id: photoId,
        page: { code, OR: [{ published: true, blockedAt: null }, ...(viewerId ? [{ userId: viewerId }] : [])] },
      },
      select: { mimeType: true, storageKey: true, page: { select: { published: true, blockedAt: true } } },
    });
    const bytes = photo ? await this.storage.read(photo.storageKey) : null;
    if (!photo || !bytes) throw apiError(HttpStatus.NOT_FOUND, 'PHOTO_NOT_FOUND', 'Photo not found');
    return { mime: photo.mimeType, bytes, isPublic: photo.page.published && photo.page.blockedAt === null };
  }

  /**
   * A vehicle photo for a passenger's confirmation link: of a driver who has that order, or a
   * leg of its trip, and only while that leg is on. The page need not be published.
   */
  async passengerPhoto(confirmCode: string, photoId: string) {
    const order = await this.prisma.order.findUnique({
      where: { confirmCode },
      select: {
        status: true,
        claimedById: true,
        journeyHead: { select: { journeyLegs: { select: { status: true, claimedById: true } } } },
      },
    });
    const drivers = (order?.journeyHead?.journeyLegs ?? (order ? [order] : []))
      .filter((leg) => leg.status === 'ASSIGNED' || leg.status === 'COMPLETED')
      .map((leg) => leg.claimedById)
      .filter((id): id is string => id !== null);
    const photo = drivers.length
      ? await this.prisma.profilePhoto.findFirst({ where: { id: photoId, page: { userId: { in: drivers }, blockedAt: null } } })
      : null;
    const bytes = photo ? await this.storage.read(photo.storageKey) : null;
    if (!photo || !bytes) throw apiError(HttpStatus.NOT_FOUND, 'PHOTO_NOT_FOUND', 'Photo not found');
    return { mime: photo.mimeType, bytes };
  }

  /** The user's page, made (unpublished) if they have none: 特價車 bookings are kept under it. */
  async ensurePage(userId: string) {
    const page = await this.findOrCreate(userId);
    return { id: page.id, code: page.code };
  }

  // ------------------------------------------------- the platform's staff

  /**
   * 下架 after a complaint: the page stops being public and its owner cannot publish it again
   * until staff restore it. Restoring leaves it unpublished; the owner publishes it themselves.
   */
  async staffBlock(userId: string, reason: string, now = new Date()) {
    const blocked = await this.prisma.profilePage.updateMany({
      where: { userId, blockedAt: null },
      data: { published: false, blockedAt: now, blockedReason: reason },
    });
    if (blocked.count === 0) throw apiError(HttpStatus.CONFLICT, 'PROFILE_PAGE_NOT_BLOCKABLE', 'No page, or it is already taken down');
    this.masterbox.sync(userId);
  }

  async staffRestore(userId: string) {
    const restored = await this.prisma.profilePage.updateMany({ where: { userId, blockedAt: { not: null } }, data: { blockedAt: null, blockedReason: null } });
    if (restored.count === 0) throw apiError(HttpStatus.CONFLICT, 'PROFILE_PAGE_NOT_BLOCKED', 'The page is not taken down');
  }

  /** Any photo of the user's page, whether published or not, for staff looking into a complaint. */
  async staffPhoto(userId: string, photoId: string) {
    const photo = await this.prisma.profilePhoto.findFirst({ where: { id: photoId, page: { userId } } });
    const bytes = photo ? await this.storage.read(photo.storageKey) : null;
    if (!photo || !bytes) throw apiError(HttpStatus.NOT_FOUND, 'PHOTO_NOT_FOUND', 'Photo not found');
    return { mime: photo.mimeType, bytes };
  }

  async staffRemovePhoto(userId: string, photoId: string) {
    await this.removePhoto(userId, photoId);
  }

  // ----------------------------------------------------------- the public

  async publicPage(code: string, viewerId?: string) {
    const page = await this.prisma.profilePage.findUnique({ where: { code }, include: pageInclude });
    if (!page || (!page.published && page.userId !== viewerId)) throw this.pageNotFound();
    const view = await this.view(page);
    // A page from when several photos were allowed shows its newest; the owner removes the rest in their settings.
    return {
      ...view,
      photos: view.photos.slice(-PROFILE_PHOTO_MAX),
      openDeals: await this.openDealsFor(page.userId),
      published: page.published,
      acceptingBookings: page.acceptingBookings,
      mine: page.userId === viewerId,
    };
  }

  async createBooking(code: string, input: BookingCreate, ip: string | undefined, now = new Date()) {
    const page = await this.prisma.profilePage.findUnique({
      where: { code },
      select: { id: true, userId: true, published: true, acceptingBookings: true },
    });
    if (!page?.published) throw this.pageNotFound();
    if (!page.acceptingBookings) {
      throw apiError(HttpStatus.CONFLICT, 'BOOKING_PAUSED', 'This driver is not accepting online bookings right now');
    }
    assertNotBot(input);
    const pickupAt = new Date(input.pickupAt);
    if (pickupAt <= now) throw apiError(HttpStatus.BAD_REQUEST, 'BOOKING_IN_THE_PAST', 'Choose a time in the future');
    if (pickupAt.getTime() > now.getTime() + MAX_BOOKING_ADVANCE_DAYS * DAY_MS) {
      throw apiError(HttpStatus.BAD_REQUEST, 'BOOKING_TOO_FAR', 'Choose a date within 180 days');
    }

    // 司機私人封鎖名單（覆蓋名片頁、特價車、拼車）。
    const blocked = await this.prisma.driverBlockedPassenger.findUnique({
      where: { ownerId_passengerContact: { ownerId: page.userId, passengerContact: input.passengerContact } },
      select: { id: true },
    });
    if (blocked) {
      throw apiError(HttpStatus.FORBIDDEN, 'PASSENGER_BLOCKED', 'This phone number cannot send bookings to this driver');
    }

    // 短期重複提交攔截：只回 409，絕不回傳原本的預約連結 code。
    const duplicate = await this.prisma.bookingRequest.count({
      where: {
        pageId: page.id,
        dealId: null,
        spamAt: null,
        passengerContact: input.passengerContact,
        OR: [
          {
            origin: input.origin,
            destination: input.destination,
            createdAt: { gte: new Date(now.getTime() - DUPLICATE_BOOKING_WINDOW_MS) },
          },
          {
            status: 'PENDING',
            pickupAt: {
              gte: new Date(pickupAt.getTime() - 12 * 60 * MINUTE_MS),
              lte: new Date(pickupAt.getTime() + 12 * 60 * MINUTE_MS),
            },
            origin: input.origin,
            destination: input.destination,
          },
        ],
      },
    });
    if (duplicate > 0) {
      throw apiError(HttpStatus.CONFLICT, 'BOOKING_DUPLICATE', 'A matching booking request was already sent');
    }

    // 突發流量保護（記憶體視窗）。
    if ((ip && !allowProfileBookingBurst(`bk-ip:${ip}`, now.getTime())) || !allowProfilePageBurst(`bk-pg:${page.id}`, now.getTime())) {
      throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'BOOKING_LIMIT', 'Too many booking requests right now');
    }

    const limits = await readLimits(this.prisma);
    const since = new Date(now.getTime() - DAY_MS);
    const crossSince = new Date(now.getTime() - CROSS_DRIVER_WINDOW_MS);
    // 名片頁 requests only: 特價車 bookings have limits of their own (2026-10-22).
    // 垃圾單 (spamAt != null) 不計入司機當日配額。
    const [pendingOnPage, onPage, fromPhoneOnPage, fromPhoneAll, fromAddress, crossPhoneRows, crossIpRows] = await Promise.all([
      this.prisma.bookingRequest.count({ where: { dealId: null, pageId: page.id, status: 'PENDING', spamAt: null } }),
      this.prisma.bookingRequest.count({ where: { dealId: null, pageId: page.id, spamAt: null, createdAt: { gte: since } } }),
      this.prisma.bookingRequest.count({
        where: { dealId: null, pageId: page.id, passengerContact: input.passengerContact, spamAt: null, createdAt: { gte: since } },
      }),
      this.prisma.bookingRequest.count({
        where: { dealId: null, passengerContact: input.passengerContact, spamAt: null, createdAt: { gte: since } },
      }),
      ip ? this.prisma.bookingRequest.count({ where: { dealId: null, ip, spamAt: null, createdAt: { gte: since } } }) : 0,
      limits.crossDriverPagesPerPhone > 0
        ? this.prisma.bookingRequest.findMany({
            where: { dealId: null, pageId: { not: page.id }, passengerContact: input.passengerContact, spamAt: null, createdAt: { gte: crossSince } },
            select: { pageId: true },
            distinct: ['pageId'],
          })
        : [],
      ip && limits.crossDriverPagesPerIp > 0
        ? this.prisma.bookingRequest.findMany({
            where: { dealId: null, pageId: { not: page.id }, ip, spamAt: null, createdAt: { gte: crossSince } },
            select: { pageId: true },
            distinct: ['pageId'],
          })
        : [],
    ]);
    if (pendingOnPage >= limits.bookingPendingPerPage || onPage >= limits.bookingPerPagePerDay) {
      throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'BOOKING_PAGE_FULL', 'This page has received its bookings for today');
    }
    if (fromPhoneOnPage >= limits.bookingPerPhonePerPagePerDay || fromPhoneAll >= limits.bookingPerPhonePerDay) {
      throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'BOOKING_PHONE_LIMIT', 'This phone has sent too many booking requests today');
    }
    if (fromAddress >= limits.bookingPerIpPerDay) {
      throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'BOOKING_LIMIT', 'Too many booking requests from this address today');
    }
    if (limits.crossDriverPagesPerPhone > 0 && crossPhoneRows.length >= limits.crossDriverPagesPerPhone) {
      throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'BOOKING_CROSS_DRIVER_LIMIT', 'Too many booking requests sent to different drivers recently');
    }
    if (limits.crossDriverPagesPerIp > 0 && crossIpRows.length >= limits.crossDriverPagesPerIp) {
      throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'BOOKING_LIMIT', 'Too many booking requests from this address recently');
    }

    const booking = await this.prisma.bookingRequest.create({
      data: {
        pageId: page.id,
        code: randomCode(BOOKING_CODE_LENGTH),
        pickupAt,
        origin: input.origin,
        destination: input.destination,
        passengers: input.passengers,
        luggage: input.luggage,
        transfer: input.transfer,
        // 往返: the way back is after the way there (checked by the schema), so in the future too.
        roundTrip: input.roundTrip,
        returnPickupAt: input.returnPickupAt ? new Date(input.returnPickupAt) : null,
        returnOrigin: input.returnOrigin ?? null,
        returnDestination: input.returnDestination ?? null,
        passengerName: input.passengerName,
        passengerContact: input.passengerContact,
        passengerWechat: input.passengerWechat ?? null,
        notes: input.notes,
        source: input.source,
        locale: input.locale ?? 'zh-Hant',
        ip: ip ?? null,
        createdAt: now,
      },
      select: { id: true, code: true, origin: true, destination: true, pickupAt: true, locale: true },
    });

    // 陌生新客 5 分鐘推播合併：站內鈴鐺照常記錄，避免灌單轟炸司機手機。
    const [knownTrips, recentBookingAlerts] = await Promise.all([
      this.prisma.order.count({ where: { dispatcherId: page.userId, passengerContact: input.passengerContact, status: { not: 'CANCELLED' } } }),
      this.prisma.notification.count({
        where: { userId: page.userId, kind: 'BOOKING_NEW', createdAt: { gte: new Date(now.getTime() - PUSH_COALESCE_WINDOW_MS) } },
      }),
    ]);
    await this.notifications.send(
      { userId: page.userId, kind: 'BOOKING_NEW', group: 'BOOKINGS', booking, skipPush: knownTrips === 0 && recentBookingAlerts > 0 },
      now,
    );
    telemetry.domain('booking.create');
    const langQuery = booking.locale && booking.locale !== 'zh-Hant' ? `?lang=${booking.locale}` : '';
    return { code: booking.code, url: `${this.config.publicBaseUrl}/b/${booking.code}${langQuery}` };
  }

  /** What the passenger sees behind their own link: the request, the driver's answer, and where to go next. */
  async passengerBooking(code: string) {
    const booking = await this.prisma.bookingRequest.findUnique({
      where: { code },
      include: { ...bookingInclude, page: { include: pageInclude } },
    });
    if (!booking) throw this.bookingNotFound();
    const locale = normalizePublicLocale(booking.locale) ?? 'zh-Hant';
    const langQuery = locale !== 'zh-Hant' ? `?lang=${locale}` : '';
    return {
      ...this.bookingFields(booking),
      driverName: booking.page.user.profile?.name ?? null,
      driverEnName: booking.page.enName || null,
      pageCode: booking.page.published ? booking.page.code : null,
      // Once it is an order, the passenger continues on that order's confirmation page.
      confirmUrl: booking.order ? `/c/${booking.order.confirmCode}${langQuery}` : null,
    };
  }

  async passengerAccept(code: string) {
    return this.passengerMove(code, ['QUOTED'], 'ACCEPTED');
  }

  async passengerCancel(code: string) {
    return this.passengerMove(code, OPEN, 'CANCELLED');
  }

  // ------------------------------------------------- the driver's bookings

  /**
   * What waits on the driver: 名片頁 requests not yet opened (count), and every 特價車 booking still
   * to be made into an order or declined, opened or not (deals), answered from 特價車 rather than
   * 等我報價 (2026-10-22).
   */
  async unread(userId: string) {
    const [count, deals] = await Promise.all([
      this.prisma.bookingRequest.count({ where: { page: { userId }, dealId: null, driverUnread: true } }),
      this.prisma.bookingRequest.count({ where: { page: { userId }, dealId: { not: null }, status: { in: ['PENDING', 'ACCEPTED'] } } }),
    ]);
    return { count, deals };
  }

  /** 等我報價: requests from the 名片頁; 特價車 bookings are listed under their deal. */
  async bookings(userId: string) {
    const rows = await this.prisma.bookingRequest.findMany({
      where: { page: { userId }, dealId: null },
      orderBy: { createdAt: 'desc' },
      take: LIST_LIMIT,
      include: bookingInclude,
    });
    const histories = await this.passengerHistories(
      userId,
      rows.map((row) => row.passengerContact),
    );
    return rows.map((row) => this.driverView(row, histories.get(row.passengerContact) ?? DEFAULT_PASSENGER_HISTORY));
  }

  /** Opening a request marks it read. While it is open, it says what of the driver's is close in time. */
  async booking(userId: string, id: string) {
    const row = await this.ownBooking(userId, id);
    if (row.driverUnread) await this.prisma.bookingRequest.update({ where: { id }, data: { driverUnread: false } });
    const histories = await this.passengerHistories(userId, [row.passengerContact]);
    return {
      ...this.driverView({ ...row, driverUnread: false }, histories.get(row.passengerContact) ?? DEFAULT_PASSENGER_HISTORY),
      nearby: OPEN.includes(row.status) ? await this.nearby(userId, row) : [],
    };
  }

  /**
   * 時間相近 (2026-10-22): the driver's own trips, and the 特價車 bookings still waiting on them,
   * within DEAL_CLASH_HOURS of this request. One car may not make both; the driver decides.
   */
  private async nearby(userId: string, row: { id: string; pickupAt: Date }) {
    const span = DEAL_CLASH_HOURS * 60 * 60 * 1000;
    const pickupAt = { gte: new Date(row.pickupAt.getTime() - span), lte: new Date(row.pickupAt.getTime() + span) };
    const [orders, bookings] = await Promise.all([
      this.prisma.order.findMany({
        where: { claimedById: userId, status: 'ASSIGNED', pickupAt },
        select: { id: true, pickupAt: true, origin: true, destination: true },
        orderBy: { pickupAt: 'asc' },
        take: 5,
      }),
      this.prisma.bookingRequest.findMany({
        where: { id: { not: row.id }, page: { userId }, dealId: { not: null }, status: { in: ['PENDING', 'ACCEPTED'] }, pickupAt },
        select: { id: true, pickupAt: true, origin: true, destination: true, passengerName: true },
        orderBy: { pickupAt: 'asc' },
        take: 5,
      }),
    ]);
    return [
      ...orders.map((order) => ({ kind: 'ORDER' as const, id: order.id, pickupAt: order.pickupAt.toISOString(), origin: order.origin, destination: order.destination, passengerName: null })),
      ...bookings.map((booking) => ({ kind: 'BOOKING' as const, ...booking, pickupAt: booking.pickupAt.toISOString() })),
    ].sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
  }

  /**
   * A quote can be sent again with another price until the passenger agrees to one; after that
   * the agreed price stands (2026-10-14).
   */
  async quote(userId: string, id: string, input: BookingQuote, now = new Date()) {
    if ((await this.ownBooking(userId, id)).dealId) {
      throw apiError(HttpStatus.CONFLICT, 'DEAL_PRICE_FIXED', 'A 特價車 booking is at the deal price');
    }
    return this.driverMove(userId, id, ['PENDING', 'QUOTED'], {
      status: 'QUOTED',
      quoteMinor: Math.round(input.amount * 100),
      quoteCurrency: input.currency,
      quoteTags: input.tags ?? [],
      quoteNote: input.note ?? null,
      quotedAt: now,
    });
  }

  async decline(userId: string, id: string, input: Partial<BookingDecline> = {}, now = new Date()) {
    const existing = await this.ownBooking(userId, id);
    const result = await this.driverMove(userId, id, OPEN, {
      status: 'DECLINED',
      ...(input.spam ? { spamAt: now } : {}),
    });
    if (input.blockPassenger) {
      const parts = splitPassengerPhone(existing.passengerContact);
      if (parts) {
        const normalized = formatPassengerPhone(parts.countryCode, parts.phone);
        await this.prisma.driverBlockedPassenger.upsert({
          where: { ownerId_passengerContact: { ownerId: userId, passengerContact: normalized } },
          update: {},
          create: { ownerId: userId, passengerContact: normalized, createdAt: now },
        });
      }
    }
    return input.blockPassenger ? this.booking(userId, id) : result;
  }

  // ------------------------------------------------ driver's blocked phones

  async blockedPassengers(userId: string) {
    const rows = await this.prisma.driverBlockedPassenger.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, passengerContact: true, createdAt: true },
    });
    return rows.map((row) => ({
      id: row.id,
      passengerContact: row.passengerContact,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async blockPassenger(userId: string, passengerContact: string, now = new Date()) {
    const row = await this.prisma.driverBlockedPassenger.upsert({
      where: { ownerId_passengerContact: { ownerId: userId, passengerContact } },
      update: {},
      create: { ownerId: userId, passengerContact, createdAt: now },
      select: { id: true, passengerContact: true, createdAt: true },
    });
    return {
      id: row.id,
      passengerContact: row.passengerContact,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async unblockPassenger(userId: string, id: string) {
    const deleted = await this.prisma.driverBlockedPassenger.deleteMany({ where: { id, ownerId: userId } });
    if (deleted.count === 0) throw apiError(HttpStatus.NOT_FOUND, 'BLOCKED_PASSENGER_NOT_FOUND', 'Blocked phone not found');
    return { deleted: true };
  }

  // --------------------------------------------------------------- internals

  private async findOrCreate(userId: string): Promise<PageRow> {
    const found = await this.prisma.profilePage.findUnique({ where: { userId }, include: pageInclude });
    if (found) return found;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.prisma.profilePage.create({ data: { userId, code: randomCode(PAGE_CODE_LENGTH) }, include: pageInclude });
      } catch (error) {
        const duplicate = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
        if (!duplicate || attempt >= 2) throw error;
        // Either the code collided, or the page was made by a request that arrived at the same time.
        const made = await this.prisma.profilePage.findUnique({ where: { userId }, include: pageInclude });
        if (made) return made;
      }
    }
  }

  /** Trips this driver took and finished in the tool; it cannot be typed in. */
  private completedTrips(userId: string) {
    return this.prisma.order.count({ where: { claimedById: userId, status: 'COMPLETED' } });
  }

  /** This driver's own open, unexpired, not-full special deals (at most 5). */
  private async openDealsFor(userId: string, now = new Date()) {
    const rows = await this.prisma.deal.findMany({
      where: { driverId: userId, status: 'OPEN', deletedAt: null },
      orderBy: { pickupAt: 'asc' },
      take: 12,
      select: {
        code: true,
        status: true,
        pickupAt: true,
        pickupUntil: true,
        origin: true,
        destination: true,
        priceMinor: true,
        currency: true,
        originalPriceMinor: true,
        maxPassengers: true,
        maxLuggage: true,
        maxBookings: true,
        autoAccept: true,
        bookings: { where: { status: { in: ACTIVE } }, select: { id: true } },
      },
    });
    return rows
      .filter((deal) => (deal.pickupUntil ?? deal.pickupAt) > now && (deal.maxBookings === null || deal.bookings.length < deal.maxBookings))
      .slice(0, 5)
      .map((deal) => ({
        code: deal.code,
        pickupAt: deal.pickupAt.toISOString(),
        pickupUntil: deal.pickupUntil?.toISOString() ?? null,
        origin: deal.origin,
        destination: deal.destination,
        price: money(deal.priceMinor, deal.currency),
        originalPrice: money(deal.originalPriceMinor, deal.currency),
        maxPassengers: deal.maxPassengers,
        maxLuggage: deal.maxLuggage,
        autoAccept: deal.autoAccept,
      }));
  }

  private async view(page: PageRow) {
    const profile = page.user.profile;
    return {
      code: page.code,
      name: profile?.name ?? null,
      vehicleType: profile?.vehicleType ?? null,
      seats: profile?.seats ?? null,
      color: profile?.color ?? null,
      plateType: profile?.plateType ?? null,
      // Where their plates are from (「香港」「粵Z」), never the numbers.
      plateRegions: profile ? plateRegions(profile) : [],
      intro: page.intro,
      enName: page.enName,
      enIntro: page.enIntro,
      routes: page.routes,
      languages: page.languages,
      regions: page.regions,
      // The driver's numbers on both sides of the border, so a passenger can call from either.
      phones: phonesOf(page.user),
      wechatId: page.wechatId || null,
      whatsapp: page.whatsapp || null,
      photos: page.photos.map((photo) => ({ id: photo.id, url: `/api/public/profiles/${page.code}/photos/${photo.id}` })),
      completedTrips: await this.completedTrips(page.userId),
    };
  }

  /** The address passengers open a 名片頁 at: what the driver shares, and what the admin opens. */
  pageUrl(code: string): string {
    return `${this.config.publicBaseUrl}/p/${code}`;
  }

  private async ownerView(page: PageRow) {
    const view = await this.view(page);
    const url = this.pageUrl(page.code);
    return {
      ...view,
      published: page.published,
      acceptingBookings: page.acceptingBookings,
      searchable: page.searchable,
      /** 下架 by the platform after a complaint, with the reason the owner is shown. */
      blocked: page.blockedAt ? { at: page.blockedAt.toISOString(), reason: page.blockedReason ?? '' } : null,
      hasDriverProfile: Boolean(page.user.profile),
      url,
      /** What the driver pastes to share the page: a few lines about them, then the link. */
      shareText: profileShareText(view, url),
      /** Per-language share payloads so the driver can send a tailored link to each client. */
      shareByLocale: {
        'zh-Hant': { url: `${url}?lang=zh-Hant`, text: profileShareText(view, `${url}?lang=zh-Hant`, 'zh-Hant') },
        'zh-Hans': { url: `${url}?lang=zh-Hans`, text: profileShareText(view, `${url}?lang=zh-Hans`, 'zh-Hans') },
        en: { url: `${url}?lang=en`, text: profileShareText(view, `${url}?lang=en`, 'en') },
      },
      photoLimit: PROFILE_PHOTO_MAX,
      photosAvailable: this.storage.available,
    };
  }

  private bookingFields(row: Omit<BookingRow, 'order'>) {
    return {
      code: row.code,
      /** 特價車: sent from that deal at its price, which the driver cannot change. */
      // 刪除 by the driver: still a 特價車 booking, with no deal page to go back to.
      deal: row.deal ? { id: row.deal.id, code: row.deal.code, deleted: Boolean(row.deal.deletedAt) } : null,
      status: row.status,
      pickupAt: row.pickupAt.toISOString(),
      origin: row.origin,
      destination: row.destination,
      passengers: row.passengers,
      luggage: row.luggage,
      transfer: row.transfer,
      roundTrip: row.roundTrip,
      returnPickupAt: row.returnPickupAt?.toISOString() ?? null,
      /** 往返: null means the way there reversed. */
      returnOrigin: row.returnOrigin,
      returnDestination: row.returnDestination,
      passengerName: row.passengerName,
      passengerContact: row.passengerContact,
      passengerWechat: row.passengerWechat,
      notes: row.notes,
      quote: money(row.quoteMinor, row.quoteCurrency),
      quoteTags: row.quoteTags,
      quoteNote: row.quoteNote,
      locale: normalizePublicLocale(row.locale) ?? 'zh-Hant',
      quotedAt: row.quotedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private driverView(row: BookingRow, passengerHistory = DEFAULT_PASSENGER_HISTORY) {
    return {
      id: row.id,
      ...this.bookingFields(row),
      unread: row.driverUnread,
      source: row.source,
      orderId: row.order?.id ?? null,
      spamAt: row.spamAt?.toISOString() ?? null,
      passengerHistory,
    };
  }

  /** Batch credit signals for the driver's inbox: trips taken, cancelled bookings, and block state. */
  private async passengerHistories(userId: string, rawContacts: string[]) {
    const contacts = [...new Set(rawContacts.filter(Boolean))];
    const map = new Map<string, { completedTrips: number; cancelledBookings: number; blocked: boolean }>();
    if (contacts.length === 0) return map;

    const [orders, seats, cancelledRows, blockedRows] = await Promise.all([
      this.prisma.order.findMany({
        where: { dispatcherId: userId, passengerContact: { in: contacts }, status: { not: 'CANCELLED' } },
        select: { id: true, journeyId: true, passengerContact: true },
      }),
      this.prisma.carpoolSeat.findMany({
        where: {
          passengerContact: { in: contacts },
          status: 'CONFIRMED',
          carpool: { driverId: userId, order: { dispatcherId: userId, status: { not: 'CANCELLED' } } },
        },
        select: { passengerContact: true, carpool: { select: { orderId: true } } },
      }),
      this.prisma.bookingRequest.findMany({
        where: { page: { userId }, dealId: null, passengerContact: { in: contacts }, status: 'CANCELLED' },
        select: { passengerContact: true },
      }),
      this.prisma.driverBlockedPassenger.findMany({
        where: { ownerId: userId, passengerContact: { in: contacts } },
        select: { passengerContact: true },
      }),
    ]);

    const tripSets = new Map<string, Set<string>>();
    const addTrip = (contact: string | null, tripId: string | null) => {
      if (!contact || !tripId) return;
      const set = tripSets.get(contact) ?? new Set<string>();
      set.add(tripId);
      tripSets.set(contact, set);
    };
    for (const order of orders) addTrip(order.passengerContact, order.journeyId ?? order.id);
    for (const seat of seats) addTrip(seat.passengerContact, seat.carpool.orderId);

    const cancelledCounts = new Map<string, number>();
    for (const row of cancelledRows) {
      cancelledCounts.set(row.passengerContact, (cancelledCounts.get(row.passengerContact) ?? 0) + 1);
    }
    const blockedSet = new Set(blockedRows.map((row) => row.passengerContact));

    for (const contact of contacts) {
      map.set(contact, {
        completedTrips: tripSets.get(contact)?.size ?? 0,
        cancelledBookings: cancelledCounts.get(contact) ?? 0,
        blocked: blockedSet.has(contact),
      });
    }
    return map;
  }

  private async ownBooking(userId: string, id: string) {
    const row = await this.prisma.bookingRequest.findFirst({
      where: { id, page: { userId } },
      include: bookingInclude,
    });
    if (!row) throw this.bookingNotFound();
    return row;
  }

  /** The status condition is the arbiter when the passenger and the driver act at the same moment. */
  private async driverMove(userId: string, id: string, from: BookingStatus[], data: Prisma.BookingRequestUncheckedUpdateManyInput) {
    const moved = await this.prisma.bookingRequest.updateMany({
      where: { id, page: { userId }, status: { in: from } },
      data: { ...data, driverUnread: false },
    });
    if (moved.count === 0) {
      await this.ownBooking(userId, id);
      throw this.closed();
    }
    return this.booking(userId, id);
  }

  private async passengerMove(code: string, from: BookingStatus[], status: BookingStatus) {
    const moved = await this.prisma.bookingRequest.updateMany({
      where: { code, status: { in: from } },
      // The driver has something new to look at.
      data: { status, driverUnread: true },
    });
    if (moved.count === 0) {
      if ((await this.prisma.bookingRequest.count({ where: { code } })) === 0) throw this.bookingNotFound();
      throw this.closed();
    }
    const booking = await this.prisma.bookingRequest.findUnique({
      where: { code },
      select: { id: true, origin: true, destination: true, pickupAt: true, page: { select: { userId: true } } },
    });
    if (booking) {
      await this.notifications.send({
        userId: booking.page.userId,
        kind: status === 'ACCEPTED' ? 'BOOKING_ACCEPTED' : 'BOOKING_CANCELLED',
        group: 'BOOKINGS',
        booking,
      });
    }
    return this.passengerBooking(code);
  }

  private pageNotFound() {
    return apiError(HttpStatus.NOT_FOUND, 'PROFILE_PAGE_NOT_FOUND', 'Page not found');
  }

  private bookingNotFound() {
    return apiError(HttpStatus.NOT_FOUND, 'BOOKING_NOT_FOUND', 'Booking request not found');
  }

  private closed() {
    return apiError(HttpStatus.CONFLICT, 'BOOKING_NOT_OPEN', 'The booking request is no longer open');
  }
}
