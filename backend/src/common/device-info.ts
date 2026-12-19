import { clientOf, type Client } from '../observability/telemetry';

export interface RequestClientMeta {
  userAgent: string | null;
  client: Client;
  appVersion: string | null;
  appBuild: number | null;
  ipRegion?: string | null;
}

export interface SessionDeviceInput {
  client: string | null;
  appVersion: string | null;
  appBuild: number | null;
  ipRegion?: string | null;
  userAgent: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  pushTokens?: { platform: 'IOS' | 'ANDROID'; appVersion: string | null }[];
}

export interface UserDeviceInfo {
  client: Client;
  clientLabel: string;
  appVersion: string | null;
  appBuild: number | null;
  versionLabel: string | null;
  deviceModel: string | null;
  osLabel: string | null;
  deviceLabel: string | null;
  ipRegion: string | null;
  active: boolean;
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  pushEnabled: boolean;
  lastSeenAt: string;
  createdAt: string;
  userAgent: string | null;
}

const KNOWN_CLIENTS = new Set<Client>(['IOS_APP', 'ANDROID_APP', 'WECHAT', 'WHATSAPP', 'BROWSER', 'NONE']);
const VERSION_PATTERN = /^[0-9A-Za-z._-]{1,32}$/;
const BUILD_PATTERN = /^\d{1,9}$/;
const IGNORED_ANDROID_TOKENS = new Set(['K', 'wv', 'Mobile', 'Linux', 'U']);
const LOCALE_TOKEN_PATTERN = /^[a-z]{2}(?:-[a-z]{2})?$/i;

function firstHeader(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

export function extractClientMeta(
  headers: Record<string, string | string[] | undefined>,
  rawIpRegion?: string | null,
): RequestClientMeta {
  const rawUserAgent = firstHeader(headers['user-agent']);
  const userAgent = rawUserAgent ? rawUserAgent.slice(0, 300) : null;
  const client = clientOf(userAgent ?? undefined, headers['x-md-client']);
  const isNative = client === 'IOS_APP' || client === 'ANDROID_APP';

  const rawVersion = firstHeader(headers['x-md-app-version']);
  const appVersion = isNative && rawVersion && VERSION_PATTERN.test(rawVersion) ? rawVersion : null;

  const rawBuild = firstHeader(headers['x-md-app-build']);
  let appBuild: number | null = null;
  if (isNative && rawBuild && BUILD_PATTERN.test(rawBuild)) {
    const parsed = Number.parseInt(rawBuild, 10);
    if (Number.isSafeInteger(parsed) && parsed > 0) appBuild = parsed;
  }

  const trimmedRegion = rawIpRegion?.trim();
  const ipRegion = trimmedRegion ? trimmedRegion.slice(0, 80) : null;

  return { userAgent, client, appVersion, appBuild, ipRegion };
}

export function formatAppVersion(version: string | null | undefined, build: number | null | undefined): string | null {
  const v = version?.trim() || null;
  const b = typeof build === 'number' && Number.isFinite(build) && build > 0 ? build : null;
  if (v && b) return `v${v} (${b})`;
  if (v) return `v${v}`;
  if (b) return `Build ${b}`;
  return null;
}

export function parseUserAgentDevice(userAgent: string | null | undefined): {
  deviceModel: string | null;
  osLabel: string | null;
  deviceLabel: string | null;
  browserName: string | null;
  browserVersion: string | null;
} {
  if (!userAgent) {
    return { deviceModel: null, osLabel: null, deviceLabel: null, browserName: null, browserVersion: null };
  }

  let deviceModel: string | null = null;
  let osLabel: string | null = null;

  if (/iPad/i.test(userAgent)) {
    deviceModel = 'iPad';
    const osMatch = /CPU OS (\d+(?:_\d+){0,2})/i.exec(userAgent);
    if (osMatch) osLabel = `iPadOS ${osMatch[1].replace(/_/g, '.')}`;
  } else if (/iPhone/i.test(userAgent)) {
    deviceModel = 'iPhone';
    const osMatch = /CPU iPhone OS (\d+(?:_\d+){0,2})/i.exec(userAgent);
    if (osMatch) osLabel = `iOS ${osMatch[1].replace(/_/g, '.')}`;
  } else if (/iPod/i.test(userAgent)) {
    deviceModel = 'iPod';
    const osMatch = /CPU iPhone OS (\d+(?:_\d+){0,2})/i.exec(userAgent);
    if (osMatch) osLabel = `iOS ${osMatch[1].replace(/_/g, '.')}`;
  } else if (/(?:OpenHarmony|HarmonyOS)\s+(\d+(?:\.\d+)?)/i.test(userAgent)) {
    const osMatch = /(?:OpenHarmony|HarmonyOS)\s+(\d+(?:\.\d+)?)/i.exec(userAgent);
    if (osMatch) osLabel = `HarmonyOS ${osMatch[1]}`;
    deviceModel = /Tablet/i.test(userAgent) ? 'HarmonyOS 平板' : 'HarmonyOS 手機';
  } else if (/Android\s+(\d+(?:\.\d+)?)/i.test(userAgent)) {
    const osMatch = /Android\s+(\d+(?:\.\d+)?)/i.exec(userAgent);
    if (osMatch) osLabel = `Android ${osMatch[1]}`;
    const modelMatch = /Android [^;)]+;\s*([^;)]+)/i.exec(userAgent);
    if (modelMatch) {
      const candidate = modelMatch[1].replace(/\s+Build\/.*$/i, '').trim();
      if (
        candidate &&
        candidate.length <= 40 &&
        !IGNORED_ANDROID_TOKENS.has(candidate) &&
        !LOCALE_TOKEN_PATTERN.test(candidate)
      ) {
        deviceModel = candidate;
      }
    }
  } else if (/Macintosh|Mac OS X/i.test(userAgent)) {
    deviceModel = 'Mac';
    const osMatch = /Mac OS X (\d+[._]\d+(?:[._]\d+)?)/i.exec(userAgent);
    if (osMatch) osLabel = `macOS ${osMatch[1].replace(/_/g, '.')}`;
  } else if (/Windows NT (\d+\.\d+)/i.test(userAgent)) {
    const osMatch = /Windows NT (\d+\.\d+)/i.exec(userAgent);
    deviceModel = 'Windows';
    osLabel = osMatch?.[1] === '10.0' ? 'Windows 10/11' : 'Windows';
  } else if (/Linux/i.test(userAgent)) {
    deviceModel = 'Linux';
    osLabel = 'Linux';
  }

  let deviceLabel: string | null = null;
  if (deviceModel && osLabel) {
    deviceLabel = deviceModel === osLabel ? osLabel : `${deviceModel} · ${osLabel}`;
  } else {
    deviceLabel = deviceModel ?? osLabel ?? null;
  }

  let browserName: string | null = null;
  let browserVersion: string | null = null;
  const wechatMatch = /MicroMessenger\/(\d+(?:\.\d+){1,2})/i.exec(userAgent);
  const whatsappMatch = /WhatsApp\/(\d+(?:\.\d+){1,2})/i.exec(userAgent);
  const edgeMatch = /Edg(?:A|iOS)?\/(\d+(?:\.\d+)?)/i.exec(userAgent);
  const firefoxMatch = /(?:FxiOS|Firefox)\/(\d+)/i.exec(userAgent);
  const chromeMatch = /(?:CriOS|Chrome)\/(\d+)/i.exec(userAgent);
  const safariMatch = /Version\/(\d+(?:\.\d+)?).*Safari\//i.exec(userAgent);

  if (wechatMatch) {
    browserName = '微信';
    browserVersion = wechatMatch[1];
  } else if (whatsappMatch) {
    browserName = 'WhatsApp';
    browserVersion = whatsappMatch[1];
  } else if (edgeMatch) {
    browserName = 'Edge';
    browserVersion = edgeMatch[1];
  } else if (firefoxMatch) {
    browserName = 'Firefox';
    browserVersion = firefoxMatch[1];
  } else if (chromeMatch && !/\bwv\b/i.test(userAgent)) {
    browserName = 'Chrome';
    browserVersion = chromeMatch[1];
  } else if (safariMatch) {
    browserName = 'Safari';
    browserVersion = safariMatch[1];
  }

  return { deviceModel, osLabel, deviceLabel, browserName, browserVersion };
}

