import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import * as http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { loadConfig } from '../config';
import { clientOf } from '../observability/telemetry';
import { buildNotificationPush, buildPoolOrderPush } from './push-copy';
import { LivePushSender } from './push-sender';

test('clientOf identifies native iOS and Android Apps from X-MD-Client before User-Agent', () => {
  const iosWebViewUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';
  const androidWebViewUa = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36';
  assert.equal(clientOf(iosWebViewUa, 'ios'), 'IOS_APP');
  assert.equal(clientOf(androidWebViewUa, 'android'), 'ANDROID_APP');
  assert.equal(clientOf(`${iosWebViewUa} MicroMessenger/8.0.50`), 'WECHAT');
  assert.equal(clientOf(`${iosWebViewUa} WhatsApp/2.24`), 'WHATSAPP');
  assert.equal(clientOf(iosWebViewUa), 'BROWSER');
  assert.equal(clientOf(undefined), 'NONE');
});

test('loadConfig keeps production CORS allowlist strictly limited to Capacitor native origins', () => {
  const prod = loadConfig({
    NODE_ENV: 'production',
    OTP_PEPPER: '12345678901234567890123456789012',
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  });
  assert.deepEqual(prod.corsOrigins, ['capacitor://localhost', 'https://localhost']);

  const dev = loadConfig({ NODE_ENV: 'development' });
  assert.ok(dev.corsOrigins.includes('capacitor://localhost'));
  assert.ok(dev.corsOrigins.includes('https://localhost'));
  assert.ok(dev.corsOrigins.includes('http://localhost:5180'));
});

test('loadConfig parses APNs .p8 private keys from both escaped PEM and single-line base64', () => {
  const samplePem = '-----BEGIN PRIVATE KEY-----\nMIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwBH\n-----END PRIVATE KEY-----';
  const fromEscaped = loadConfig({
    NODE_ENV: 'production',
    OTP_PEPPER: '12345678901234567890123456789012',
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    APNS_KEY_ID: 'ABC1234567',
    APNS_TEAM_ID: 'YU6GT6HQJ8',
    APNS_PRIVATE_KEY: samplePem.replace(/\n/g, '\\n'),
  });
  assert.equal(fromEscaped.apns?.keyId, 'ABC1234567');
  assert.equal(fromEscaped.apns?.teamId, 'YU6GT6HQJ8');
  assert.equal(fromEscaped.apns?.bundleId, 'com.masterappinc.masterdriver');
  assert.equal(fromEscaped.apns?.sandbox, false);
  assert.equal(fromEscaped.apns?.privateKey, samplePem);

  const fromBase64 = loadConfig({
    NODE_ENV: 'production',
    OTP_PEPPER: '12345678901234567890123456789012',
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    APNS_KEY_ID: 'ABC1234567',
    APNS_TEAM_ID: 'YU6GT6HQJ8',
    APNS_PRIVATE_KEY: Buffer.from(`${samplePem}\n`, 'utf8').toString('base64'),
  });
  assert.equal(fromBase64.apns?.privateKey, samplePem);
});

test('buildNotificationPush and buildPoolOrderPush localize Traditional/Simplified Chinese and compute deep-link paths without leaking phones', () => {
  const pickupAt = new Date('2026-10-15T06:30:00.000Z'); // 14:30 HK time
  const claimedHant = buildNotificationPush(
    { kind: 'ORDER_CLAIMED', orderId: 'ord_1', summary: '香港國際機場 至 深圳灣口岸', pickupAt },
    'zh-Hant',
  );
  assert.equal(claimedHant.title, '你出的單有司機接了');
  assert.equal(claimedHant.path, '/app/orders/ord_1');
  assert.ok(claimedHant.body.includes('10/15'));
  assert.ok(claimedHant.body.includes('香港國際機場 至 深圳灣口岸'));

  const reopenedHans = buildNotificationPush(
    { kind: 'ORDER_REOPENED', orderId: 'ord_1', summary: '罗湖 至 机场', pickupAt },
    'zh-Hans',
  );
  assert.equal(reopenedHans.title, '出单者已改派你接的单');
  assert.equal(reopenedHans.path, '/app/notifications');

  const support = buildNotificationPush({ kind: 'SUPPORT_REPLY', summary: '' }, 'zh-Hans');
  assert.equal(support.title, '客服回复了你');
  assert.equal(support.path, '/support');

  const pool = buildPoolOrderPush(
    {
      code: 'AB12CD34EF',
      origin: '香港國際機場',
      destination: '深圳灣口岸',
      pickupAt,
      driverPriceMinor: 85000,
      driverCurrency: 'HKD',
    },
    'zh-Hant',
    false,
  );
  assert.equal(pool.title, '接單池有新單');
  assert.equal(pool.path, '/o/AB12CD34EF');
  assert.ok(pool.body.includes('HK$850'));
});

