/**
 * 下載 App 提示 (web only): the banner on the driver home and the 我的 line both lead to the static
 * download page, which already handles WeChat's "open in browser" guide and the APK steps.
 * Closing the banner hides it for 3 days, then it comes back; the 我的 line never goes away.
 */
export const APP_DOWNLOAD_URL = '/download/';
export const APP_DOWNLOAD_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000;
export const APP_DOWNLOAD_DISMISSED_KEY = 'md-app-download-dismissed-at';

/** True unless the banner was closed less than 3 days ago. An unreadable or future time shows it again. */
export function appDownloadBannerDue(now: number, storage: Pick<Storage, 'getItem'> | null): boolean {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(APP_DOWNLOAD_DISMISSED_KEY) ?? null;
  } catch {
    return true;
  }
  const dismissedAt = raw === null ? Number.NaN : Number(raw);
  if (!Number.isFinite(dismissedAt) || dismissedAt > now) return true;
  return now - dismissedAt >= APP_DOWNLOAD_COOLDOWN_MS;
}

export function dismissAppDownloadBanner(now: number, storage: Pick<Storage, 'setItem'> | null) {
  try {
    storage?.setItem(APP_DOWNLOAD_DISMISSED_KEY, String(now));
  } catch {
    /* private mode: the banner simply returns next visit */
  }
}

export const appDownloadStorage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
