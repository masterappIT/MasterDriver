import { watch } from 'vue';
import type { Router } from 'vue-router';
import { api, registerBeforeSignOut, session } from '../api';
import { abortLaunchSplash, launchSplash } from '../boot-warmup';
import { popups } from '../popups';
import { toast } from '../toast';
import { refreshUnread } from '../unread';
import {
  capacitor,
  hideNativeSplash,
  isNativeApp,
  nativePlatform,
  setNativeStatusBar,
  warmNativeAppInfo,
  type NativePushPermissionState,
} from './runtime';

const ROOT_PATHS = new Set(['/app', '/app/pool', '/app/orders', '/app/me', '/login']);
const RESUME_REFRESH_MS = 15_000;

let activePushToken: string | null = null;
let pushListenersBound = false;
let lastBackgroundAt = 0;

/** Dispatched on `window` when the native App returns to foreground after >= 15 seconds. */
export const APP_RESUME_EVENT = 'md:app-resume';
/** Dispatched on `window` every time the native App becomes active (e.g. returning from system settings). */
export const APP_ACTIVE_EVENT = 'md:app-active';

function extractInAppPath(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const path = parsed.pathname || '/';
    // Only handle driver-only Universal Links / App Links inside the native App;
    // passenger & public pages (/c/, /b/, /s/, /p/, /d/, /r/, /download) stay in the browser.
    if (path !== '/app' && !path.startsWith('/app/') && !path.startsWith('/o/')) return null;
    return `${path}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

async function setupNativePush(router: Router | null, allowPrompt = true): Promise<NativePushPermissionState> {
  const push = capacitor()?.Plugins?.PushNotifications;
  const platform = nativePlatform();
  if (!push || !platform) return 'unavailable';

  if (!pushListenersBound && router) {
    pushListenersBound = true;
    void push.addListener('registration', (token) => {
      activePushToken = token.value;
      if (!session.user) return;
      void warmNativeAppInfo()
        .then((info) =>
          api('POST', '/me/push-tokens', {
            platform: platform === 'ios' ? 'IOS' : 'ANDROID',
            token: token.value,
            appVersion: info.version,
          }),
        )
        .catch(() => undefined);
    });
    void push.addListener('pushNotificationActionPerformed', (action) => {
      const target = action.notification?.data?.path;
      if (typeof target === 'string' && target.startsWith('/')) {
        void router.push(target);
      }
    });
  }

  try {
    let perm = await push.checkPermissions();
    if (allowPrompt && (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale')) {
      if (perm.receive === 'prompt-with-rationale') {
        toast('開啟通知後，手機鎖屏也能即時收到新單、詢價與客服回覆');
      }
      perm = await push.requestPermissions();
    }
    if (perm.receive === 'granted') {
      await push.register();
      return 'granted';
    }
    if (perm.receive === 'denied' || perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
      return perm.receive;
    }
    return 'unavailable';
  } catch {
    /* simulator or push capability not enabled yet */
    return 'unavailable';
  }
}

/** Requests or registers push notifications from the in-app Notification Settings page. */
export async function enableNativePushNotifications(): Promise<NativePushPermissionState> {
  return setupNativePush(null, true);
}

export function initNativeLifecycle(router: Router) {
  if (!isNativeApp) return;

  void warmNativeAppInfo();

  if (typeof document !== 'undefined') {
    document.documentElement.classList.add('is-native-app');
  }

  // Deregister device push token before sign-out revokes the session.
  registerBeforeSignOut(async () => {
    if (!session.user) return;
    await api('DELETE', '/me/push-tokens', activePushToken ? { token: activePushToken } : {}).catch(() => undefined);
    activePushToken = null;
  });

  // Sync status bar style with the active route's top colour (keep light icons during dark launch splash).
  router.afterEach((to) => {
    if (launchSplash.active && !launchSplash.readyToExit) {
      void setNativeStatusBar('light-content');
      return;
    }
    const blueHeader = to.path === '/login' || to.path === '/';
    void setNativeStatusBar(blueHeader ? 'light-content' : 'dark-content');
  });

  // Hide native splash at once on fast-lane launches; otherwise AppLaunchSplash hands off on its first painted frame.
  void router.isReady().then(() => {
    if (!launchSplash.active) {
      void setNativeStatusBar(router.currentRoute.value.path === '/login' ? 'light-content' : 'dark-content');
      void hideNativeSplash(120);
      return;
    }
    void setNativeStatusBar('light-content');
    setTimeout(() => {
      void hideNativeSplash(120);
    }, 700);
  });

  // Register push notifications whenever a driver is signed in.
  watch(
    () => session.user?.id ?? null,
    (userId) => {
      if (!userId) return;
      if (activePushToken) {
        const platform = nativePlatform();
        if (platform) {
          void warmNativeAppInfo()
            .then((info) =>
              api('POST', '/me/push-tokens', {
                platform: platform === 'ios' ? 'IOS' : 'ANDROID',
                token: activePushToken!,
                appVersion: info.version,
              }),
            )
            .catch(() => undefined);
        }
      } else {
        void setupNativePush(router);
      }
    },
    { immediate: true },
  );

  const appPlugin = capacitor()?.Plugins?.App;
  if (!appPlugin) return;

  // Android hardware back button: block navigation behind a forced update dialog.
  void appPlugin.addListener('backButton', ({ canGoBack }) => {
    if (popups.appUpdateRequired) {
      void appPlugin.exitApp?.();
      return;
    }
    if (popups.updateNotice === 'shown' && popups.closeUpdateNotice) {
      popups.closeUpdateNotice();
      return;
    }
    const current = router.currentRoute.value.path;
    if (ROOT_PATHS.has(current) || !canGoBack) {
      void appPlugin.exitApp?.();
    } else {
      router.back();
    }
  });

  // Universal Links / App Links deep-link handler.
  void appPlugin.addListener('appUrlOpen', ({ url }) => {
    const target = extractInAppPath(url);
    if (target) {
      abortLaunchSplash();
      void router.push(target);
    }
  });

  // Silent foreground refresh when returning to the App after >= 15s in background.
  void appPlugin.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) {
      lastBackgroundAt = Date.now();
      return;
    }
    if (session.user && !activePushToken) {
      void setupNativePush(router, false);
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(APP_ACTIVE_EVENT));
    if (lastBackgroundAt > 0 && Date.now() - lastBackgroundAt >= RESUME_REFRESH_MS) {
      if (session.user) void refreshUnread();
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(APP_RESUME_EVENT));
    }
  });
}
