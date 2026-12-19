/**
 * Thin runtime bridge over Capacitor 7's injected `window.Capacitor` object.
 * Keeps `web/` completely free of native npm bundle bloat on WeChat/WhatsApp web,
 * while calling real Swift/Kotlin plugins inside the iOS and Android App containers.
 */

export type NativePlatform = 'ios' | 'android';

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    Preferences?: {
      get(options: { key: string }): Promise<{ value: string | null }>;
      set(options: { key: string; value: string }): Promise<void>;
      remove(options: { key: string }): Promise<void>;
    };
    SplashScreen?: {
      hide(options?: { fadeOutDuration?: number }): Promise<void>;
    };
    StatusBar?: {
      setStyle(options: { style: 'DARK' | 'LIGHT' | 'DEFAULT' }): Promise<void>;
    };
    Haptics?: {
      impact(options: { style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }): Promise<void>;
      notification(options: { type: 'SUCCESS' | 'WARNING' | 'ERROR' }): Promise<void>;
    };
    Filesystem?: {
      writeFile(options: { path: string; data: string; directory: 'CACHE' }): Promise<{ uri: string }>;
    };
    Media?: {
      savePhoto(options: { path: string }): Promise<unknown>;
    };
    GallerySaver?: {
      saveImage(options: { dataUrl?: string; path?: string; filename?: string }): Promise<{ uri?: string }>;
      openNotificationSettings?(): Promise<void>;
      openExternalUrl?(options: { url: string }): Promise<void>;
    };
    MasterBoxSupport?: {
      openExternalUrl?(options: { url: string }): Promise<void>;
    };
    Share?: {
      share(options: { title?: string; text?: string; url?: string; files?: string[] }): Promise<unknown>;
    };
    App?: {
      getInfo?(): Promise<{ name?: string; id?: string; build?: string; version?: string }>;
      addListener(
        eventName: 'backButton',
        listenerFunc: (event: { canGoBack: boolean }) => void,
      ): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
      addListener(
        eventName: 'appStateChange',
        listenerFunc: (state: { isActive: boolean }) => void,
      ): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
      addListener(
        eventName: 'appUrlOpen',
        listenerFunc: (event: { url: string }) => void,
      ): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
      exitApp?: () => Promise<void>;
    };
    PushNotifications?: {
      checkPermissions(): Promise<{ receive: string }>;
      requestPermissions(): Promise<{ receive: string }>;
      register(): Promise<void>;
      addListener(
        eventName: 'registration',
        listenerFunc: (token: { value: string }) => void,
      ): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
      addListener(
        eventName: 'registrationError',
        listenerFunc: (error: unknown) => void,
      ): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
      addListener(
        eventName: 'pushNotificationActionPerformed',
        listenerFunc: (action: { notification?: { data?: Record<string, unknown> } }) => void,
      ): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
    };
  };
}

const DEFAULT_PROD_ORIGIN = 'https://masterdriverapp.masterappinc.com';

export function capacitor(): CapacitorBridge | null {
  if (typeof window === 'undefined') return null;
  return ((window as unknown as { Capacitor?: CapacitorBridge }).Capacitor ?? null);
}

const envMeta = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {});

export const isNativeApp: boolean =
  Boolean(capacitor()?.isNativePlatform?.()) || envMeta.VITE_APP_NATIVE === '1';

export function nativePlatform(): NativePlatform | null {
  const raw = capacitor()?.getPlatform?.();
  if (raw === 'ios' || raw === 'android') return raw;
  if (envMeta.VITE_APP_NATIVE === '1') {
    return envMeta.VITE_APP_PLATFORM === 'android' ? 'android' : 'ios';
  }
  return null;
}

export const APP_VERSION: string = envMeta.VITE_APP_VERSION?.trim() || '1.0.0';
const parsedEnvBuild = envMeta.VITE_APP_BUILD ? Number.parseInt(envMeta.VITE_APP_BUILD.trim(), 10) : NaN;
export const APP_BUILD: number | null = Number.isFinite(parsedEnvBuild) && parsedEnvBuild > 0 ? parsedEnvBuild : null;

let cachedNativeInfo: NativeAppInfo | null = null;
let nativeInfoLoading: Promise<NativeAppInfo> | null = null;

const trimSlash = (url: string) => url.replace(/\/+$/, '');

export const apiOrigin: string = isNativeApp
  ? trimSlash(envMeta.VITE_API_ORIGIN?.trim() || DEFAULT_PROD_ORIGIN)
  : '';

