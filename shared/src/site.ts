import { z } from 'zod';
import { ANNOUNCEMENT_INTERNAL_TARGETS, isValidAnnouncementTarget } from './announcement-targets';
import { APP_INTEREST_CHOICES, APP_INTEREST_NOTE_MAX, validAppInterest } from './app-interest';

export { ANNOUNCEMENT_INTERNAL_TARGETS, isValidAnnouncementTarget };

/** Empty, or an https:// URL. Anything else (javascript:, http:) is rejected. */
const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((value) => value === '' || /^https:\/\/[^\s]+$/i.test(value), { message: 'HTTPS_URL_REQUIRED' });

/** 頂部公告的級別：一般（藍，可關閉）、重要（金）、緊急（紅）。 */
export const ANNOUNCEMENT_LEVELS = ['INFO', 'IMPORTANT', 'URGENT'] as const;
export type AnnouncementLevel = (typeof ANNOUNCEMENT_LEVELS)[number];

export const announcementTargetSchema = z
  .string()
  .trim()
  .max(500)
  .refine(isValidAnnouncementTarget, { message: 'ANNOUNCEMENT_TARGET_INVALID' });

/** Site-verification tokens and analytics ids are plain identifiers, never markup. */
const token = z
  .string()
  .trim()
  .max(120)
  .regex(/^[A-Za-z0-9_\-=.]*$/, 'PLAIN_TOKEN_REQUIRED');

const text = (max: number) => z.string().trim().max(max);

export const appSettingUpdateSchema = z
  .object({
    upgradeUrl: httpsUrl,
    supportWechatId: text(60),
    supportWhatsapp: text(30),
    termsText: text(20_000),
    privacyText: text(20_000),
    announcementText: text(300),
    announcementEnabled: z.boolean(),
    announcementTarget: announcementTargetSchema,
    announcementTextHans: text(300),
    announcementLevel: z.enum(ANNOUNCEMENT_LEVELS),
    announcementOnWeb: z.boolean(),
    announcementOnIos: z.boolean(),
    announcementOnAndroid: z.boolean(),
    announcementOnHant: z.boolean(),
    announcementOnHans: z.boolean(),
  })
  .partial()
  .refine((value) => !(value.announcementOnWeb === false && value.announcementOnIos === false && value.announcementOnAndroid === false), {
    message: 'ANNOUNCEMENT_CLIENT_REQUIRED',
  })
  .refine((value) => !(value.announcementOnHant === false && value.announcementOnHans === false), {
    message: 'ANNOUNCEMENT_LANGUAGE_REQUIRED',
  });
export type AppSettingUpdate = z.infer<typeof appSettingUpdateSchema>;

/** The platform logo as a data URL (PNG, JPEG or WebP, at most 400 KB). */
export const siteLogoUpdateSchema = z.object({ image: z.string().max(600_000) });
export type SiteLogoUpdate = z.infer<typeof siteLogoUpdateSchema>;

/**
 * 更新說明彈窗: a picture shown once to every driver. A new picture (Traditional or Simplified)
 * shows again to everyone; switching it on or off does not.
 */
export const UPDATE_NOTICE_LANGUAGES = ['zh-Hant', 'zh-Hans'] as const;
export type UpdateNoticeLanguage = (typeof UPDATE_NOTICE_LANGUAGES)[number];
export const updateNoticeImageSchema = z.object({ language: z.enum(UPDATE_NOTICE_LANGUAGES), image: z.string().max(600_000) });
export type UpdateNoticeImage = z.infer<typeof updateNoticeImageSchema>;
export const updateNoticeSettingSchema = z
  .object({
    enabled: z.boolean(),
    targetUrl: announcementTargetSchema,
    hantImage: z.string().max(600_000),
    hansImage: z.string().max(600_000),
    removeHans: z.boolean(),
  })
  .partial()
  .refine(
    (value) =>
      value.enabled !== undefined ||
      value.targetUrl !== undefined ||
      value.hantImage !== undefined ||
      value.hansImage !== undefined ||
      value.removeHans !== undefined,
    { message: 'NOTHING_TO_UPDATE' },
  );
