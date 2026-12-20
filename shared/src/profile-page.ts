import { z } from 'zod';
import { PUBLIC_LOCALES, QUOTE_TAG_KEYS } from './i18n-terms';
import { passengerPhoneSchema } from './schemas';

/** 名片頁 and booking requests. */
/** One vehicle photo per driver: the car the passenger looks for. */
export const PROFILE_PHOTO_MAX = 1;
export const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

const line = (max: number) => z.string().trim().min(1).max(max);
/**
 * 過濾純符號或單一重複字元的無意義地點（不禁止起終點相同，因為包鐘／往返可能同點）。
 * 去除空白與標點符號後至少保留 2 個文字或數字字元。
 */
export function isMeaningfulPlace(value: string): boolean {
  const compact = value.replace(/[\s\p{P}\p{S}]+/gu, '');
  return compact.length >= 2;
}
const placeLine = (max: number) => line(max).refine(isMeaningfulPlace, { message: 'INVALID_PLACE' });
const optionalPlaceLine = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value || undefined)
    .refine((value) => value === undefined || isMeaningfulPlace(value), { message: 'INVALID_PLACE' });
const list = (items: number, max: number) =>
  z
    .array(line(max))
    .max(items)
    .transform((values) => [...new Set(values)]);

export const profilePageUpdateSchema = z
  .object({
    published: z.boolean(),
    /** 接受線上預約: toggle the web booking form while keeping the page visible. */
    acceptingBookings: z.boolean(),
    /** 讓搜尋引擎找到我: index the published page (while the platform allows indexing). */
    searchable: z.boolean(),
    intro: z.string().trim().max(500),
    enName: z.string().trim().max(60),
    enIntro: z.string().trim().max(500),
    /** e.g. 「香港 ⇄ 深圳灣」; shown as written. */
    routes: list(8, 60),
    languages: list(6, 20),
    regions: list(8, 30),
    wechatId: z.string().trim().max(60),
    whatsapp: z.string().trim().max(30),
  })
  .partial()
  .refine((value) => Object.values(value).some((field) => field !== undefined), { message: 'NOTHING_TO_UPDATE' });
export type ProfilePageUpdate = z.infer<typeof profilePageUpdateSchema>;

/** What a passenger sends from a 名片頁; no account is involved. */
export const bookingCreateSchema = z.object({
  /** ISO 8601 date-time with offset. */
  pickupAt: z.string().datetime({ offset: true }),
  origin: placeLine(120),
  destination: placeLine(120),
  passengers: z.number().int().min(1).max(60),
  luggage: z.number().int().min(0).max(60).default(0),
  /** 接駁 (中途換車) rather than 直達; the passenger never names the 接駁位置, the driver does. */
  transfer: z.boolean().default(false),
  /** 往返 (there and back) rather than 直達; not together with 接駁. */
  roundTrip: z.boolean().default(false),
  /** 往返: when to be picked up for the way back, ISO 8601 with offset; after pickupAt. */
  returnPickupAt: z.string().datetime({ offset: true }).optional(),
  /** 往返: where the way back leaves from and goes to, when not the way there reversed (選填). */
  returnOrigin: optionalPlaceLine(120),
  returnDestination: optionalPlaceLine(120),
  /** How to address the passenger; asked for since 2026-10-14, so older requests may have none. */
  passengerName: line(40),
  /** A phone with its country code, as on an order (2026-10-14; older requests may hold any text). */
  passengerContact: passengerPhoneSchema,
  /** Optional, only the driver sees it. */
  passengerWechat: z
    .string()
    .trim()
    .max(60)
    .optional()
    .transform((value) => value || undefined),
  notes: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((value) => value || undefined),
  /** From ?from= on the page link, e.g. "xhs". */
  source: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{0,30}$/)
    .optional()
    .transform((value) => value || undefined),
  /** Language of the public page when the passenger submitted the request. */
  locale: z.enum(PUBLIC_LOCALES).default('zh-Hant'),
  /** Optional honeypot field (hidden from real users). */
  companyRef: z.string().max(200).optional(),
  /** Elapsed milliseconds since the public page opened (client performance.now()). */
  elapsedMs: z.number().int().min(0).max(86_400_000).optional(),
})
  .refine((value) => !(value.transfer && value.roundTrip), { message: 'ONE_JOURNEY_KIND', path: ['roundTrip'] })
  .refine((value) => !value.roundTrip || value.returnPickupAt !== undefined, {
    message: 'RETURN_TIME_REQUIRED',
    path: ['returnPickupAt'],
  })
  .refine(
    (value) => !value.roundTrip || !value.returnPickupAt || Date.parse(value.returnPickupAt) > Date.parse(value.pickupAt),
    { message: 'RETURN_BEFORE_PICKUP', path: ['returnPickupAt'] },
  )
  .transform((value) => (value.roundTrip ? value : { ...value, returnPickupAt: undefined, returnOrigin: undefined, returnDestination: undefined }));
export type BookingCreate = z.infer<typeof bookingCreateSchema>;

/** The driver's answer: a price, with an optional note about what it covers. */
export const bookingQuoteSchema = z.object({
  amount: z.number().min(0).max(1_000_000),
  currency: z.enum(['HKD', 'CNY', 'MOP']),
  tags: z
    .array(z.enum(QUOTE_TAG_KEYS))
    .max(QUOTE_TAG_KEYS.length)
    .optional()
    .transform((values) => (values ? [...new Set(values)] : undefined)),
  note: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((value) => value || undefined),
});
export type BookingQuote = z.infer<typeof bookingQuoteSchema>;

/** Optional body when declining a booking: mark as spam (keeps daily quota) and/or block the phone. */
export const bookingDeclineSchema = z.object({
  spam: z.boolean().default(false),
  blockPassenger: z.boolean().default(false),
});
export type BookingDecline = z.infer<typeof bookingDeclineSchema>;

/** Driver's private blocked passenger phone list. */
export const blockedPassengerCreateSchema = z.object({
  passengerContact: passengerPhoneSchema,
});
export type BlockedPassengerCreate = z.infer<typeof blockedPassengerCreateSchema>;
