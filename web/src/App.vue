<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { openAnnouncementTarget } from './announcement-target';
import AppIcon from './components/AppIcon.vue';
import AppInterestSurvey from './components/AppInterestSurvey.vue';
import AppLaunchSplash from './components/AppLaunchSplash.vue';
import AppUpdatePrompt from './components/AppUpdatePrompt.vue';
import TabBar from './components/TabBar.vue';
import UpdateNotice from './components/UpdateNotice.vue';
import { network, session } from './api';
import { unlockOnFirstTouch } from './alert-sound';
import { onDeferredBoot } from './boot-tier';
import { launchSplash } from './boot-warmup';
import {
  announcementDismissKey,
  announcementDismissible,
  announcementStorage,
  dismissAnnouncement,
  readDismissedAnnouncement,
  type AnnouncementLevel,
} from './announcement-dismiss';
import { language, t } from './i18n';
import { closeBanner, describe, inbox, markRead, startNotifications, stopNotifications } from './notifications';
import { loadSite, refreshSite, site } from './site';
import { prefetchDriverTabs } from './tab-routes';
import { toastState } from './toast';
import { COPYRIGHT } from './copyright';
import { reportLoad } from './load-report';
import { APP_RESUME_EVENT, isNativeApp } from './native';
import { refreshUnread } from './unread';

const KEEP_ALIVE_TABS = ['HomePage', 'PoolPage', 'OrdersPage', 'MePage'];
// Pin to the last signed-in user id while signing out so an active tab never remounts
// before router.replace('/login'); switching keepAliveInclude to [] prunes all cached tabs.
const tabOwnerKey = ref(session.user?.id ?? '');
watch(
  () => session.user?.id,
  (id) => {
    if (id) tabOwnerKey.value = id;
  },
);
const keepAliveInclude = computed(() => (session.user ? KEEP_ALIVE_TABS : []));

const route = useRoute();
const router = useRouter();
const announcement = computed(() => {
  const settings = site.settings;
  if (!settings?.announcement) return null;
  return language.value === 'zh-Hans' && settings.announcementHans ? settings.announcementHans : settings.announcement;
});
const announcementTarget = computed(() => site.settings?.announcementTarget ?? null);
const announcementLevel = computed<AnnouncementLevel>(() => site.settings?.announcementLevel ?? 'IMPORTANT');
const announcementDismissable = computed(() => announcementDismissible(announcementLevel.value));
const announcementKey = computed(() =>
  announcementDismissKey(announcementLevel.value, site.settings?.announcement ?? '', site.settings?.announcementHans),
);
const dismissedAnnouncement = ref(readDismissedAnnouncement(announcementStorage()));
const announcementShown = computed(
  () => Boolean(announcement.value) && !(announcementDismissable.value && dismissedAnnouncement.value === announcementKey.value),
);

function closeAnnouncement() {
  dismissAnnouncement(announcementKey.value, announcementStorage());
  dismissedAnnouncement.value = announcementKey.value;
}

onMounted(() => {
  unlockOnFirstTouch();
  onDeferredBoot(() => {
    void loadSite();
  });
});

function openAnnouncement() {
  void openAnnouncementTarget(announcementTarget.value, router);
}

// Notifications arrive on every page while someone is signed in, and stop for whoever signs out.
// The 頂部公告 can be narrowed to a language by phone region, so the settings are read again for whoever signs in.
watch(
  () => session.user?.id ?? null,
  (id, previous) => {
    if (previous) stopNotifications();
    if (id) onDeferredBoot(() => startNotifications());
    if (previous !== undefined && id !== previous) void refreshSite();
  },
  { immediate: true },
);

// Background /me verification rejected the cached session (e.g. 401 revoked or suspended): evict to /login.
watch(
  () => [session.verified, session.user?.id ?? null, Boolean(route.meta.app)] as const,
  ([verified, userId, inApp]) => {
    if (verified && !userId && inApp) {
      void router.replace({ path: '/login', query: { next: route.fullPath } });
    }
  },
);

// On Web, prefetch the other 3 root tabs during idle time once inside the driver app.
watch(
  () => Boolean(route.meta.app),
  (inApp) => {
    if (inApp && !isNativeApp) onDeferredBoot(() => prefetchDriverTabs());
  },
  { immediate: true },
);

