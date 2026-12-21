import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { AccessYouSettingUpdate, SmsChannelUpdate, SmsCostRange, SpugSettingUpdate } from '@masterdriver/shared';
import {
  Prisma,
  type AccessYouSetting,
  type SmsChannel,
  type SmsProviderKind,
  type SmsRoute,
  type SpugSetting,
} from '../../generated/prisma';
import type { SmsProvider } from '../auth/sms';
import { APP_CONFIG, type AppConfig } from '../config';
import { randomSixDigits } from '../common/crypto';
import { apiError } from '../common/errors';
import { SECRET_BOX, SecretBox } from '../common/secret-box';
import { telemetry } from '../observability/telemetry';
import { PrismaService } from '../prisma.service';
import { ACCESSYOU_CODE_MINUTES, ACCESSYOU_DEFAULT_TEMPLATE, accessYouPhone, callAccessYou } from './accessyou';
import { summarizeWaits } from './otp-wait';
import {
  fromPriceMicros,
  smsCostQuerySince,
  summarizeSmsCosts,
  toPriceMicros,
  type SmsCostRate,
} from './sms-cost';
import { call253, destinationFor, routeFor, SMS253_DEFAULT_ENDPOINT, SMS253_DEFAULT_TEMPLATE, type Fetch } from './sms253';
import { callSpug, isSpugTemplateCode, SPUG_CODE_MINUTES, SPUG_DEFAULT_ENDPOINT, spugTemplateCode } from './spug';

const ROUTES: SmsRoute[] = ['DOMESTIC', 'INTERNATIONAL'];
/** The 驗證碼等待時間 figures cover this many days. */
const WAIT_DAYS = 7;