function clientLabelOf(client: Client, browserName: string | null): string {
  switch (client) {
    case 'IOS_APP':
      return 'iOS App';
    case 'ANDROID_APP':
      return 'Android App';
    case 'WECHAT':
      return '微信內';
    case 'WHATSAPP':
      return 'WhatsApp 內';
    case 'BROWSER':
      return browserName ?? '其他瀏覽器';
    default:
      return '未知裝置';
  }
}

export function describeSessionDevice(session: SessionDeviceInput, now = new Date()): UserDeviceInfo {
  const pushToken = session.pushTokens?.[0] ?? null;
  let client: Client;
  if (session.client && KNOWN_CLIENTS.has(session.client as Client)) {
    client = session.client as Client;
  } else if (pushToken) {
    client = pushToken.platform === 'IOS' ? 'IOS_APP' : 'ANDROID_APP';
  } else {
    client = clientOf(session.userAgent ?? undefined);
  }

  const appVersion = session.appVersion ?? pushToken?.appVersion ?? null;
  const appBuild = session.appBuild ?? null;
  const parsed = parseUserAgentDevice(session.userAgent);
  const clientLabel = clientLabelOf(client, parsed.browserName);

  let versionLabel: string | null = null;
  if (client === 'IOS_APP' || client === 'ANDROID_APP') {
    versionLabel = formatAppVersion(appVersion, appBuild);
  } else if (parsed.browserName && parsed.browserVersion) {
    versionLabel = `${parsed.browserName} ${parsed.browserVersion}`;
  }

  const status: UserDeviceInfo['status'] = session.revokedAt
    ? 'REVOKED'
    : session.expiresAt <= now
      ? 'EXPIRED'
      : 'ACTIVE';

  return {
    client,
    clientLabel,
    appVersion,
    appBuild,
    versionLabel,
    deviceModel: parsed.deviceModel,
    osLabel: parsed.osLabel,
    deviceLabel: parsed.deviceLabel,
    ipRegion: session.ipRegion?.trim() || null,
    active: status === 'ACTIVE',
    status,
    pushEnabled: Boolean(pushToken),
    lastSeenAt: session.lastSeenAt.toISOString(),
    createdAt: session.createdAt.toISOString(),
    userAgent: session.userAgent,
  };
}