// A read gave up on the network: the line below offers 重新載入, and the server hears of it once.
watch(
  () => network.unstable,
  (unstable) => {
    if (unstable) reportLoad('network-failed', route.matched);
  },
);

function reload() {
  if (isNativeApp) {
    network.unstable = false;
    if (session.user) void refreshUnread();
    window.dispatchEvent(new CustomEvent(APP_RESUME_EVENT));
    return;
  }
  window.location.reload();
}

const banner = computed(() => (inbox.banner ? describe(inbox.banner) : null));

async function openBanner() {
  const item = inbox.banner;
  closeBanner();
  if (!item) return;
  void markRead(item);
  const to = describe(item).to;
  await router.push(inbox.bannerMore > 0 || !to ? '/app/notifications' : to);
}
</script>

<template>
  <AppLaunchSplash v-if="launchSplash.active" />
  <div v-if="announcementShown && route.meta.app" class="announcement-wrap">
    <div class="announcement" :class="`announcement--${announcementLevel.toLowerCase()}`" :role="announcementLevel === 'URGENT' ? 'alert' : 'status'">
      <component
        :is="announcementTarget ? 'button' : 'div'"
        class="announcement__main"
        :class="{ 'announcement--clickable': announcementTarget }"
        :type="announcementTarget ? 'button' : undefined"
        @click="announcementTarget ? openAnnouncement() : undefined"
      >
        <AppIcon :name="announcementLevel === 'INFO' ? 'info' : 'error'" :size="20" class="announcement__icon" />
        <span class="announcement__text">{{ t(announcement ?? '') }}</span>
        <AppIcon v-if="announcementTarget" name="chevron" :size="16" class="announcement__arrow" />
      </component>
      <button v-if="announcementDismissable" type="button" class="announcement__close" :aria-label="t('關閉')" @click="closeAnnouncement">
        <AppIcon name="close" :size="18" />
      </button>
    </div>
  </div>
  <RouterView v-slot="{ Component, route: viewRoute }">
    <KeepAlive :include="keepAliveInclude" :max="4">
      <component
        :is="Component"
        :key="viewRoute.meta.keepAlive ? `${tabOwnerKey}:${viewRoute.path}` : viewRoute.fullPath"
        :class="{ 'with-copyright': Boolean(viewRoute.meta.copyright && !isNativeApp) }"
      />
    </KeepAlive>
  </RouterView>
  <!-- Only where the route asks for it (see router.ts); hidden inside the native App shell. -->
  <footer v-if="route.meta.copyright && !isNativeApp" class="copyright" :class="{ 'copyright--app': route.meta.app }">{{ t(COPYRIGHT) }}</footer>
  <TabBar v-if="route.meta.app && route.path !== '/app/new'" />
  <div v-if="banner" class="notice-banner" role="status">
    <button type="button" class="notice-banner__body" @click="openBanner">
      <strong>{{ t(banner.title) }}</strong>
      <span v-if="inbox.bannerMore > 0">{{ t(`還有 ${inbox.bannerMore} 則新通知`) }}</span>
      <span v-else-if="banner.detail">{{ t(banner.detail) }}</span>
    </button>
    <button type="button" class="notice-banner__close" :aria-label="t('關閉')" @click="closeBanner">{{ t('關閉') }}</button>
  </div>
  <div v-if="network.unstable" class="network-bar" role="alert">
    <span>{{ t('網路不穩，部分內容沒有載入') }}</span>
    <button type="button" @click="reload">{{ t('重新載入') }}</button>
  </div>
  <!-- 彈窗廣告: once per account, over everything but the toast and new notifications. -->
  <UpdateNotice />
  <!-- App 版本更新提示: native Android & iOS only. -->
  <AppUpdatePrompt />
  <!-- App 意向問卷: web-only (drivers inside the native App are already using the App). -->
  <AppInterestSurvey v-if="!isNativeApp" />
  <div v-if="toastState.visible" class="toast" role="status">{{ toastState.text }}</div>
</template>

<style scoped>
/* Pages of the tool (only 我的 has the line) keep room at the bottom for the tab bar; the line
   moves up into that room so it sits under the content, not behind the bar. */
