<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { openAnnouncementTarget } from '../announcement-target';
import { api, session } from '../api';
import { onDeferredBoot } from '../boot-tier';
import { language, t } from '../i18n';
import { APP_RESUME_EVENT, mediaUrl } from '../native';
import { popups } from '../popups';
import AppIcon from './AppIcon.vue';

/**
 * 彈窗廣告 (legacy endpoint `/me/update-notice`): a picture configured by the admin under
 * 「公告與彈窗」, shown once per account over the driver app, optionally linking to an in-app
 * page or external https URL. Closing (or tapping through) is remembered on the server so another
 * phone does not show it again; uploading a new picture raises the version and shows it once more.
 */
interface Notice {
  version: number;
  images: { hant: string | null; hans: string | null };
  targetUrl?: string | null;
}

const route = useRoute();
const router = useRouter();
const notice = ref<Notice | null>(null);
const shown = ref(false);
let askedFor: string | null = null;
let fetching = false;

const image = computed(() => {
  const images = notice.value?.images;
  if (!images) return null;
  const chosen = language.value === 'zh-Hans' ? (images.hans ?? images.hant) : images.hant;
  return chosen ? mediaUrl(chosen) : null;
});

const hasTarget = computed(() => Boolean(notice.value?.targetUrl?.trim()));

function resetNotice(clearAsked = false) {
  if (clearAsked) askedFor = null;
  notice.value = null;
  shown.value = false;
  popups.updateNotice = 'none';
  popups.closeUpdateNotice = null;
}

function fetchNotice(userId: string, silent: boolean) {
  if (fetching) return;
  fetching = true;
  void api<{ notice: Notice | null }>('GET', '/me/update-notice')
    .then((res) => {
      if (session.user?.id !== userId || !session.profile || !route.meta.app) return;
      if (silent && shown.value) return;
      notice.value = res.notice;
      if (!silent && !image.value) popups.updateNotice = 'none';
    })
    .catch(() => {
      if (!silent) {
        notice.value = null;
        if (popups.updateNotice === 'pending') popups.updateNotice = 'none';
      }
    })
    .finally(() => {
      fetching = false;
    });
}

// Asked once per signed-in driver on the first driver-app page they open (deferred to T2);
// cleared cleanly on sign-out or when leaving `/app*`.
watch(
  () => [session.user?.id ?? null, Boolean(session.profile), Boolean(route.meta.app)] as const,
  ([userId, hasProfile, inApp]) => {
    if (!userId) {
      resetNotice(true);
      return;
    }
    if (!hasProfile || !inApp) {
      resetNotice(false);
      return;
    }
    if (askedFor === userId) return;
    askedFor = userId;
    popups.updateNotice = 'pending';
    onDeferredBoot(() => {
      if (session.user?.id !== userId || !session.profile || !route.meta.app) return;
      fetchNotice(userId, false);
    });
  },
  { immediate: true },
);

/** Shown once the picture has loaded, so a slow network never shows an empty box. */
function loaded() {
  if (!route.meta.app || !notice.value) return;
  shown.value = true;
  popups.updateNotice = 'shown';
  popups.closeUpdateNotice = () => {
    void close();
  };
}

/** A picture that does not load is never shown, so the next pop-up may have its turn. */
function failed() {
  notice.value = null;
  shown.value = false;
  popups.closeUpdateNotice = null;
  if (popups.updateNotice === 'pending' || popups.updateNotice === 'shown') {
    popups.updateNotice = 'none';
  }
}

async function close() {
  const version = notice.value?.version;
  shown.value = false;
  notice.value = null;
  popups.updateNotice = 'none';
  popups.closeUpdateNotice = null;
  if (!version) return;
  try {
    await api('POST', '/me/update-notice/seen', { version });
  } catch {
    /* it shows again next time, which is better than never */
  }
}

async function openTarget() {
  const target = notice.value?.targetUrl;
  await close();
  if (target) await openAnnouncementTarget(target, router);
}

function onResume() {
  const userId = session.user?.id;
  if (!userId || !session.profile || !route.meta.app || shown.value || notice.value || popups.appUpdateRequired) return;
  fetchNotice(userId, true);
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && shown.value) void close();
}

window.addEventListener('keydown', onKey);
window.addEventListener(APP_RESUME_EVENT, onResume);
onBeforeUnmount(() => {
  popups.closeUpdateNotice = null;
  if (popups.updateNotice === 'shown') popups.updateNotice = 'none';
  window.removeEventListener('keydown', onKey);
  window.removeEventListener(APP_RESUME_EVENT, onResume);
});
</script>

<template>
  <div v-if="image && route.meta.app" v-show="shown" class="update-notice" role="dialog" aria-modal="true" :aria-label="t('彈窗廣告')">
    <button v-if="hasTarget" type="button" class="update-notice__target" @click="openTarget">
      <img class="update-notice__image" :src="image" :alt="t('MasterDriver 彈窗廣告')" @load="loaded" @error="failed" />
    </button>
    <img v-else class="update-notice__image" :src="image" :alt="t('MasterDriver 彈窗廣告')" @load="loaded" @error="failed" />
    <button class="update-notice__close" type="button" :aria-label="t('關閉')" @click="close">
      <AppIcon name="close" :size="22" />
    </button>
  </div>
</template>

<style scoped>
.update-notice {
  position: fixed;
  inset: 0;
  z-index: 55;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-xl);
  padding: calc(var(--space-xl) + env(safe-area-inset-top, 0px)) var(--space-lg) calc(var(--space-xl) + var(--safe-bottom));
  background: rgba(10, 18, 32, 0.62);
}
.update-notice__target {
  display: block;
  width: min(320px, 100%);
  padding: 0;
  border: none;
  border-radius: 18px;
  background: transparent;
  cursor: pointer;
}
.update-notice__image {
  display: block;
  width: min(320px, 100%);
  max-height: calc(100vh - 160px);
  max-height: calc(100dvh - 160px - env(safe-area-inset-top, 0px) - var(--safe-bottom));
  object-fit: contain;
  border-radius: 18px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
}
.update-notice__close {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 2px solid rgba(255, 255, 255, 0.9);
  border-radius: 50%;
  background: transparent;
  color: #ffffff;
  cursor: pointer;
}
</style>
