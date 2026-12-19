import { createSign, sign as cryptoSign } from 'node:crypto';
import * as http2 from 'node:http2';
import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { PushPlatform } from '../../generated/prisma';
import { APP_CONFIG, type ApnsConfig, type AppConfig, type FcmConfig } from '../config';
import type { PushContent } from './push-copy';

export type PushDeliveryOutcome = 'sent' | 'unregistered' | 'skipped' | 'failed';

export interface PushTarget {
  platform: PushPlatform;
  token: string;
}

export interface PushSender {
  send(target: PushTarget, content: PushContent): Promise<PushDeliveryOutcome>;
}

export const PUSH_SENDER = Symbol('PUSH_SENDER');

const APNS_JWT_CACHE_MS = 50 * 60_000;
const APNS_SESSION_IDLE_MS = 5 * 60_000;
const FCM_TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 8_000;

function base64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/**
 * Direct APNs (persistent HTTP/2 session multiplexing + .p8 ES256 JWT) and Google FCM HTTP v1
 * (RS256 service account OAuth2 with single-flight token refresh) sender using Node.js built-ins only.
 * Any network or credential error is caught and reported as `'failed'` so primary order/booking workflows never fail.
 */
@Injectable()
export class LivePushSender implements PushSender, OnModuleDestroy {
  private readonly logger = new Logger(LivePushSender.name);
  private apnsJwt: { token: string; expiresAt: number } | null = null;
  private readonly apnsSessions = new Map<string, http2.ClientHttp2Session>();
  private readonly apnsIdleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private fcmToken: { token: string; expiresAt: number } | null = null;
  private fcmTokenInflight: Promise<string> | null = null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  onModuleDestroy() {
    for (const timer of this.apnsIdleTimers.values()) clearTimeout(timer);
    this.apnsIdleTimers.clear();
    for (const session of this.apnsSessions.values()) {
      try {
        session.close();
      } catch {
        /* ignore */
      }
    }
    this.apnsSessions.clear();
  }

  async send(target: PushTarget, content: PushContent): Promise<PushDeliveryOutcome> {
    if (target.platform === 'IOS') {
      if (!this.config.apns) return 'skipped';
      return this.sendApns(this.config.apns, target.token, content);
    }
    if (!this.config.fcm) return 'skipped';
    return this.sendFcm(this.config.fcm, target.token, content);
  }

