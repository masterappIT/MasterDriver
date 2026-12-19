import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describeSessionDevice,
  extractClientMeta,
  formatAppVersion,
  parseUserAgentDevice,
  type SessionDeviceInput,
} from './device-info';

const NOW = new Date('2026-12-20T01:00:00.000Z');
const FUTURE = new Date('2027-06-01T00:00:00.000Z');
const PAST = new Date('2026-12-01T00:00:00.000Z');

function baseSession(overrides: Partial<SessionDeviceInput> = {}): SessionDeviceInput {
  return {
    client: null,
    appVersion: null,
    appBuild: null,
    userAgent: null,
    createdAt: PAST,
    lastSeenAt: NOW,
    expiresAt: FUTURE,
    revokedAt: null,
    ...overrides,
  };
}

test('extractClientMeta extracts native app version/build only for native clients and validates format', () => {
  const ios = extractClientMeta(
    {
      'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15',
      'x-md-client': 'ios',
      'x-md-app-version': '1.2.3',
      'x-md-app-build': '14',
    },
    '  香港  ',
  );
  assert.deepEqual(ios, {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15',
    client: 'IOS_APP',
    appVersion: '1.2.3',
    appBuild: 14,
    ipRegion: '香港',
  });

  // Web clients must ignore spoofed native version/build headers
  const web = extractClientMeta({
    'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) MicroMessenger/8.0.55',
    'x-md-app-version': '9.9.9',
    'x-md-app-build': '999',
  });
  assert.equal(web.client, 'WECHAT');
  assert.equal(web.appVersion, null);
  assert.equal(web.appBuild, null);

  // Invalid version / build values are dropped cleanly
  const bad = extractClientMeta({
    'x-md-client': ['android'],
    'x-md-app-version': '1.0;drop',
    'x-md-app-build': '0',
  });
  assert.equal(bad.client, 'ANDROID_APP');
  assert.equal(bad.appVersion, null);
  assert.equal(bad.appBuild, null);
});

test('formatAppVersion handles version, build, both, and empty', () => {
  assert.equal(formatAppVersion('1.0.0', 13), 'v1.0.0 (13)');
  assert.equal(formatAppVersion('1.0.0', null), 'v1.0.0');
  assert.equal(formatAppVersion(null, 9), 'Build 9');
  assert.equal(formatAppVersion('', 0), null);
});

test('parseUserAgentDevice parses iOS, Android (including reduced UA), HarmonyOS, browsers, and desktop', () => {
  const iphoneWechat = parseUserAgentDevice(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.55(0x1800372e) NetType/WIFI',
  );
  assert.equal(iphoneWechat.deviceModel, 'iPhone');
  assert.equal(iphoneWechat.osLabel, 'iOS 18.2.1');
  assert.equal(iphoneWechat.deviceLabel, 'iPhone · iOS 18.2.1');
  assert.equal(iphoneWechat.browserName, '微信');
  assert.equal(iphoneWechat.browserVersion, '8.0.55');

  const ipad = parseUserAgentDevice(
    'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1',
  );
  assert.equal(ipad.deviceLabel, 'iPad · iPadOS 17.5');
  assert.equal(ipad.browserName, 'Safari');
  assert.equal(ipad.browserVersion, '17.5');

  const androidModel = parseUserAgentDevice(
    'Mozilla/5.0 (Linux; Android 14; SM-S9280 Build/UP1A.231005.007; wv) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36',
  );
  assert.equal(androidModel.deviceModel, 'SM-S9280');
  assert.equal(androidModel.osLabel, 'Android 14');
  assert.equal(androidModel.deviceLabel, 'SM-S9280 · Android 14');
  assert.equal(androidModel.browserName, null); // wv excluded

  // Reduced UA token "K" must not be treated as a phone model
  const androidReduced = parseUserAgentDevice(
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  );
  assert.equal(androidReduced.deviceModel, null);
  assert.equal(androidReduced.osLabel, 'Android 10');
  assert.equal(androidReduced.deviceLabel, 'Android 10');
  assert.equal(androidReduced.browserName, 'Chrome');
  assert.equal(androidReduced.browserVersion, '131');

  const harmony = parseUserAgentDevice(
    'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 ArkWeb/4.1.6.1 Mobile MicroMessenger/8.0.5',
  );
  assert.equal(harmony.deviceModel, 'HarmonyOS 手機');
  assert.equal(harmony.osLabel, 'HarmonyOS 5.0');
  assert.equal(harmony.browserName, '微信');
  assert.equal(harmony.browserVersion, '8.0.5');

  const whatsapp = parseUserAgentDevice(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) WhatsApp/2.24.22',
  );
  assert.equal(whatsapp.browserName, 'WhatsApp');
  assert.equal(whatsapp.browserVersion, '2.24.22');

  const macEdge = parseUserAgentDevice(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0',
  );
  assert.equal(macEdge.deviceLabel, 'Mac · macOS 10.15.7');
  assert.equal(macEdge.browserName, 'Edge');
  assert.equal(macEdge.browserVersion, '131.0');

  const win = parseUserAgentDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36');
  assert.equal(win.deviceLabel, 'Windows · Windows 10/11');
  assert.equal(win.browserName, 'Chrome');
  assert.equal(win.browserVersion, '130');
});

test('describeSessionDevice handles native App, legacy pushToken fallback, WeChat, revoked, and expired', () => {
  const native = describeSessionDevice(
    baseSession({
      client: 'IOS_APP',
      appVersion: '1.0.0',
      appBuild: 13,
      ipRegion: '中国 · 广东',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15',
      pushTokens: [{ platform: 'IOS', appVersion: '1.0.0' }],
    }),
    NOW,
  );
  assert.equal(native.clientLabel, 'iOS App');
  assert.equal(native.versionLabel, 'v1.0.0 (13)');
  assert.equal(native.deviceLabel, 'iPhone · iOS 18.3');
  assert.equal(native.ipRegion, '中国 · 广东');
  assert.equal(native.pushEnabled, true);
  assert.equal(native.active, true);
  assert.equal(native.status, 'ACTIVE');

  // Legacy session without client/appVersion but with pushToken
  const legacy = describeSessionDevice(
    baseSession({
      client: null,
      appVersion: null,
      appBuild: null,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; 23127PN0CC Build/UKQ1.230804.001; wv)',
      pushTokens: [{ platform: 'ANDROID', appVersion: '1.0.0' }],
    }),
    NOW,
  );
  assert.equal(legacy.client, 'ANDROID_APP');
  assert.equal(legacy.clientLabel, 'Android App');
  assert.equal(legacy.versionLabel, 'v1.0.0');
  assert.equal(legacy.deviceLabel, '23127PN0CC · Android 14');
  assert.equal(legacy.pushEnabled, true);

  const revoked = describeSessionDevice(
    baseSession({
      client: 'WECHAT',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) MicroMessenger/8.0.50',
      revokedAt: NOW,
    }),
    NOW,
  );
  assert.equal(revoked.clientLabel, '微信內');
  assert.equal(revoked.versionLabel, '微信 8.0.50');
  assert.equal(revoked.active, false);
  assert.equal(revoked.status, 'REVOKED');

  const expired = describeSessionDevice(baseSession({ expiresAt: PAST }), NOW);
  assert.equal(expired.client, 'NONE');
  assert.equal(expired.clientLabel, '未知裝置');
  assert.equal(expired.status, 'EXPIRED');
});