test('LivePushSender multiplexes concurrent APNs pushes over one HTTP/2 session and deduplicates FCM OAuth2 refreshes', async () => {
  const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const apnsPem = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const fcmPem = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  let serverSessions = 0;
  let serverRequests = 0;
  const server = http2.createServer();
  server.on('session', () => {
    serverSessions += 1;
  });
  server.on('stream', (stream, headers) => {
    serverRequests += 1;
    const path = String(headers[':path'] ?? '');
    if (path.includes('gone_tok')) {
      stream.respond({ ':status': 410 });
      stream.end(JSON.stringify({ reason: 'Unregistered' }));
      return;
    }
    stream.respond({ ':status': 200 });
    stream.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  let oauthCalls = 0;
  let fcmSendCalls = 0;
  const config = {
    ...loadConfig({ NODE_ENV: 'development' }),
    apns: {
      keyId: 'KID1234567',
      teamId: 'TID1234567',
      bundleId: 'com.masterappinc.masterdriver',
      privateKey: apnsPem,
      sandbox: false,
    },
    fcm: {
      projectId: 'md-test-proj',
      clientEmail: 'firebase@md-test-proj.iam.gserviceaccount.com',
      privateKey: fcmPem,
    },
  };

  class TestableLivePushSender extends LivePushSender {
    protected override connectApns(_authority: string): http2.ClientHttp2Session {
      return http2.connect(`http://127.0.0.1:${port}`);
    }
    protected override async fetchHttp(input: string): Promise<Response> {
      if (input.includes('oauth2.googleapis.com/token')) {
        oauthCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return Response.json({ access_token: 'fcm-token-1', expires_in: 3600 });
      }
      fcmSendCalls += 1;
      return Response.json({ name: 'projects/md-test-proj/messages/1' });
    }
  }

  const sender = new TestableLivePushSender(config);
  const content = { title: '接單池有新單', body: '測試路線', path: '/o/TEST', kind: 'POOL_NEW_ORDER' };
  try {
    const iosResults = await Promise.all([
      sender.send({ platform: 'IOS', token: 'ios_tok_1' }, content),
      sender.send({ platform: 'IOS', token: 'ios_tok_2' }, content),
      sender.send({ platform: 'IOS', token: 'ios_tok_3' }, content),
      sender.send({ platform: 'IOS', token: 'gone_tok' }, content),
    ]);
    assert.deepEqual(iosResults, ['sent', 'sent', 'sent', 'unregistered']);
    assert.equal(serverSessions, 1, 'all 4 APNs streams multiplexed over 1 HTTP/2 connection');
    assert.equal(serverRequests, 4);

    const androidResults = await Promise.all([
      sender.send({ platform: 'ANDROID', token: 'and_tok_1' }, content),
      sender.send({ platform: 'ANDROID', token: 'and_tok_2' }, content),
      sender.send({ platform: 'ANDROID', token: 'and_tok_3' }, content),
    ]);
    assert.deepEqual(androidResults, ['sent', 'sent', 'sent']);
    assert.equal(oauthCalls, 1, 'concurrent FCM pushes share 1 single-flight OAuth2 refresh');
    assert.equal(fcmSendCalls, 3);
  } finally {
    sender.onModuleDestroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