  private getApnsJwt(apns: ApnsConfig, nowMs = Date.now()): string {
    if (this.apnsJwt && this.apnsJwt.expiresAt > nowMs) return this.apnsJwt.token;
    const header = base64Url(JSON.stringify({ alg: 'ES256', kid: apns.keyId }));
    const claims = base64Url(JSON.stringify({ iss: apns.teamId, iat: Math.floor(nowMs / 1000) }));
    const unsigned = `${header}.${claims}`;
    const signature = cryptoSign('sha256', Buffer.from(unsigned), {
      key: apns.privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    const token = `${unsigned}.${base64Url(signature)}`;
    this.apnsJwt = { token, expiresAt: nowMs + APNS_JWT_CACHE_MS };
    return token;
  }

  private dropApnsSession(authority: string, target?: http2.ClientHttp2Session) {
    const current = this.apnsSessions.get(authority);
    if (target && current && current !== target) return;
    this.apnsSessions.delete(authority);
    const timer = this.apnsIdleTimers.get(authority);
    if (timer) {
      clearTimeout(timer);
      this.apnsIdleTimers.delete(authority);
    }
    try {
      (target ?? current)?.close();
    } catch {
      /* ignore */
    }
  }

  private touchApnsIdleTimer(authority: string, session: http2.ClientHttp2Session) {
    const prev = this.apnsIdleTimers.get(authority);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => this.dropApnsSession(authority, session), APNS_SESSION_IDLE_MS);
    timer.unref?.();
    this.apnsIdleTimers.set(authority, timer);
  }

  protected connectApns(authority: string): http2.ClientHttp2Session {
    return http2.connect(authority);
  }

  protected fetchHttp(input: string, init: RequestInit): Promise<Response> {
    return fetch(input, init);
  }

  private getApnsSession(authority: string): http2.ClientHttp2Session {
    const existing = this.apnsSessions.get(authority);
    if (existing && !existing.closed && !existing.destroyed) {
      this.touchApnsIdleTimer(authority, existing);
      return existing;
    }
    if (existing) this.dropApnsSession(authority, existing);

    const session = this.connectApns(authority);
    session.on('error', (error) => {
      this.logger.warn(`APNs session error (${authority}): ${error.message}`);
      this.dropApnsSession(authority, session);
    });
    session.on('close', () => this.dropApnsSession(authority, session));
    session.on('goaway', () => this.dropApnsSession(authority, session));
    session.on('frameError', () => this.dropApnsSession(authority, session));
    this.apnsSessions.set(authority, session);
    this.touchApnsIdleTimer(authority, session);
    return session;
  }

  private async sendApns(apns: ApnsConfig, deviceToken: string, content: PushContent): Promise<PushDeliveryOutcome> {
    const first = await this.sendApnsToAuthority(apns, apns.sandbox, deviceToken, content);
    // A single .p8 key serves both production (TestFlight / App Store) and sandbox (Xcode USB debug).
    // When a USB debug token hits production APNs (or vice versa), Apple returns 400 BadDeviceToken;
    // try the opposite environment once before treating the token as invalid.
    if (first === 'bad_env_or_token') {
      const second = await this.sendApnsToAuthority(apns, !apns.sandbox, deviceToken, content);
      return second === 'bad_env_or_token' ? 'unregistered' : second;
    }
    return first;
  }

  private sendApnsToAuthority(
    apns: ApnsConfig,
    sandbox: boolean,
    deviceToken: string,
    content: PushContent,
  ): Promise<PushDeliveryOutcome | 'bad_env_or_token'> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (outcome: PushDeliveryOutcome | 'bad_env_or_token') => {
        if (settled) return;
        settled = true;
        resolve(outcome);
      };

      let jwt: string;
      try {
        jwt = this.getApnsJwt(apns);
      } catch (error) {
        this.logger.warn(`APNs JWT signing failed: ${(error as Error).message}`);
        return done('failed');
      }

      const authority = sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
      let client: http2.ClientHttp2Session;
      try {
        client = this.getApnsSession(authority);
      } catch (error) {
        this.logger.warn(`APNs connection failed: ${(error as Error).message}`);
        return done('failed');
      }

      const body = JSON.stringify({
        aps: {
          alert: { title: content.title, body: content.body },
          sound: 'default',
        },
        path: content.path,
        kind: content.kind,
      });

      let req: http2.ClientHttp2Stream;
      try {
        req = client.request({
          ':method': 'POST',
          ':path': `/3/device/${encodeURIComponent(deviceToken)}`,
          authorization: `bearer ${jwt}`,
          'apns-topic': apns.bundleId,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'content-type': 'application/json',
        });
      } catch (error) {
        this.logger.warn(`APNs stream open failed: ${(error as Error).message}`);
        this.dropApnsSession(authority, client);
        return done('failed');
      }

      let status = 0;
      let responseText = '';
      req.setEncoding('utf8');
      req.setTimeout(REQUEST_TIMEOUT_MS, () => {
        try {
          req.close(http2.constants.NGHTTP2_CANCEL);
        } catch {
          /* ignore */
        }
        done('failed');
      });
      req.on('response', (headers) => {
        status = Number(headers[':status'] ?? 0);
      });
      req.on('data', (chunk: string) => {
        if (responseText.length < 2048) responseText += chunk;
      });
      req.on('error', (error) => {
        this.logger.warn(`APNs request failed: ${error.message}`);
        done('failed');
      });
      req.on('close', () => {
        if (!settled) done('failed');
      });
      req.on('end', () => {
        if (status === 200) return done('sent');
        let reason = '';
        try {
          reason = (JSON.parse(responseText) as { reason?: string }).reason ?? '';
        } catch {
          /* ignore */
        }
        if (status === 400 && reason === 'BadDeviceToken') {
          return done('bad_env_or_token');
        }
        if (status === 410 || reason === 'Unregistered' || reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic') {
          return done('unregistered');
        }
        this.logger.warn(`APNs returned ${status} (${reason || 'unknown'})`);
        done('failed');
      });

      req.end(body);
    });
  }

  private async getFcmAccessToken(fcm: FcmConfig, nowMs = Date.now()): Promise<string> {
    if (this.fcmToken && this.fcmToken.expiresAt - FCM_TOKEN_REFRESH_MARGIN_MS > nowMs) {
      return this.fcmToken.token;
    }
    if (this.fcmTokenInflight) return this.fcmTokenInflight;

    const refresh = (async () => {
      const iat = Math.floor(nowMs / 1000);
      const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
      const claims = base64Url(
        JSON.stringify({
          iss: fcm.clientEmail,
          scope: 'https://www.googleapis.com/auth/firebase.messaging',
          aud: 'https://oauth2.googleapis.com/token',
          iat,
          exp: iat + 3600,
        }),
      );
      const unsigned = `${header}.${claims}`;
      const signer = createSign('RSA-SHA256');
      signer.update(unsigned);
      const assertion = `${unsigned}.${signer.sign(fcm.privateKey, 'base64url')}`;

      const response = await this.fetchHttp('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`OAuth2 token exchange HTTP ${response.status}`);
      const data = (await response.json()) as { access_token: string; expires_in?: number };
      const ttlMs = Math.max(300, data.expires_in ?? 3600) * 1000;
      this.fcmToken = { token: data.access_token, expiresAt: nowMs + ttlMs };
      return data.access_token;
    })();

    this.fcmTokenInflight = refresh;
    try {
      return await refresh;
    } finally {
      if (this.fcmTokenInflight === refresh) this.fcmTokenInflight = null;
    }
  }

  private async sendFcm(fcm: FcmConfig, deviceToken: string, content: PushContent): Promise<PushDeliveryOutcome> {
    try {
      const accessToken = await this.getFcmAccessToken(fcm);
      const response = await this.fetchHttp(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(fcm.projectId)}/messages:send`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token: deviceToken,
            notification: { title: content.title, body: content.body },
            data: { path: content.path, kind: content.kind },
            android: {
              priority: 'high',
              notification: { sound: 'default' },
            },
          },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.ok) return 'sent';
      const bodyText = await response.text().catch(() => '');
      if (response.status === 404 || bodyText.includes('UNREGISTERED') || bodyText.includes('registration-token-not-registered')) {
        return 'unregistered';
      }
      this.logger.warn(`FCM returned ${response.status}`);
      return 'failed';
    } catch (error) {
      this.logger.warn(`FCM push failed: ${(error as Error).message}`);
      return 'failed';
    }
  }
}

/** Deterministic in-memory sender for unit and DB integration tests. */
export class CapturingPushSender implements PushSender {
  sent: { target: PushTarget; content: PushContent }[] = [];
  unregisteredTokens = new Set<string>();

  async send(target: PushTarget, content: PushContent): Promise<PushDeliveryOutcome> {
    if (this.unregisteredTokens.has(target.token)) return 'unregistered';
    this.sent.push({ target, content });
    return 'sent';
  }

  reset() {
    this.sent = [];
    this.unregisteredTokens.clear();
  }
}