export const publicOrigin: string = trimSlash(
  envMeta.VITE_PUBLIC_ORIGIN?.trim() ||
    (isNativeApp
      ? envMeta.VITE_API_ORIGIN?.trim() || DEFAULT_PROD_ORIGIN
      : typeof location !== 'undefined'
        ? location.origin
        : DEFAULT_PROD_ORIGIN),
);

/** Resolves an API path (`/orders` or `/api/orders`) against the API origin in Capacitor or same-origin on Web. */
export function apiUrl(path: string): string {
  const normalized = path.startsWith('/api/') || path === '/api' ? path : `/api${path.startsWith('/') ? path : `/${path}`}`;
  return `${apiOrigin}${normalized}`;
}

/** Resolves a relative `/api/...` public media URL (`photoUrl`, `qrUrl`, `imageUrl`) for cross-origin Capacitor WebViews. */
export function mediaUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (url.startsWith('/api/')) return `${apiOrigin}${url}`;
  return url;
}

/** Resolves a shareable public link (`/b/...`, `/s/...`, `/p/...`) so Capacitor never copies `capacitor://localhost/...`. */
export function publicUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${publicOrigin}${normalized}`;
}

/** `X-MD-Client` plus native App version/build headers for backend observability & device tracking. */
export function clientHeaders(): Record<string, string> {
  const platform = nativePlatform();
  if (!platform) return {};
  const version = cachedNativeInfo?.version || APP_VERSION;
  const build = cachedNativeInfo?.build ?? APP_BUILD;
  return {
    'x-md-client': platform,
    ...(version ? { 'x-md-app-version': version } : {}),
    ...(build ? { 'x-md-app-build': String(build) } : {}),
  };
}

// ------------------------------------------------ Preferences (UserDefaults / SharedPreferences)

export async function nativeGet(key: string): Promise<string | null> {
  try {
    const prefs = capacitor()?.Plugins?.Preferences;
    if (prefs) {
      const { value } = await prefs.get({ key });
      if (value !== null && value !== undefined) return value;
    }
  } catch {
    /* fall back to localStorage */
  }
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export async function nativeSet(key: string, value: string): Promise<void> {
  // Update localStorage synchronously first so rapid remove-then-set never races across microtasks.
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
  try {
    const prefs = capacitor()?.Plugins?.Preferences;
    if (prefs) await prefs.set({ key, value });
  } catch {
    /* ignore */
  }
}

export async function nativeRemove(key: string): Promise<void> {
  // Clear localStorage synchronously first so a subsequent write in the same tick is never wiped.
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
  try {
    const prefs = capacitor()?.Plugins?.Preferences;
    if (prefs) await prefs.remove({ key });
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------ Native UI, Haptics, Photos & Share

export async function hideNativeSplash(fadeOutDuration = 180): Promise<void> {
  if (!isNativeApp) return;
  try {
    await capacitor()?.Plugins?.SplashScreen?.hide({ fadeOutDuration });
  } catch {
    /* ignore */
  }
}

/** `'light-content'` = white status bar icons (for dark/blue header); `'dark-content'` = dark icons (for white/light pages). */
export async function setNativeStatusBar(tone: 'light-content' | 'dark-content'): Promise<void> {
  if (!isNativeApp) return;
  try {
    await capacitor()?.Plugins?.StatusBar?.setStyle({
      style: tone === 'light-content' ? 'DARK' : 'LIGHT',
    });
  } catch {
    /* ignore */
  }
}

export function hapticSuccess(): void {
  if (!isNativeApp) return;
  void capacitor()?.Plugins?.Haptics?.notification({ type: 'SUCCESS' }).catch(() => undefined);
}

export function hapticLight(): void {
  if (!isNativeApp) return;
  void capacitor()?.Plugins?.Haptics?.impact({ style: 'LIGHT' }).catch(() => undefined);
}

async function writeDataUrlToCache(dataUrl: string, filename: string): Promise<string | null> {
  const fs = capacitor()?.Plugins?.Filesystem;
  if (!fs) return null;
  const comma = dataUrl.indexOf(',');
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const safeName = `${Date.now()}-${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const written = await fs.writeFile({ path: safeName, data: base64, directory: 'CACHE' });
  return written.uri;
}

export type PhotoSaveOutcome = 'saved' | 'shared' | 'denied' | 'failed';
export type NativePushPermissionState = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale' | 'unavailable';

function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; errorMessage?: unknown; message?: unknown };
  const text = `${String(record.code ?? '')} ${String(record.errorMessage ?? '')} ${String(record.message ?? '')}`.toLowerCase();
  return text.includes('permission_denied') || text.includes('accessdenied') || text.includes('denied') || text.includes('not authorized');
}

