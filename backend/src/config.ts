export interface ApnsConfig {
  keyId: string;
  teamId: string;
  bundleId: string;
  privateKey: string;
  sandbox: boolean;
}

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface AppConfig {
  port: number;
  isProduction: boolean;
  publicBaseUrl: string;
  /** Exact cross-origin allowlist for Capacitor native App origins (capacitor://localhost, https://localhost). */
  corsOrigins: string[];
  otpPepper: string;
  /** Print sign-in codes to the log instead of sending SMS. Never true in production. */
  devLogOtp: boolean;
  sessionCookieSecure: boolean;
  /** Key for provider secrets stored in the database (base64, 32 bytes). */
  dataEncryptionKey: string;
  /**
   * Where 客服 pictures and videos (and 名片頁 photos) are kept: a private Cloud
   * Storage bucket, or a directory. On Cloud Run only the bucket will do, because
   * an instance's own disk is lost whenever it stops; on a server (deploy/hostkvm)
   * the directory is a persistent disk that is backed up every day.
   */
  supportMediaBucket: string | null;
  supportMediaDir: string | null;
  /**
   * 客服 is MasterBox Chat Box's website widget (2026-11-18). Its App ID and signing secret let the
   * API sign a signed-in driver's credential, so MasterBox knows who they are. Without them every
   * driver chats as an anonymous visitor. The secret never leaves this server.
   */
  masterboxAppId: string | null;
  masterboxSigningSecret: string | null;
  /**
   * The same key's API key (2026-11-20): drivers' details are kept up to date in MasterBox, and a deleted
   * account's MasterBox data goes with it. Without it nothing is sent to MasterBox.
   */
  masterboxApiKey: string | null;
  /** The webhook's signing secret (whsec_...): 客服 replies become notifications. Without it the webhook is closed. */
  masterboxWebhookSecret: string | null;
  /** Apple Push Notification service (.p8 HTTP/2 JWT); null when not configured. */
  apns: ApnsConfig | null;
  /** Trusted proxy hop count for Express `trust proxy` (web nginx sets X-Forwarded-For to restored $remote_addr = 1 hop). */
  trustProxyHops: number | boolean;
  /** Google Firebase Cloud Messaging HTTP v1 service account; null when not configured. */
  fcm: FcmConfig | null;
}

function normalizePem(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (trimmed.includes('-----BEGIN ')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  // Also accept single-line base64 of the .p8 / PEM file (safe for Docker Compose env_file without quotes/escapes).
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
    if (decoded.includes('-----BEGIN ')) return decoded;
  } catch {
    /* fall through */
  }
  return trimmed.replace(/\\n/g, '\n');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const isProduction = env.NODE_ENV === 'production';
  const otpPepper = env.OTP_PEPPER ?? '';
  if (isProduction && otpPepper.length < 32) {
    throw new Error('OTP_PEPPER must be set to at least 32 characters in production');
  }
  const dataEncryptionKey = env.DATA_ENCRYPTION_KEY ?? '';
  if (isProduction && Buffer.from(dataEncryptionKey, 'base64').length !== 32) {
    throw new Error('DATA_ENCRYPTION_KEY must be a base64-encoded 32-byte key in production');
  }
  const extraOrigins = (env.APP_CORS_ORIGINS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const corsOrigins = [
    ...new Set([
      'capacitor://localhost',
      'https://localhost',
      ...(!isProduction ? ['http://localhost:5180', 'http://localhost:5181'] : []),
      ...extraOrigins,
    ]),
  ];

  const apnsKeyId = env.APNS_KEY_ID?.trim() || null;
  const apnsTeamId = env.APNS_TEAM_ID?.trim() || null;
  const apnsPrivateKey = normalizePem(env.APNS_PRIVATE_KEY);
  const apns: ApnsConfig | null =
    apnsKeyId && apnsTeamId && apnsPrivateKey
      ? {
          keyId: apnsKeyId,
          teamId: apnsTeamId,
          bundleId: env.APNS_BUNDLE_ID?.trim() || 'com.masterappinc.masterdriver',
          privateKey: apnsPrivateKey,
          sandbox: env.APNS_ENV ? env.APNS_ENV.trim() === 'sandbox' : !isProduction,
        }
      : null;

  const fcmProjectId = env.FCM_PROJECT_ID?.trim() || null;
  const fcmClientEmail = env.FCM_CLIENT_EMAIL?.trim() || null;
  const fcmPrivateKey = normalizePem(env.FCM_PRIVATE_KEY);
  const fcm: FcmConfig | null =
    fcmProjectId && fcmClientEmail && fcmPrivateKey
      ? { projectId: fcmProjectId, clientEmail: fcmClientEmail, privateKey: fcmPrivateKey }
      : null;

  const rawHops = env.TRUST_PROXY_HOPS?.trim();
  const parsedHops = rawHops ? Number(rawHops) : NaN;
  const trustProxyHops =
    rawHops === 'true' ? true : rawHops === 'false' ? false : Number.isInteger(parsedHops) && parsedHops >= 1 ? parsedHops : 1;

  return {
    port: Number(env.PORT ?? 3020),
    isProduction,
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? 'http://localhost:5180').replace(/\/+$/, ''),
    corsOrigins,
    otpPepper: otpPepper || 'local-development-pepper',
    devLogOtp: !isProduction && env.DEV_LOG_OTP === 'true',
    sessionCookieSecure: env.SESSION_COOKIE_SECURE === 'true',
    dataEncryptionKey: dataEncryptionKey || 'local-development-only-key',
    supportMediaBucket: env.SUPPORT_MEDIA_BUCKET?.trim() || null,
    supportMediaDir: env.SUPPORT_MEDIA_DIR?.trim() || null,
    masterboxAppId: env.MASTERBOX_APP_ID?.trim() || null,
    masterboxSigningSecret: env.MASTERBOX_SIGNING_SECRET?.trim() || null,
    masterboxApiKey: env.MASTERBOX_API_KEY?.trim() || null,
    masterboxWebhookSecret: env.MASTERBOX_WEBHOOK_SECRET?.trim() || null,
    apns,
    fcm,
    trustProxyHops,
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
