import { createApp } from 'vue';
import App from './App.vue';
import { startBootFallbackTimer } from './boot-tier';
import { finishLaunchSplash, initLaunchSplash, launchSplash, startLaunchGate } from './boot-warmup';
import { recordBootReady } from './load-report';
import { startSupportChat } from './masterbox';
import { hideNativeSplash, initNativeLifecycle, isNativeApp } from './native';
import { router } from './router';
import { reloadOnStaleBuild } from './stale-build';
import './styles/base.css';

if (!isNativeApp) reloadOnStaleBuild(router);
initLaunchSplash(typeof location !== 'undefined' ? location.pathname : '/');
startSupportChat();
initNativeLifecycle(router);
const app = createApp(App).use(router);
// The loading screen in index.html stays until the first page is ready to show, not just the code.
router.isReady().then(
  () => {
    app.mount('#app');
    if (launchSplash.active) {
      void startLaunchGate();
    }
    startBootFallbackTimer(600);
    recordBootReady(router.currentRoute.value.matched);
  },
  // The first page could not be opened: the loading screen offers 重新載入 at once.
  () => {
    finishLaunchSplash();
    document.documentElement.classList.add('boot-failed');
    void hideNativeSplash(120);
  },
);
