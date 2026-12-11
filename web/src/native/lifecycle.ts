import { watch } from 'vue';
import type { Router } from 'vue-router';
import { api, registerBeforeSignOut, session } from '../api';
import { refreshUnread } from '../unread';
import {
  APP_VERSION,
  capacitor,
  hideNativeSplash,
  isNativeApp,
  nativePlatform,
  setNativeStatusBar,
} from './runtime';

const ROOT_PATHS = new Set(['/app', '/app/pool', '/app/orders', '/app/me', '/login']);
const RESUME_REFRESH_MS = 15_000;

let activePushToken: string | null = null;
let pushListenersBound = false;
let lastBackgroundAt = 0;

/** Dispatched on `window` when the native App returns to foreground after >= 15 seconds. */
export const APP_RESUME_EVENT = 'md:app-resume';

function extractInAppPath(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const path = parsed.pathname || '/';
    // Never intercept passenger-only links inside the driver App.
    if (path.startsWith('/c/') || path.startsWith('/b/') || path.startsWith('/s/')) return null;
    return `${path}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

async function setupNativePush(router: Router) {
  const push = capacitor()?.Plugins?.PushNotifications;
  const platform = nativePlatform();
  if (!push || !platform) return;

  if (!pushListenersBound) {
    pushListenersBound = true;
    void push.addListener('registration', (token) => {
      activePushToken = token.value;
      if (!session.user) return;
      void api('POST', '/me/push-tokens', {
        platform: platform === 'ios' ? 'IOS' : 'ANDROID',
        token: token.value,
        appVersion: APP_VERSION,
      }).catch(() => undefined);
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
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
      perm = await push.requestPermissions();
    }
    if (perm.receive === 'granted') {
      await push.register();
    }
  } catch {
    /* simulator or push capability not enabled yet */
  }
}

export function initNativeLifecycle(router: Router) {
  if (!isNativeApp) return;

  if (typeof document !== 'undefined') {
    document.documentElement.classList.add('is-native-app');
  }

  // Deregister device push token before sign-out revokes the session.
  registerBeforeSignOut(async () => {
    if (!session.user) return;
    await api('DELETE', '/me/push-tokens', activePushToken ? { token: activePushToken } : {}).catch(() => undefined);
    activePushToken = null;
  });

  // Sync status bar style with the active route's top colour.
  router.afterEach((to) => {
    const blueHeader = to.path === '/login' || to.path === '/';
    void setNativeStatusBar(blueHeader ? 'light-content' : 'dark-content');
  });

  // Hide native splash once the initial route & session check settle.
  void router.isReady().then(() => {
    void setNativeStatusBar(router.currentRoute.value.path === '/login' ? 'light-content' : 'dark-content');
    void hideNativeSplash();
  });

  // Register push notifications whenever a driver is signed in.
  watch(
    () => session.user?.id ?? null,
    (userId) => {
      if (!userId) return;
      if (activePushToken) {
        const platform = nativePlatform();
        if (platform) {
          void api('POST', '/me/push-tokens', {
            platform: platform === 'ios' ? 'IOS' : 'ANDROID',
            token: activePushToken,
            appVersion: APP_VERSION,
          }).catch(() => undefined);
        }
      } else {
        void setupNativePush(router);
      }
    },
    { immediate: true },
  );

  const appPlugin = capacitor()?.Plugins?.App;
  if (!appPlugin) return;

  // Android hardware back button: navigate back in-app, or exit to home screen on root tabs.
  void appPlugin.addListener('backButton', ({ canGoBack }) => {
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
    if (target) void router.push(target);
  });

  // Silent foreground refresh when returning to the App after >= 15s in background.
  void appPlugin.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) {
      lastBackgroundAt = Date.now();
      return;
    }
    if (lastBackgroundAt > 0 && Date.now() - lastBackgroundAt >= RESUME_REFRESH_MS) {
      if (session.user) void refreshUnread();
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(APP_RESUME_EVENT));
    }
  });
}
