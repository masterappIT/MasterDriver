import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { COUNTRY_CODES, defaultLocaleFor, type CountryCode, type OtpRequest, type OtpVerify } from '@masterdriver/shared';
import { APP_CONFIG, type AppConfig } from '../config';
import { readLimits } from '../common/limits';
import { apiError } from '../common/errors';
import { hmac, randomSixDigits, randomToken, safeEqualHex, sha256 } from '../common/crypto';
import type { RequestClientMeta } from '../common/device-info';
import { MasterBoxCustomers } from '../masterbox/masterbox-customers';
import { clientOf } from '../observability/telemetry';
import { PrismaService } from '../prisma.service';
import { AppReviewLoginService, appReviewCodeHash } from './app-review-login.service';
import { DevelopmentLoginService, developmentCodeHash } from './development-login.service';
import { SMS_PROVIDER, type SmsProvider } from './sms';

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
/** How many of a number's newest unused, unexpired codes sign in. */
const LIVE_CODES = 3;
export const SESSION_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const LAST_SEEN_REFRESH_MS = 60 * 60 * 1000;

export interface SessionUser {
  id: string;
  /** 用戶編號 (2026-11-28): the six characters the driver and staff tell each other; MasterBox's customer id. */
  code: string;
  countryCode: string;
  phone: string;
  locale: string;
  sessionId: string;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    @Inject(DevelopmentLoginService) private readonly developmentLogin: DevelopmentLoginService,
    @Inject(MasterBoxCustomers) private readonly masterbox: MasterBoxCustomers,
    @Optional() @Inject(AppReviewLoginService) private readonly appReviewLogin?: AppReviewLoginService,
  ) {}

  private codeHash(countryCode: string, phone: string, code: string) {
    return hmac(this.config.otpPepper, `${countryCode}:${phone}:${code}`);
  }

  /**
   * How often a code may be asked for is set in 防濫用設定 and applies in development mode too:
   * it guards the SMS bill and the sign-in itself.
   */
  async requestCode(input: OtpRequest, ip: string | undefined, now = new Date()) {
    const { countryCode, phone } = input;
    const limits = await readLimits(this.prisma);
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const expiresAt = new Date(now.getTime() + CODE_TTL_MS);

    // Development mode is decided now and stored on this request: no SMS is sent
    // and the configured code's hash is saved, so later setting changes do not
    // affect codes already issued.
    const development = await this.developmentLogin.forNewRequest();
    const appReview =
      !development.enabled && this.appReviewLogin
        ? await this.appReviewLogin.forPhoneRequest(countryCode, phone, now)
        : { matched: false, codeHash: '' };

    // Check SMS readiness before check-and-insert when going through SMS, while still enforcing rate limits first if already throttled.
    const mode = development.enabled ? ('DEVELOPMENT' as const) : appReview.matched ? ('APP_REVIEW' as const) : ('SMS' as const);
    const smsReady = mode === 'SMS' ? await this.sms.canSend(countryCode) : true;
    const code = mode === 'SMS' ? randomSixDigits() : '';
    const codeHash =
      mode === 'DEVELOPMENT'
        ? development.codeHash
        : mode === 'APP_REVIEW'
          ? appReview.codeHash
          : this.codeHash(countryCode, phone, code);

    const lockKeys = [`otp:phone:${countryCode}:${phone}`, ...(ip ? [`otp:ip:${ip}`] : [])].sort();
    const created = await this.prisma.$transaction(async (tx) => {
      for (const lockKey of lockKeys) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      }
      const latest = await tx.verificationCode.findFirst({
        where: { countryCode, phone },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      if (latest) {
        const waitSeconds = Math.ceil((latest.createdAt.getTime() + limits.otpResendSeconds * 1000 - now.getTime()) / 1000);
        if (waitSeconds > 0) {
          throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'OTP_TOO_FREQUENT', 'Wait before requesting another code', {
            retryAfterSeconds: waitSeconds,
          });
        }
      }
      const [phoneCount, ipCount] = await Promise.all([
        tx.verificationCode.count({ where: { countryCode, phone, createdAt: { gt: hourAgo } } }),
        ip ? tx.verificationCode.count({ where: { ip, createdAt: { gt: hourAgo } } }) : Promise.resolve(0),
      ]);
      if (phoneCount >= limits.otpPerPhonePerHour || ipCount >= limits.otpPerIpPerHour) {
        throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'OTP_LIMIT_REACHED', 'Too many codes requested');
      }
      // Refused before anything is stored, so a number whose SMS is not set up is not held to the resend wait.
      if (!smsReady) {
        throw apiError(HttpStatus.SERVICE_UNAVAILABLE, 'SMS_NOT_CONFIGURED', 'SMS is not configured for this number');
      }
      return tx.verificationCode.create({
        data: { countryCode, phone, ip, mode, codeHash, expiresAt, createdAt: now },
        select: { id: true },
      });
    });

    if (mode === 'SMS') {
      try {
        await this.sms.sendVerificationCode(countryCode, phone, code);
      } catch (error) {
        // Upstream SMS failed: roll back the unconsumed code row so the driver can retry immediately without a 60s lockout.
        await this.prisma.verificationCode.deleteMany({ where: { id: created.id, consumedAt: null } }).catch(() => undefined);
        throw error;
      }
    }
    return { resendAfterSeconds: limits.otpResendSeconds };
  }

  /**
   * Which country codes can sign in now, for the sign-in form to say so before a code is asked
   * for. Development mode sends no SMS, so every one can then.
   */
  async signInAreas(): Promise<{ areas: { countryCode: CountryCode; available: boolean }[] }> {
    const development = await this.developmentLogin.forNewRequest();
    // One at a time: +852 and +853 share a route, whose settings row is created on first read.
    const areas: { countryCode: CountryCode; available: boolean }[] = [];
    for (const countryCode of COUNTRY_CODES) {
      areas.push({ countryCode, available: development.enabled || (await this.sms.canSend(countryCode)) });
    }
    return { areas };
  }

  async verifyCode(input: OtpVerify, clientInput: string | Partial<RequestClientMeta> | undefined, now = new Date()) {
    const { countryCode, phone, code } = input;
    // The few newest live codes all count: an SMS can take a minute, so the one asked for
    // before 重新發送 may arrive after it. Each is checked by the mode of its own request.
    const records = await this.prisma.verificationCode.findMany({
      where: { countryCode, phone, consumedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
      take: LIVE_CODES,
    });
    if (records.length === 0) throw apiError(HttpStatus.BAD_REQUEST, 'OTP_INVALID', 'Code is wrong or expired');
    const open = records.filter((record) => record.attempts < MAX_ATTEMPTS);
    if (open.length === 0) throw apiError(HttpStatus.BAD_REQUEST, 'OTP_LOCKED', 'Too many wrong attempts');

    const record = open.find((candidate) => {
      const expected =
        candidate.mode === 'DEVELOPMENT'
          ? developmentCodeHash(this.config.otpPepper, code)
          : candidate.mode === 'APP_REVIEW'
            ? appReviewCodeHash(this.config.otpPepper, code)
            : this.codeHash(countryCode, phone, code);
      return safeEqualHex(candidate.codeHash, expected);
    });
    if (!record) {
      // A wrong code counts against every code it was tried on, so the limit stays five tries in all.
      await this.prisma.verificationCode.updateMany({
        where: { id: { in: open.map((candidate) => candidate.id) } },
        data: { attempts: { increment: 1 } },
      });
      throw apiError(HttpStatus.BAD_REQUEST, 'OTP_INVALID', 'Code is wrong or expired');
    }
    // Consume once: a code that is verified twice in parallel only signs in once.
    const consumed = await this.prisma.verificationCode.updateMany({
      where: { id: record.id, consumedAt: null },
      data: { consumedAt: now },
    });
    if (consumed.count !== 1) throw apiError(HttpStatus.BAD_REQUEST, 'OTP_INVALID', 'Code is wrong or expired');
    // The other codes sent for this sign-in are no longer needed. They expire rather than count
    // as used, so 驗證碼等待時間 sees one sign-in, through the code that was typed.
    await this.prisma.verificationCode.updateMany({
      where: { countryCode, phone, consumedAt: null, expiresAt: { gt: now } },
      data: { expiresAt: now },
    });

    const user = await this.prisma.user.upsert({
      where: { countryCode_phone: { countryCode, phone } },
      update: {},
      create: { countryCode, phone, locale: defaultLocaleFor(countryCode) },
    });
    // 停用: the code was right, but the platform has stopped this account. The same in development mode.
    if (user.suspendedAt) throw apiError(HttpStatus.FORBIDDEN, 'ACCOUNT_SUSPENDED', 'This account has been suspended');
    // 客服: MasterBox knows the driver (and their number) before they ever open the chat.
    this.masterbox.sync(user.id);
    const clientMeta: RequestClientMeta =
      typeof clientInput === 'object' && clientInput !== null
        ? {
            userAgent: clientInput.userAgent ? clientInput.userAgent.slice(0, 300) : null,
            client: clientInput.client ?? clientOf(clientInput.userAgent ?? undefined),
            appVersion: clientInput.appVersion ?? null,
            appBuild: clientInput.appBuild ?? null,
            ipRegion: clientInput.ipRegion ? clientInput.ipRegion.slice(0, 80) : null,
          }
        : {
            userAgent: clientInput ? clientInput.slice(0, 300) : null,
            client: clientOf(clientInput),
            appVersion: null,
            appBuild: null,
            ipRegion: null,
          };
    const token = randomToken();
    await this.prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: sha256(token),
        userAgent: clientMeta.userAgent,
        client: clientMeta.client,
        appVersion: clientMeta.appVersion,
        appBuild: clientMeta.appBuild,
        ipRegion: clientMeta.ipRegion ?? null,
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
      },
    });
    return { token, user: { id: user.id, code: user.code, countryCode: user.countryCode, phone: user.phone, locale: user.locale } };
  }

  async resolveSession(token: string, now = new Date(), clientMeta?: Partial<RequestClientMeta>): Promise<SessionUser | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: true },
    });
    if (!session || session.revokedAt || session.expiresAt <= now || session.user.suspendedAt) return null;
    const updateData: {
      lastSeenAt?: Date;
      userAgent?: string | null;
      client?: string | null;
      appVersion?: string | null;
      appBuild?: number | null;
      ipRegion?: string | null;
    } = {};
    if (now.getTime() - session.lastSeenAt.getTime() > LAST_SEEN_REFRESH_MS) {
      updateData.lastSeenAt = now;
    }
    if (clientMeta) {
      if (clientMeta.userAgent && clientMeta.userAgent !== session.userAgent) {
        updateData.userAgent = clientMeta.userAgent.slice(0, 300);
      }
      if (clientMeta.client && clientMeta.client !== 'NONE' && clientMeta.client !== session.client) {
        updateData.client = clientMeta.client;
        if (clientMeta.client !== 'IOS_APP' && clientMeta.client !== 'ANDROID_APP') {
          updateData.appVersion = null;
          updateData.appBuild = null;
        }
      }
      if (clientMeta.appVersion && clientMeta.appVersion !== session.appVersion) {
        updateData.appVersion = clientMeta.appVersion;
      }
      if (clientMeta.appBuild !== undefined && clientMeta.appBuild !== null && clientMeta.appBuild !== session.appBuild) {
        updateData.appBuild = clientMeta.appBuild;
      }
      if (clientMeta.ipRegion && clientMeta.ipRegion !== session.ipRegion) {
        updateData.ipRegion = clientMeta.ipRegion.slice(0, 80);
      }
    }
    if (Object.keys(updateData).length > 0) {
      updateData.lastSeenAt ??= now;
      await this.prisma.session.update({ where: { id: session.id }, data: updateData });
    }
    const { user } = session;
    return { id: user.id, code: user.code, countryCode: user.countryCode, phone: user.phone, locale: user.locale, sessionId: session.id };
  }

  async revokeSession(sessionId: string, now = new Date()) {
    await this.prisma.$transaction([
      this.prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: now } }),
      this.prisma.devicePushToken.deleteMany({ where: { sessionId } }),
    ]);
  }
}
