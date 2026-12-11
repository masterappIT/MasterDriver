import { createSign, sign as cryptoSign } from 'node:crypto';
import * as http2 from 'node:http2';
import { Inject, Injectable, Logger } from '@nestjs/common';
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
const FCM_TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 8_000;

function base64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/**
 * Direct APNs (HTTP/2 + .p8 ES256 JWT) and Google FCM HTTP v1 (RS256 service account OAuth2)
 * sender using Node.js built-ins only—zero external SDK bloat. Any network or credential error
 * is caught and reported as `'failed'` so primary order/booking workflows never fail.
 */
@Injectable()
export class LivePushSender implements PushSender {
  private readonly logger = new Logger(LivePushSender.name);
  private apnsJwt: { token: string; expiresAt: number } | null = null;
  private fcmToken: { token: string; expiresAt: number } | null = null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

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
      const done = (outcome: PushDeliveryOutcome | 'bad_env_or_token', client?: http2.ClientHttp2Session) => {
        if (settled) return;
        settled = true;
        try {
          client?.close();
        } catch {
          /* ignore */
        }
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
      const client = http2.connect(authority);
      client.setTimeout(REQUEST_TIMEOUT_MS, () => done('failed', client));
      client.on('error', (error) => {
        this.logger.warn(`APNs connection failed: ${error.message}`);
        done('failed', client);
      });

      const body = JSON.stringify({
        aps: {
          alert: { title: content.title, body: content.body },
          sound: 'default',
        },
        path: content.path,
        kind: content.kind,
      });

      const req = client.request({
        ':method': 'POST',
        ':path': `/3/device/${encodeURIComponent(deviceToken)}`,
        authorization: `bearer ${jwt}`,
        'apns-topic': apns.bundleId,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'content-type': 'application/json',
      });

      let status = 0;
      let responseText = '';
      req.setEncoding('utf8');
      req.setTimeout(REQUEST_TIMEOUT_MS, () => {
        req.close();
        done('failed', client);
      });
      req.on('response', (headers) => {
        status = Number(headers[':status'] ?? 0);
      });
      req.on('data', (chunk: string) => {
        if (responseText.length < 2048) responseText += chunk;
      });
      req.on('error', (error) => {
        this.logger.warn(`APNs request failed: ${error.message}`);
        done('failed', client);
      });
      req.on('end', () => {
        if (status === 200) return done('sent', client);
        let reason = '';
        try {
          reason = (JSON.parse(responseText) as { reason?: string }).reason ?? '';
        } catch {
          /* ignore */
        }
        if (status === 400 && reason === 'BadDeviceToken') {
          return done('bad_env_or_token', client);
        }
        if (status === 410 || reason === 'Unregistered' || reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic') {
          return done('unregistered', client);
        }
        this.logger.warn(`APNs returned ${status} (${reason || 'unknown'})`);
        done('failed', client);
      });

      req.end(body);
    });
  }

  private async getFcmAccessToken(fcm: FcmConfig, nowMs = Date.now()): Promise<string> {
    if (this.fcmToken && this.fcmToken.expiresAt - FCM_TOKEN_REFRESH_MARGIN_MS > nowMs) {
      return this.fcmToken.token;
    }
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

    const response = await fetch('https://oauth2.googleapis.com/token', {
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
  }

  private async sendFcm(fcm: FcmConfig, deviceToken: string, content: PushContent): Promise<PushDeliveryOutcome> {
    try {
      const accessToken = await this.getFcmAccessToken(fcm);
      const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(fcm.projectId)}/messages:send`, {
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