export type UpdateNoticeSetting = z.infer<typeof updateNoticeSettingSchema>;
/** The driver closed the notice of this version. */
export const updateNoticeSeenSchema = z.object({ version: z.number().int().min(1) });
export type UpdateNoticeSeen = z.infer<typeof updateNoticeSeenSchema>;

/** App 意向問卷: switched on or off in 一般設定. */
export const appInterestSettingSchema = z.object({ enabled: z.boolean() });
export type AppInterestSetting = z.infer<typeof appInterestSettingSchema>;
/** The driver's answer: the choices and an optional note, or skipped with neither. */
export const appInterestAnswerSchema = z.discriminatedUnion('skipped', [
  z.object({ skipped: z.literal(true) }),
  z.object({
    skipped: z.literal(false),
    choices: z.array(z.enum(APP_INTEREST_CHOICES)).refine(validAppInterest, { message: 'APP_INTEREST_CHOICES_INVALID' }),
    note: text(APP_INTEREST_NOTE_MAX).default(''),
  }),
]);
export type AppInterestAnswer = z.infer<typeof appInterestAnswerSchema>;

/** App 版本更新提示（Android / iOS）: configured in 一般設定. */
export const APP_RELEASE_PLATFORMS = ['android', 'ios'] as const;
export type AppReleasePlatform = (typeof APP_RELEASE_PLATFORMS)[number];
export const appReleaseUpdateSchema = z
  .object({
    enabled: z.boolean(),
    latestVersionCode: z.number().int().min(1).max(999_999),
    latestVersionName: text(30).min(1),
    minVersionCode: z.number().int().min(0).max(999_999),
    releaseNotes: text(500),
    downloadUrl: httpsUrl,
  })
  .refine((value) => value.minVersionCode <= value.latestVersionCode, {
    message: 'MIN_VERSION_EXCEEDS_LATEST',
  });
export type AppReleaseUpdate = z.infer<typeof appReleaseUpdateSchema>;

/** 防濫用設定. Zero switches the thing off: for example no pictures from guests. */
export const limitSettingUpdateSchema = z
  .object({
    supportGuestMediaPerDay: z.number().int().min(0).max(200),
    supportUserMediaPerDay: z.number().int().min(0).max(500),
    supportMessagesPerMinute: z.number().int().min(1).max(120),
    supportGuestConversationsPerIpPerDay: z.number().int().min(0).max(100),
    bookingPerIpPerDay: z.number().int().min(0).max(100),
    bookingPerPagePerDay: z.number().int().min(0).max(1000),
    dealBookingPerPhonePerDay: z.number().int().min(0).max(100),
    dealBookingPerIpPerDay: z.number().int().min(0).max(1000),
    dealBookingPerDriverPerDay: z.number().int().min(0).max(5000),
    /** Never zero: nobody could sign in. */
    otpResendSeconds: z.number().int().min(30).max(600),
    otpPerPhonePerHour: z.number().int().min(1).max(20),
    otpPerIpPerHour: z.number().int().min(1).max(500),
    /** 司機出單速率上限 (per primary trip). */
    orderCreatePerMinute: z.number().int().min(1).max(120),
    orderCreatePerHour: z.number().int().min(1).max(1000),
    orderCreatePerDay: z.number().int().min(1).max(5000),
    /** 司機同時有效在池單上限、特價車與拼車同時進行中上限. */
    openPoolOrdersPerDriver: z.number().int().min(1).max(500),
    openDealsPerDriver: z.number().int().min(1).max(500),
    openCarpoolsPerDriver: z.number().int().min(1).max(500),
    /** 防惡意卡單: distinct trips released within an hour before cooldown applies. */
    releaseLimitPerHour: z.number().int().min(1).max(100),
    releaseCooldownMinutes: z.number().int().min(1).max(1440),
    /** 名片頁按電話限額及同時 PENDING 上限; zero pauses new requests. */
    bookingPerPhonePerPagePerDay: z.number().int().min(0).max(100),
    bookingPerPhonePerDay: z.number().int().min(0).max(500),
    bookingPendingPerPage: z.number().int().min(0).max(500),
    /** 拼車報位獨立限額; zero pauses new seat requests. */
    carpoolSeatPerPhonePerDay: z.number().int().min(0).max(100),
    carpoolSeatPerIpPerDay: z.number().int().min(0).max(1000),
    carpoolSeatPerDriverPerDay: z.number().int().min(0).max(5000),
    /** 跨司機掃射 (10 分鐘視窗); zero disables the check. */
    crossDriverPagesPerPhone: z.number().int().min(0).max(100),
    crossDriverPagesPerIp: z.number().int().min(0).max(200),
  })
  .partial()
  .refine((value) => Object.values(value).some((field) => field !== undefined), { message: 'NOTHING_TO_UPDATE' });