.copyright {
  width: 100%;
  max-width: var(--max-width);
  margin: auto auto 0;
  padding: var(--space-md) var(--space-lg) calc(var(--space-lg) + var(--safe-bottom));
  color: var(--color-text-muted);
  font-size: var(--font-caption);
  text-align: center;
}
.copyright--app {
  padding-bottom: calc(var(--tab-height) + var(--tab-offset) + var(--space-lg) + var(--safe-bottom));
}
/* Over the top of the page, under the notification line when both show. */
.network-bar {
  position: fixed;
  top: env(safe-area-inset-top, 0px);
  left: 50%;
  z-index: 40;
  transform: translateX(-50%);
  width: min(100vw, var(--max-width));
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  padding: var(--space-sm) var(--space-lg);
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: var(--font-label);
}
.network-bar button {
  flex: none;
  min-height: 36px;
  padding: 0 var(--space-lg);
  border: 1px solid currentColor;
  border-radius: 18px;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.announcement-wrap {
  padding: calc(var(--space-sm) + env(safe-area-inset-top, 0px)) var(--space-lg) 0;
}
.announcement {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 40px;
  padding: 2px var(--space-xs) 2px 0;
  border: 1px solid rgba(230, 162, 6, 0.35);
  border-radius: var(--radius-input);
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: var(--font-label);
  line-height: 1.45;
}
.announcement--info {
  border-color: rgba(31, 95, 214, 0.25);
  background: var(--color-tint);
  color: var(--color-primary-dark);
}
.announcement--info .announcement__icon {
  color: var(--color-primary);
}
.announcement--important .announcement__icon {
  color: var(--color-gold);
}
.announcement--urgent {
  border-color: rgba(192, 58, 58, 0.3);
  background: var(--color-error-tint);
  color: #9b2c2c;
}
.announcement--urgent .announcement__icon {
  color: var(--color-error);
}
.announcement__main {
  display: flex;
  flex: 1;
  align-items: flex-start;
  gap: var(--space-sm);
  min-width: 0;
  padding: var(--space-sm) var(--space-sm) var(--space-sm) var(--space-md);
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
}
.announcement--clickable {
  cursor: pointer;
  transition: transform 0.14s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.14s ease;
}
.announcement--clickable:active {
  transform: scale(0.99);
  opacity: 0.88;
}
.announcement__icon {
  flex: none;
  margin-top: 1px;
}
/* A long announcement takes two lines at most, so the page below is not pushed away. */
.announcement__text {
  flex: 1;
  min-width: 0;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.announcement__arrow {
  flex: none;
  align-self: center;
  opacity: 0.72;
}
.announcement__close {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border: 0;
  background: transparent;
  color: inherit;
  opacity: 0.55;
}
.announcement-wrap + :deep(.page) {
  padding-top: var(--space-md);
}
.toast {
  position: fixed;
  left: 50%;
  top: 40%;
  transform: translateX(-50%);
  max-width: 80vw;
  background: rgba(20, 32, 51, 0.9);
  color: var(--color-on-primary);
  padding: var(--space-md) var(--space-lg);
  border-radius: var(--radius-input);
  z-index: 50;
  text-align: center;
}
/* A new notification slides in at the top; tapping it opens what it is about. */
.notice-banner {
  position: fixed;
  top: calc(var(--space-sm) + env(safe-area-inset-top, 0px));
  left: 50%;
  transform: translateX(-50%);
  width: calc(min(100vw, var(--max-width)) - var(--space-lg) * 2);
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  padding: var(--space-sm) var(--space-sm) var(--space-sm) var(--space-lg);
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-input);
  background: var(--color-surface);
  box-shadow: var(--shadow-floating);
  z-index: 60;
  animation: notice-in 0.25s ease-out;
}
.notice-banner__body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-xs) 0;
  border: none;
  background: none;
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.notice-banner__body span {
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.notice-banner__close {
  flex-shrink: 0;
  min-height: 36px;
  padding: 0 var(--space-md);
  border: none;
  border-radius: var(--radius-pill);
  background: var(--color-tint);
  color: var(--color-primary-dark);
  font: inherit;
  font-size: var(--font-caption);
  cursor: pointer;
}
@keyframes notice-in {
  from {
    opacity: 0;
    transform: translate(-50%, -12px);
  }
  to {
    opacity: 1;
    transform: translate(-50%, 0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .notice-banner {
    animation: none;
  }
}
</style>