function view(row: SmsChannel) {
  return {
    route: row.route,
    provider: row.provider,
    enabled: row.enabled,
    endpoint: row.endpoint,
    account: row.account,
    passwordConfigured: Boolean(row.passwordEnc),
    template: row.template,
    testPhone: row.testPhone,
    unitPrice: fromPriceMicros(row.unitPriceMicros),
    priceCurrency: row.priceCurrency,
    lastTestedAt: row.lastTestedAt?.toISOString() ?? null,
    lastTestStatus: row.lastTestStatus,
    lastTestMessage: row.lastTestMessage,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
}

function spugView(row: SpugSetting) {
  return {
    enabled: row.enabled,
    endpoint: row.endpoint,
    templateConfigured: Boolean(row.templateCodeEnc),
    testPhone: row.testPhone,
    unitPrice: fromPriceMicros(row.unitPriceMicros),
    priceCurrency: row.priceCurrency,
    lastTestedAt: row.lastTestedAt?.toISOString() ?? null,
    lastTestStatus: row.lastTestStatus,
    lastTestMessage: row.lastTestMessage,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
}

function accessYouView(row: AccessYouSetting) {
  return {
    enabled: row.enabled,
    mode: row.mode,
    endpoint: row.endpoint,
    accountNo: row.accountNo,
    apiUser: row.apiUser,
    apiPwdConfigured: Boolean(row.apiPwdEnc),
    senderId: row.senderId,
    template: row.template,
    templateId: row.templateId,
    codeVar: row.codeVar,
    minutesVar: row.minutesVar,
    testPhone: row.testPhone,
    unitPrice: fromPriceMicros(row.unitPriceMicros),
    priceCurrency: row.priceCurrency,
    lastTestedAt: row.lastTestedAt?.toISOString() ?? null,
    lastTestStatus: row.lastTestStatus,
    lastTestMessage: row.lastTestMessage,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
}

export function routeOf(value: string): SmsRoute {
  if (value !== 'DOMESTIC' && value !== 'INTERNATIONAL') throw apiError(HttpStatus.NOT_FOUND, 'SMS_ROUTE_NOT_FOUND', 'Unknown SMS route');
  return value;
}

/**
 * The SMS channels: one route for +86 and one for +852 and +853, each with its own 253 雲通訊
 * account (as Master Travel does), and one Spug 推送助手 setting for both. Each route chooses
 * which of the two sends its codes; the settings of the other stay as they are. Also the SMS
 * provider behind sign-in codes; development-mode sign-in never reaches it.
 */
@Injectable()
export class SmsChannelsService implements SmsProvider {
  private readonly logger = new Logger('SMS');
  /** Injected in tests so no request reaches 253. */
  fetchImpl: Fetch = fetch as unknown as Fetch;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The route's row, made on first read. Two first reads at once (+852 and +853) may race; the loser reads the winner's. */
  private async channel(route: SmsRoute): Promise<SmsChannel> {
    try {
      return await this.prisma.smsChannel.upsert({
        where: { route },
        update: {},
        // Like Master Travel, only the domestic account has a default endpoint; the international one is entered by hand.
        create: { route, endpoint: route === 'DOMESTIC' ? SMS253_DEFAULT_ENDPOINT : '', template: SMS253_DEFAULT_TEMPLATE },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.prisma.smsChannel.findUniqueOrThrow({ where: { route } });
      }
      throw error;
    }
  }

  async list() {
    return (await Promise.all(ROUTES.map((route) => this.channel(route)))).map(view);
  }

  /** The route's provider choice and its 253 account. Choosing a provider changes no settings. */
  async save(route: SmsRoute, input: SmsChannelUpdate, actor: string) {
    const current = await this.channel(route);
    const { password, unitPrice, ...rest } = input;
    const endpoint = input.endpoint ?? current.endpoint;
    const account = input.account ?? current.account;
    const enabled = input.enabled ?? current.enabled;
    if (enabled && !(account !== '' && endpoint !== '' && (password || current.passwordEnc))) {
      throw apiError(HttpStatus.CONFLICT, 'SMS_ACCOUNT_REQUIRED', 'Enter the account and password before enabling');
    }
    await this.prisma.smsChannel.update({
      where: { route },
      data: {
        ...rest,
        endpoint,
        account,
        enabled,
        updatedBy: actor,
        ...(unitPrice !== undefined ? { unitPriceMicros: toPriceMicros(unitPrice) } : {}),
        ...(password ? { passwordEnc: this.box.seal(password), lastTestedAt: null, lastTestStatus: null, lastTestMessage: null } : {}),
      },
    });
    return this.list();
  }

  // ------------------------------------------------------------- Spug 推送助手

  private spugRow() {
    return this.prisma.spugSetting.upsert({ where: { id: 'default' }, update: {}, create: { id: 'default', endpoint: SPUG_DEFAULT_ENDPOINT } });
  }

  async spug() {
    return spugView(await this.spugRow());
  }

  async saveSpug(input: SpugSettingUpdate, actor: string) {
    const current = await this.spugRow();
    const { templateCode: typed, unitPrice, ...rest } = input;
    // The console shows the URL with the middle of the code starred out; only its 复制 button gives the whole one.
    if (typed?.includes('*')) {
      throw apiError(HttpStatus.BAD_REQUEST, 'SPUG_TEMPLATE_CODE_MASKED', 'Use the copy button in the Spug console; the URL shown there is masked');
    }
    const templateCode = typed ? spugTemplateCode(typed) : '';
    if (templateCode && !isSpugTemplateCode(templateCode)) {
      throw apiError(HttpStatus.BAD_REQUEST, 'SPUG_TEMPLATE_CODE_INVALID', 'Paste the template URL or code from the Spug console');
    }
    const enabled = input.enabled ?? current.enabled;
    const endpoint = input.endpoint ?? current.endpoint;
    if (enabled && !(endpoint !== '' && (templateCode || current.templateCodeEnc))) {
      throw apiError(HttpStatus.CONFLICT, 'SPUG_TEMPLATE_REQUIRED', 'Enter the endpoint and the SMS template before enabling');
    }
    await this.prisma.spugSetting.update({
      where: { id: 'default' },
      data: {
        ...rest,
        endpoint,
        enabled,
        updatedBy: actor,
        ...(unitPrice !== undefined ? { unitPriceMicros: toPriceMicros(unitPrice) } : {}),
        ...(templateCode
          ? { templateCodeEnc: this.box.seal(templateCode), lastTestedAt: null, lastTestStatus: null, lastTestMessage: null }
          : {}),
      },
    });
    return this.spug();
  }

  /** Sends one real SMS through Spug (it costs money); Spug has no check that sends nothing. */
  async testSpug(phone?: string) {
    const row = await this.spugRow();
    const target = (phone ?? row.testPhone).replace(/\D/g, '');
    if (!target) throw apiError(HttpStatus.BAD_REQUEST, 'SMS_TEST_PHONE_REQUIRED', 'Enter a test phone number');
    const { route, countryCode, local } = splitTestNumber(target);
    const result = await this.sendSpug(row, route, countryCode, local, randomSixDigits(), 'TEST');
    const message = result.status === 'sent' ? '測試簡訊已送出' : `發送失敗：${result.providerError ?? result.providerCode ?? result.status}`;
    await this.prisma.spugSetting.update({
      where: { id: 'default' },
      data: { lastTestedAt: new Date(), lastTestStatus: result.status === 'sent' ? 'success' : 'error', lastTestMessage: message },
    });
    return { ...result, spug: await this.spug() };
  }

  // ------------------------------------------------------------- AccessYou 易通訊

  private async accessYouRow(): Promise<AccessYouSetting> {
    try {
      return await this.prisma.accessYouSetting.upsert({
        where: { id: 'default' },
        update: {},
        create: { id: 'default', template: ACCESSYOU_DEFAULT_TEMPLATE },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.prisma.accessYouSetting.findUniqueOrThrow({ where: { id: 'default' } });
      }
      throw error;
    }
  }

  async accessYou() {
    return accessYouView(await this.accessYouRow());
  }

  async saveAccessYou(input: AccessYouSettingUpdate, actor: string) {
    const current = await this.accessYouRow();
    const { apiPwd, unitPrice, ...rest } = input;
    const endpoint = input.endpoint ?? current.endpoint;
    if (endpoint.includes('*')) {
      throw apiError(HttpStatus.BAD_REQUEST, 'ACCESSYOU_ENDPOINT_MASKED', 'Enter the full AccessYou endpoint URL without ****');
    }
    if (/\?.+/.test(endpoint)) {
      throw apiError(HttpStatus.BAD_REQUEST, 'ACCESSYOU_ENDPOINT_QUERY_NOT_ALLOWED', 'Do not include query parameters in the AccessYou endpoint URL');
    }
    const mode = input.mode ?? current.mode;
    if (
      (mode === 'OTP_TEMPLATE' && /\/sendsms-vercode\.php(?:[/?]|$)/i.test(endpoint)) ||
      (mode === 'VERCODE' && /\/sendsms-otp\.php(?:[/?]|$)/i.test(endpoint))
    ) {
      throw apiError(HttpStatus.BAD_REQUEST, 'ACCESSYOU_ENDPOINT_MODE_MISMATCH', 'AccessYou endpoint script path does not match the selected mode');
    }
    const accountNo = input.accountNo ?? current.accountNo;
    const apiUser = input.apiUser ?? current.apiUser;
    const senderId = input.senderId ?? current.senderId;
    const template = input.template ?? current.template;
    const templateId = input.templateId ?? current.templateId;
    const codeVar = input.codeVar ?? current.codeVar;
    const minutesVar = input.minutesVar ?? current.minutesVar;
    const enabled = input.enabled ?? current.enabled;
    if (minutesVar && minutesVar === codeVar) {
      throw apiError(HttpStatus.BAD_REQUEST, 'ACCESSYOU_VARS_DUPLICATE', 'codeVar and minutesVar must be different variables');
    }
    if (enabled) {
      if (!(endpoint !== '' && accountNo !== '' && apiUser !== '' && Boolean(apiPwd || current.apiPwdEnc))) {
        throw apiError(HttpStatus.CONFLICT, 'ACCESSYOU_CREDENTIALS_REQUIRED', 'Enter endpoint, accountNo, apiUser and apiPwd before enabling');
      }
      if (mode === 'OTP_TEMPLATE' && templateId === '') {
        throw apiError(HttpStatus.CONFLICT, 'ACCESSYOU_TEMPLATE_ID_REQUIRED', 'Enter templateId (tid) before enabling OTP_TEMPLATE mode');
      }
    }
    await this.prisma.accessYouSetting.update({
      where: { id: 'default' },
      data: {
        ...rest,
        enabled,
        mode,
        endpoint,
        accountNo,
        apiUser,
        senderId,
        template,
        templateId,
        codeVar,
        minutesVar,
        updatedBy: actor,
        ...(unitPrice !== undefined ? { unitPriceMicros: toPriceMicros(unitPrice) } : {}),
        ...(apiPwd
          ? { apiPwdEnc: this.box.seal(apiPwd), lastTestedAt: null, lastTestStatus: null, lastTestMessage: null }
          : {}),
      },
    });
    return this.accessYou();
  }

  /** Sends one real SMS through AccessYou (it costs money). */
  async testAccessYou(phone?: string) {
    const row = await this.accessYouRow();
    const target = (phone ?? row.testPhone).replace(/\D/g, '');
    if (!target) throw apiError(HttpStatus.BAD_REQUEST, 'SMS_TEST_PHONE_REQUIRED', 'Enter a test phone number');
    const { route, countryCode, local } = splitTestNumber(target);
    const result = await this.sendAccessYou(row, route, countryCode, local, randomSixDigits(), 'TEST');
    const message = result.status === 'sent' ? '測試簡訊已送出' : `發送失敗：${result.providerError ?? result.providerCode ?? result.status}`;
    await this.prisma.accessYouSetting.update({
      where: { id: 'default' },
      data: { lastTestedAt: new Date(), lastTestStatus: result.status === 'sent' ? 'success' : 'error', lastTestMessage: message },
    });
    return { ...result, accessYou: await this.accessYou() };
  }

  private credentials(row: SmsChannel) {
    if (!row.endpoint || !row.account || !row.passwordEnc) return null;
    return { account: row.account, password: this.box.open(row.passwordEnc) };
  }

  /** Queries the account balance: proves the endpoint and credentials without sending anything. */
  async testConnection(route: SmsRoute) {
    const row = await this.channel(route);
    const credentials = this.credentials(row);
    if (!credentials) throw apiError(HttpStatus.CONFLICT, 'SMS_ACCOUNT_REQUIRED', 'Enter the account and password first');
    let status = 'error';
    let message: string;
    try {
      const result = await call253(this.fetchImpl, row.endpoint, '/msg/balance/json', credentials, {});
      if (result.code === '0') {
        status = 'success';
        const balance = result.raw.balance ?? result.raw.money;
        message = `連線正常${balance === undefined ? '' : `，餘額：${String(balance)}`}`;
      } else {
        message = `253 回應錯誤（${result.code}）${result.errorMsg ? `：${result.errorMsg}` : ''}`;
      }
    } catch {
      message = '無法連線 253 短信接口';
    }
    await this.prisma.smsChannel.update({ where: { route }, data: { lastTestedAt: new Date(), lastTestStatus: status, lastTestMessage: message } });
    return { status, message, channels: await this.list() };
  }

  /** Sends one real SMS through the route's 253 account (it costs money) with a code shown nowhere. */
  async testSend(route: SmsRoute, phone?: string) {
    const row = await this.channel(route);
    const target = (phone ?? row.testPhone).replace(/\D/g, '');
    if (!target) throw apiError(HttpStatus.BAD_REQUEST, 'SMS_TEST_PHONE_REQUIRED', 'Enter a test phone number');
    const countryCode = route === 'DOMESTIC' ? '+86' : target.startsWith('853') ? '+853' : '+852';
    // The test number is entered with its country code; strip it for the 253 request.
    const local = route === 'DOMESTIC' ? target.replace(/^86(?=1\d{10}$)/, '') : target.replace(/^(852|853)/, '');
    return this.send253(row, countryCode, local, randomSixDigits(), 'TEST');
  }

  async messages() {
    const rows = await this.prisma.smsMessage.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  }

  /** 驗證碼等待時間: how long sign-ins by SMS code took over the last week, per route. */
  async waits(now = new Date()) {
    const since = new Date(now.getTime() - WAIT_DAYS * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.verificationCode.findMany({
      where: { mode: 'SMS', createdAt: { gte: since } },
      select: { countryCode: true, phone: true, createdAt: true, consumedAt: true },
    });
    return { days: WAIT_DAYS, routes: summarizeWaits(rows, routeFor, ROUTES) };
  }

  /** Estimated SMS costs across all providers, grouped by period, provider, and country code. */
  async costs(range: SmsCostRange = 'month', now = new Date()) {
    const since = smsCostQuerySince(range, now);
    const [domestic, international, spug, accessYou, rows] = await Promise.all([
      this.channel('DOMESTIC'),
      this.channel('INTERNATIONAL'),
      this.spugRow(),
      this.accessYouRow(),
      this.prisma.smsMessage.findMany({
        where: since ? { createdAt: { gte: since } } : undefined,
        select: {
          route: true,
          provider: true,
          countryCode: true,
          purpose: true,
          status: true,
          costMicros: true,
          costCurrency: true,
          createdAt: true,
        },
      }),
    ]);
    return summarizeSmsCosts(
      rows,
      {
        ACCESSYOU: { unitPriceMicros: accessYou.unitPriceMicros, priceCurrency: accessYou.priceCurrency },
        SPUG: { unitPriceMicros: spug.unitPriceMicros, priceCurrency: spug.priceCurrency },
        SMS253_DOMESTIC: { unitPriceMicros: domestic.unitPriceMicros, priceCurrency: domestic.priceCurrency },
        SMS253_INTERNATIONAL: { unitPriceMicros: international.unitPriceMicros, priceCurrency: international.priceCurrency },
      },
      range,
      now,
    );
  }

  private accessYouReady(row: AccessYouSetting) {
    if (!row.enabled || !row.endpoint || !row.accountNo || !row.apiUser || !row.apiPwdEnc) return false;
    return row.mode !== 'OTP_TEMPLATE' || Boolean(row.templateId);
  }

  /** Whether the provider the route chose is switched on and filled in. */
  private async loadRouteProvider(countryCode: string) {
    const row = await this.channel(routeFor(countryCode));
    if (row.provider === 'SPUG') {
      const spug = await this.spugRow();
      return {
        row,
        provider: 'SPUG' as const,
        spug,
        accessYou: null,
        ready: spug.enabled && Boolean(spug.endpoint && spug.templateCodeEnc),
      };
    }
    if (row.provider === 'ACCESSYOU') {
      const accessYou = await this.accessYouRow();
      return {
        row,
        provider: 'ACCESSYOU' as const,
        spug: null,
        accessYou,
        ready: this.accessYouReady(accessYou),
      };
    }
    return {
      row,
      provider: 'SMS253' as const,
      spug: null,
      accessYou: null,
      ready: row.enabled && Boolean(this.credentials(row)),
    };
  }

  /** SmsProvider: a code for this number would go out now (or be logged, in local development). */
  async canSend(countryCode: string) {
    const target = await this.loadRouteProvider(countryCode);
    return target.ready || this.config.devLogOtp;
  }

  /** SmsProvider: sign-in codes, through the provider the number's route chose. */
  async sendVerificationCode(countryCode: string, phone: string, code: string) {
    const target = await this.loadRouteProvider(countryCode);
    if (!target.ready) {
      if (this.config.devLogOtp) {
        this.logger.warn(`[development] verification code for ${countryCode} ${phone}: ${code}`);
        return;
      }
      throw apiError(HttpStatus.SERVICE_UNAVAILABLE, 'SMS_NOT_CONFIGURED', 'SMS is not configured for this number');
    }
    const result =
      target.provider === 'SPUG' && target.spug
        ? await this.sendSpug(target.spug, target.row.route, countryCode, phone, code, 'OTP')
        : target.provider === 'ACCESSYOU' && target.accessYou
          ? await this.sendAccessYou(target.accessYou, target.row.route, countryCode, phone, code, 'OTP')
          : await this.send253(target.row, countryCode, phone, code, 'OTP');
    if (result.status !== 'sent') throw apiError(HttpStatus.BAD_GATEWAY, 'SMS_SEND_FAILED', 'The SMS could not be sent; try again');
  }

  private async send253(row: SmsChannel, countryCode: string, phone: string, code: string, purpose: 'OTP' | 'TEST') {
    const credentials = this.credentials(row);
    if (!credentials) throw apiError(HttpStatus.CONFLICT, 'SMS_ACCOUNT_REQUIRED', 'Enter the account and password first');
    const message = (row.template || SMS253_DEFAULT_TEMPLATE).replace('{code}', code);
    return this.attempt(
      row.route,
      'SMS253',
      countryCode,
      phone,
      purpose,
      { unitPriceMicros: row.unitPriceMicros, priceCurrency: row.priceCurrency },
      async () => {
        const result = await call253(this.fetchImpl, row.endpoint, '/msg/send/json', credentials, {
          phone: destinationFor(row.route, countryCode, phone),
          msg: message,
          report: 'false',
        });
        return { code: result.code, errorMsg: result.errorMsg, sent: result.code === '0' };
      },
    );
  }

  private async sendSpug(row: SpugSetting, route: SmsRoute, countryCode: string, phone: string, code: string, purpose: 'OTP' | 'TEST') {
    if (!row.endpoint || !row.templateCodeEnc) {
      throw apiError(HttpStatus.CONFLICT, 'SPUG_TEMPLATE_REQUIRED', 'Enter the endpoint and the SMS template first');
    }
    const templateCode = this.box.open(row.templateCodeEnc);
    return this.attempt(
      route,
      'SPUG',
      countryCode,
      phone,
      purpose,
      { unitPriceMicros: row.unitPriceMicros, priceCurrency: row.priceCurrency },
      async () => {
        // Spug's official template carries the text; we give the number, the code and how long it lasts.
        const result = await callSpug(this.fetchImpl, row.endpoint, templateCode, { to: destinationFor(route, countryCode, phone), code, number: SPUG_CODE_MINUTES });
        return { code: result.code, errorMsg: result.errorMsg, sent: result.code === '200' };
      },
    );
  }

  private async sendAccessYou(
    row: AccessYouSetting,
    route: SmsRoute,
    countryCode: string,
    phone: string,
    code: string,
    purpose: 'OTP' | 'TEST',
  ) {
    if (!row.endpoint || !row.accountNo || !row.apiUser || !row.apiPwdEnc) {
      throw apiError(HttpStatus.CONFLICT, 'ACCESSYOU_CREDENTIALS_REQUIRED', 'Enter endpoint, accountNo, apiUser and apiPwd first');
    }
    if (row.mode === 'OTP_TEMPLATE' && !row.templateId) {
      throw apiError(HttpStatus.CONFLICT, 'ACCESSYOU_TEMPLATE_ID_REQUIRED', 'Enter templateId (tid) first');
    }
    const apiPwd = this.box.open(row.apiPwdEnc);
    const to = accessYouPhone(countryCode, phone);
    const message = (row.template || ACCESSYOU_DEFAULT_TEMPLATE).replace('{code}', code);
    return this.attempt(
      route,
      'ACCESSYOU',
      countryCode,
      phone,
      purpose,
      { unitPriceMicros: row.unitPriceMicros, priceCurrency: row.priceCurrency },
      async () => {
        const result = await callAccessYou(this.fetchImpl, {
          endpoint: row.endpoint,
          mode: row.mode,
          accountNo: row.accountNo,
          apiUser: row.apiUser,
          apiPwd,
          phone: to,
          senderId: row.senderId || undefined,
          msg: message,
          templateId: row.templateId,
          codeVar: row.codeVar || 'a',
          code,
          minutesVar: row.minutesVar || undefined,
          minutes: ACCESSYOU_CODE_MINUTES,
        });
        return { code: result.code, errorMsg: result.errorMsg, sent: result.sent };
      },
    );
  }

  /** One attempt, recorded by its outcome only: the message text contains the code. */
  private async attempt(
    route: SmsRoute,
    provider: SmsProviderKind,
    countryCode: string,
    phone: string,
    purpose: 'OTP' | 'TEST',
    pricing: SmsCostRate,
    call: () => Promise<{ code: string; errorMsg: string | null; sent: boolean }>,
  ) {
    let status = 'failed';
    let providerCode: string | null = null;
    let providerError: string | null = null;
    try {
      const result = await call();
      providerCode = result.code;
      providerError = result.errorMsg;
      status = result.sent ? 'sent' : 'rejected';
    } catch (error) {
      providerError = error instanceof Error ? error.message : String(error);
    }
    const billed = status === 'sent' && pricing.unitPriceMicros > 0;
    await this.prisma.smsMessage.create({
      data: {
        route,
        provider,
        countryCode,
        phone,
        purpose,
        status,
        providerCode,
        providerError,
        costMicros: billed ? pricing.unitPriceMicros : null,
        costCurrency: billed ? pricing.priceCurrency : null,
      },
    });
    telemetry.domain(`sms.${provider.toLowerCase()}`, status === 'sent' ? 'success' : 'error');
    return { status, providerCode, providerError };
  }
}

/** A test number typed with its country code: which route it belongs to, and the local part. */
function splitTestNumber(digits: string) {
  if (/^86(1\d{10})$/.test(digits) || /^1\d{10}$/.test(digits)) {
    return { route: 'DOMESTIC' as const, countryCode: '+86', local: digits.replace(/^86/, '') };
  }
  const countryCode = digits.startsWith('853') ? '+853' : '+852';
  return { route: 'INTERNATIONAL' as const, countryCode, local: digits.replace(/^(852|853)/, '') };
}