export type LimitSettingUpdate = z.infer<typeof limitSettingUpdateSchema>;

export const seoSiteUpdateSchema = z
  .object({
    canonicalOrigin: httpsUrl.refine((value) => value === '' || !/\/$/.test(value), { message: 'NO_TRAILING_SLASH' }),
    googleVerification: token,
    bingVerification: token,
    baiduVerification: token,
    baiduTongjiId: token,
    allowIndexing: z.boolean(),
    sitemapEnabled: z.boolean(),
  })
  .partial();
export type SeoSiteUpdate = z.infer<typeof seoSiteUpdateSchema>;

export const SEO_PAGES = ['HOME', 'PROFILE'] as const;
export type SeoPageKey = (typeof SEO_PAGES)[number];

export const seoPageUpdateSchema = z
  .object({
    title: text(120),
    description: text(300),
    keywords: text(200),
    shareImageUrl: httpsUrl,
  })
  .partial();
export type SeoPageUpdate = z.infer<typeof seoPageUpdateSchema>;

export const AD_POSITIONS = ['CLAIM_PAGE', 'HOME', 'MY_ORDERS'] as const;
export type AdPositionKey = (typeof AD_POSITIONS)[number];

const isoDate = z.string().datetime({ offset: true });

export const adCreateSchema = z.object({
  position: z.enum(AD_POSITIONS),
  title: text(60).min(1),
  body: text(200).default(''),
  imageUrl: httpsUrl.default(''),
  linkUrl: httpsUrl.refine((value) => value !== '', { message: 'LINK_REQUIRED' }),
  priority: z.number().int().min(0).max(1000).default(0),
  active: z.boolean().default(true),
  startsAt: isoDate.optional(),
  endsAt: isoDate.nullable().optional(),
});
export type AdCreate = z.infer<typeof adCreateSchema>;

export const adUpdateSchema = z
  .object({
    position: z.enum(AD_POSITIONS),
    title: text(60).min(1),
    body: text(200),
    imageUrl: httpsUrl,
    linkUrl: httpsUrl.refine((value) => value !== '', { message: 'LINK_REQUIRED' }),
    priority: z.number().int().min(0).max(1000),
    active: z.boolean(),
    startsAt: isoDate,
    endsAt: isoDate.nullable(),
  })
  .partial();
export type AdUpdate = z.infer<typeof adUpdateSchema>;

export const LEAD_STATUSES = ['NEW', 'CONTACTED', 'INTERESTED', 'CONVERTED', 'NOT_INTERESTED'] as const;
export type LeadStatusKey = (typeof LEAD_STATUSES)[number];

export const leadUpdateSchema = z
  .object({ status: z.enum(LEAD_STATUSES), note: text(2000) })
  .partial()
  .refine((value) => value.status !== undefined || value.note !== undefined, { message: 'NOTHING_TO_UPDATE' });
export type LeadUpdate = z.infer<typeof leadUpdateSchema>;

export const leadsQuerySchema = z.object({
  status: z.enum(LEAD_STATUSES).optional(),
  days: z.coerce.number().int().min(7).max(90).default(30),
});
export type LeadsQuery = z.infer<typeof leadsQuerySchema>;

export const adPositionQuerySchema = z.object({ position: z.enum(AD_POSITIONS) });

export const SMS_PROVIDERS = ['SMS253', 'SPUG', 'ACCESSYOU'] as const;
export type SmsProviderKind = (typeof SMS_PROVIDERS)[number];

