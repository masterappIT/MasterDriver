import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { isValidMobile, type AppReviewLoginUpdate, type CountryCode } from '@masterdriver/shared';
import { APP_CONFIG, type AppConfig } from '../config';
import { hmac } from '../common/crypto';
import { apiError } from '../common/errors';
import { PrismaService } from '../prisma.service';

export const DEFAULT_APP_REVIEW_CODE = '000000';
const SETTING_ID = 'default';

export function appReviewCodeHash(pepper: string, code: string): string {
  return hmac(pepper, `app-review:${code}`);
}

export interface AppReviewLoginStatus {
  enabled: boolean;
  countryCode: CountryCode;
  phone: string;
  expiresAt: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

/**
 * Single-number store-review sign-in ("登入配置 → 商店審核測試號碼").
 * Kept completely separate from PhoneLoginDevelopmentSetting and SMS channels:
 * when enabled, ONLY this exact phone number skips SMS and accepts the configured
 * 6-digit code; all other drivers continue receiving real SMS normally.
 * No API or log ever returns the code or its hash.
 */
@Injectable()
export class AppReviewLoginService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async setting() {
    return this.prisma.appReviewLoginSetting.upsert({
      where: { id: SETTING_ID },
      update: {},
      create: {
        id: SETTING_ID,
        countryCode: '+86',
        phone: '',
        verificationCodeHash: appReviewCodeHash(this.config.otpPepper, DEFAULT_APP_REVIEW_CODE),
      },
    });
  }

  async status(): Promise<AppReviewLoginStatus> {
    const setting = await this.setting();
    return {
      enabled: setting.enabled,
      countryCode: setting.countryCode as CountryCode,
      phone: setting.phone,
      expiresAt: setting.expiresAt ? setting.expiresAt.toISOString() : null,
      updatedAt: setting.updatedAt.toISOString(),
      updatedBy: setting.updatedBy,
    };
  }

  async update(input: AppReviewLoginUpdate, actor: string): Promise<AppReviewLoginStatus> {
    const current = await this.setting();
    const countryCode = (input.countryCode ?? current.countryCode) as CountryCode;
    const phone = input.phone ?? current.phone;
    const enabled = input.enabled ?? current.enabled;
    if (phone && !isValidMobile(countryCode, phone)) {
      throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_PHONE', 'Review phone number is invalid for the selected region');
    }
    if (enabled && (!phone || !isValidMobile(countryCode, phone))) {
      throw apiError(HttpStatus.BAD_REQUEST, 'APP_REVIEW_PHONE_REQUIRED', 'Set a valid review phone number before enabling');
    }
    await this.prisma.appReviewLoginSetting.update({
      where: { id: SETTING_ID },
      data: {
        enabled,
        countryCode,
        phone,
        ...(input.code === undefined ? {} : { verificationCodeHash: appReviewCodeHash(this.config.otpPepper, input.code) }),
        ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt ? new Date(input.expiresAt) : null }),
        updatedBy: actor,
      },
    });
    return this.status();
  }

  /**
   * Evaluated at the moment an OTP is requested. Matches ONLY the exact configured review phone
   * while enabled and not past `expiresAt`.
   */
  async forPhoneRequest(countryCode: string, phone: string, now = new Date()): Promise<{ matched: boolean; codeHash: string }> {
    const setting = await this.setting();
    if (!setting.enabled || !setting.phone) return { matched: false, codeHash: '' };
    if (setting.expiresAt && setting.expiresAt <= now) return { matched: false, codeHash: '' };
    if (setting.countryCode !== countryCode || setting.phone !== phone) return { matched: false, codeHash: '' };
    return { matched: true, codeHash: setting.verificationCodeHash };
  }
}