/** Localized user-facing hint (Traditional Chinese source for `t()`) when saving an image to the system album fails. */
export function photoSaveErrorText(outcome: 'denied' | 'failed'): string {
  if (outcome === 'denied') {
    return nativePlatform() === 'ios'
      ? '未開啟相簿權限，請到手機「設定 → MasterDriver → 照片」允許加入照片，或點下方「分享圖片」'
      : '未允許儲存權限，請在系統提示按允許，或點下方「分享圖片」';
  }
  return '儲存失敗，請點下方「分享圖片」傳送或稍後再試';
}

/** Saves a generated PNG data URL directly to the phone's system photo library (falls back to native Share sheet if Media plugin is absent). */
export async function saveDataUrlToPhotos(dataUrl: string, filename = 'masterdriver-card.png'): Promise<PhotoSaveOutcome> {
  const gallerySaver = capacitor()?.Plugins?.GallerySaver;
  if (gallerySaver) {
    try {
      await gallerySaver.saveImage({ dataUrl, filename });
      hapticSuccess();
      return 'saved';
    } catch (error) {
      return isPermissionDeniedError(error) ? 'denied' : 'failed';
    }
  }

  try {
    const uri = await writeDataUrlToCache(dataUrl, filename);
    if (!uri) return 'failed';
    const media = capacitor()?.Plugins?.Media;
    if (media) {
      try {
        await media.savePhoto({ path: uri });
        hapticSuccess();
        return 'saved';
      } catch (error) {
        return isPermissionDeniedError(error) ? 'denied' : 'failed';
      }
    }
    const share = capacitor()?.Plugins?.Share;
    if (share) {
      await share.share({ files: [uri] });
      return 'shared';
    }
    return 'failed';
  } catch {
    return 'failed';
  }
}

export async function getNativePushPermission(): Promise<NativePushPermissionState> {
  if (!isNativeApp) return 'unavailable';
  const push = capacitor()?.Plugins?.PushNotifications;
  if (!push) return 'unavailable';
  try {
    const { receive } = await push.checkPermissions();
    if (receive === 'granted' || receive === 'denied' || receive === 'prompt' || receive === 'prompt-with-rationale') {
      return receive;
    }
    return 'prompt';
  } catch {
    return 'unavailable';
  }
}

export async function openNativeNotificationSettings(): Promise<boolean> {
  if (!isNativeApp) return false;
  const opener = capacitor()?.Plugins?.GallerySaver?.openNotificationSettings;
  if (!opener) return false;
  try {
    await opener();
    return true;
  } catch {
    return false;
  }
}

/** Opens the system Share Sheet with a generated PNG image file so the driver can send it directly to WeChat / WhatsApp. */
export async function shareDataUrlImage(dataUrl: string, filename = 'masterdriver-card.png', title?: string): Promise<boolean> {
  try {
    const share = capacitor()?.Plugins?.Share;
    if (!share) return false;
    const uri = await writeDataUrlToCache(dataUrl, filename);
    if (!uri) return false;
    await share.share({ ...(title ? { title } : {}), files: [uri] });
    return true;
  } catch {
    return false;
  }
}

/** Whether the current environment can open a native/system Share Sheet for a URL (Capacitor Share plugin or Web Share API). */
export function canShareUrl(): boolean {
  return Boolean(capacitor()?.Plugins?.Share) || (typeof navigator !== 'undefined' && typeof navigator.share === 'function');
}

/**
 * Shares a URL via Capacitor's native Share plugin (iOS & Android, where Android WebView lacks `navigator.share`)
 * or falls back to the browser's Web Share API.
 */
export async function shareUrl(url: string, title?: string): Promise<'shared' | 'cancelled' | 'failed'> {
  const nativeShare = capacitor()?.Plugins?.Share;
  if (nativeShare) {
    try {
      await nativeShare.share({ url, ...(title ? { title } : {}) });
      return 'shared';
    } catch (error) {
      const msg = String((error as { message?: unknown })?.message ?? error ?? '').toLowerCase();
      if (msg.includes('cancel') || msg.includes('dismiss') || msg.includes('abort')) return 'cancelled';
      return 'failed';
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ url, ...(title ? { title } : {}) });
      return 'shared';
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') return 'cancelled';
      return 'failed';
    }
  }
  return 'failed';
}

/**
 * Loads an image safely for drawing onto `<canvas>` without cross-origin tainting:
 * in cross-origin Capacitor WebViews, fetches the image bytes into a local `blob:` URL first.
 */