export const ACCESSYOU_MODES = ['VERCODE', 'OTP_TEMPLATE'] as const;
export type AccessYouMode = (typeof ACCESSYOU_MODES)[number];

export const ACCESSYOU_CODE_VARS = ['a', 'b', 'c', 'd', 'e', 'f'] as const;
export type AccessYouCodeVar = (typeof ACCESSYOU_CODE_VARS)[number];

export const ACCESSYOU_OPTIONAL_VARS = ['', 'a', 'b', 'c', 'd', 'e', 'f'] as const;
export type AccessYouOptionalVar = (typeof ACCESSYOU_OPTIONAL_VARS)[number];

export const SMS_PRICE_CURRENCIES = ['HKD', 'CNY', 'USD'] as const;
export type SmsPriceCurrency = (typeof SMS_PRICE_CURRENCIES)[number];

export const SMS_COST_RANGES = ['today', 'month', '30d', 'all'] as const;
export type SmsCostRange = (typeof SMS_COST_RANGES)[number];

const smsUnitPrice = z.number().finite().min(0).max(100);

export const smsCostQuerySchema = z.object({ range: z.enum(SMS_COST_RANGES).default('month') });
export type SmsCostQuery = z.infer<typeof smsCostQuerySchema>;

const testPhone = z
  .string()
  .trim()
  .max(20)
  .regex(/^\d*$/, 'DIGITS_ONLY');

/**
 * Admin update of a route's SMS channel: which provider sends its codes, and the route's own
 * 253 account. A blank password keeps the stored one. Choosing a provider changes no settings.
 */
export const smsChannelUpdateSchema = z
  .object({
    provider: z.enum(SMS_PROVIDERS),
    enabled: z.boolean(),
    endpoint: httpsUrl,
    account: z.string().trim().max(60),
    password: z.string().trim().max(200),
    template: z
      .string()
      .trim()
      .max(300)
      .refine((value) => value === '' || value.includes('{code}'), { message: 'TEMPLATE_NEEDS_CODE' }),
    testPhone,
    unitPrice: smsUnitPrice,
    priceCurrency: z.enum(SMS_PRICE_CURRENCIES),
  })
  .partial();
export type SmsChannelUpdate = z.infer<typeof smsChannelUpdateSchema>;

/**
 * Admin update of Spug 推送助手, one setting for both routes. `templateCode` is the template's
 * code or the whole URL copied from its console; blank keeps the stored one.
 */
export const spugSettingUpdateSchema = z
  .object({
    enabled: z.boolean(),
    endpoint: httpsUrl,
    templateCode: z.string().trim().max(200),
    testPhone,
    unitPrice: smsUnitPrice,
    priceCurrency: z.enum(SMS_PRICE_CURRENCIES),
  })
  .partial();
export type SpugSettingUpdate = z.infer<typeof spugSettingUpdateSchema>;

/**
 * Admin update of AccessYou 易通訊, one setting for both routes. Blank `apiPwd` keeps the stored
 * encrypted password. Supports Part E (`VERCODE`) and Part D (`OTP_TEMPLATE`).
 */
export const accessYouSettingUpdateSchema = z
  .object({
    enabled: z.boolean(),
    mode: z.enum(ACCESSYOU_MODES),
    endpoint: httpsUrl,
    accountNo: z.string().trim().max(60),
    apiUser: z.string().trim().max(60),
    apiPwd: z.string().trim().max(200),
    senderId: z.string().trim().max(20),
    template: z
      .string()
      .trim()
      .max(300)
      .refine((value) => value === '' || value.includes('{code}'), { message: 'TEMPLATE_NEEDS_CODE' }),
    templateId: z
      .string()
      .trim()
      .max(60)
      .regex(/^[A-Za-z0-9_-]*$/, 'ACCESSYOU_TEMPLATE_ID_INVALID'),
    codeVar: z.enum(ACCESSYOU_CODE_VARS),
    minutesVar: z.enum(ACCESSYOU_OPTIONAL_VARS),
    testPhone,
    unitPrice: smsUnitPrice,
    priceCurrency: z.enum(SMS_PRICE_CURRENCIES),
  })
  .partial();
export type AccessYouSettingUpdate = z.infer<typeof accessYouSettingUpdateSchema>;
