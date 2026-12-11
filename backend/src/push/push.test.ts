import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../config';
import { clientOf } from '../observability/telemetry';
import { buildNotificationPush, buildPoolOrderPush } from './push-copy';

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