export async function loadCanvasImage(src: string): Promise<HTMLImageElement> {
  const resolved = mediaUrl(src);
  let objectUrl: string | null = null;
  let target = resolved;
  if (isNativeApp && /^https?:\/\//i.test(resolved)) {
    const response = await fetch(resolved, { credentials: 'omit' });
    if (!response.ok) throw new Error(`image ${response.status}`);
    objectUrl = URL.createObjectURL(await response.blob());
    target = objectUrl;
  }
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = (err) => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      reject(err);
    };
    image.src = target;
  });
}

// ------------------------------------------------ App version & external update links

export const DEFAULT_IOS_STORE_URL = 'https://apps.apple.com/app/id6846207468';

export interface NativeAppInfo {
  version: string;
  build: number | null;
}

export interface AppReleaseConfig {
  latestVersionCode: number;
  latestVersionName: string;
  minVersionCode: number;
  releaseNotes: string;
  downloadUrl: string | null;
}

export interface AppUpdateCheck {
  status: 'none' | 'optional' | 'required';
  available: boolean;
  latestVersionCode: number;
  latestVersionName: string;
  releaseNotes: string;
  downloadUrl: string;
}

export async function getNativeAppInfo(): Promise<NativeAppInfo> {
  try {
    const info = await capacitor()?.Plugins?.App?.getInfo?.();
    if (info) {
      const parsedBuild = info.build ? Number.parseInt(info.build, 10) : NaN;
      const resolved: NativeAppInfo = {
        version: info.version?.trim() || APP_VERSION,
        build: Number.isFinite(parsedBuild) && parsedBuild > 0 ? parsedBuild : null,
      };
      cachedNativeInfo = resolved;
      return resolved;
    }
  } catch {
    /* fall back to bundled version */
  }
  return cachedNativeInfo ?? { version: APP_VERSION, build: APP_BUILD };
}

export function warmNativeAppInfo(): Promise<NativeAppInfo> {
  if (cachedNativeInfo) return Promise.resolve(cachedNativeInfo);
  if (!nativeInfoLoading) {
    nativeInfoLoading = getNativeAppInfo().finally(() => {
      nativeInfoLoading = null;
    });
  }
  return nativeInfoLoading;
}

export function evaluateAppUpdate(
  platform: NativePlatform | null,
  installedBuild: number | null,
  release: AppReleaseConfig | null | undefined,
  dismissedBuild: number,
  fallbackDownloadUrl: string,
): AppUpdateCheck {
  const defaultUrl = platform === 'ios' ? DEFAULT_IOS_STORE_URL : fallbackDownloadUrl;
  if (!platform || !release) {
    return { status: 'none', available: false, latestVersionCode: 0, latestVersionName: '', releaseNotes: '', downloadUrl: defaultUrl };
  }
  const downloadUrl = release.downloadUrl?.trim() || defaultUrl;
  const available = Boolean(installedBuild && installedBuild > 0 && installedBuild < release.latestVersionCode);
  if (!available || !installedBuild) {
    return {
      status: 'none',
      available: false,
      latestVersionCode: release.latestVersionCode,
      latestVersionName: release.latestVersionName,
      releaseNotes: release.releaseNotes,
      downloadUrl,
    };
  }
  if (release.minVersionCode > 0 && installedBuild < release.minVersionCode) {
    return {
      status: 'required',
      available: true,
      latestVersionCode: release.latestVersionCode,
      latestVersionName: release.latestVersionName,
      releaseNotes: release.releaseNotes,
      downloadUrl,
    };
  }
  if (dismissedBuild >= release.latestVersionCode) {
    return {
      status: 'none',
      available: true,
      latestVersionCode: release.latestVersionCode,
      latestVersionName: release.latestVersionName,
      releaseNotes: release.releaseNotes,
      downloadUrl,
    };
  }
  return {
    status: 'optional',
    available: true,
    latestVersionCode: release.latestVersionCode,
    latestVersionName: release.latestVersionName,
    releaseNotes: release.releaseNotes,
    downloadUrl,
  };
}

/** Opens an external `https://` URL in the system browser / App Store / TestFlight. */
export async function openExternalUrl(url: string): Promise<boolean> {
  const trimmed = url.trim();
  if (!/^https:\/\//i.test(trimmed)) return false;
  const platform = nativePlatform();
  const plugins = capacitor()?.Plugins;
  if (platform === 'android' && plugins?.GallerySaver?.openExternalUrl) {
    try {
      await plugins.GallerySaver.openExternalUrl({ url: trimmed });
      return true;
    } catch {
      return false;
    }
  }
  if (platform === 'ios' && plugins?.MasterBoxSupport?.openExternalUrl) {
    try {
      await plugins.MasterBoxSupport.openExternalUrl({ url: trimmed });
      return true;
    } catch {
      return false;
    }
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(trimmed, '_blank', 'noopener');
    return true;
  }
  return false;
}
