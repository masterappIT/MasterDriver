<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue';
import { t } from '../i18n';
import {
  APP_RESUME_EVENT,
  APP_VERSION,
  evaluateAppUpdate,
  getNativeAppInfo,
  isNativeApp,
  nativeGet,
  nativePlatform,
  nativeRemove,
  nativeSet,
  openExternalUrl,
  publicUrl,
} from '../native';
import { popups } from '../popups';
import { refreshSite, site } from '../site';
import { toast } from '../toast';

const DISMISSED_KEY = 'md.appUpdateDismissed';
const REQUIRED_MIN_BUILD_KEY = 'md.appUpdateRequiredMinBuild';
const platform = nativePlatform();
const active = isNativeApp && (platform === 'android' || platform === 'ios');

const installedVersion = ref(APP_VERSION);
const installedBuild = ref<number | null>(null);
const dismissedBuild = ref(0);
const cachedRequiredMinBuild = ref(0);
const ready = ref(false);
const busy = ref(false);

const release = computed(() => (platform ? (site.settings?.appReleases?.[platform] ?? null) : null));
const check = computed(() =>
  evaluateAppUpdate(platform, installedBuild.value, release.value, dismissedBuild.value, publicUrl('/download/masterdriver.apk')),
);
const cachedRequired = computed(
  () => !site.settings && cachedRequiredMinBuild.value > 0 && Boolean(installedBuild.value && installedBuild.value < cachedRequiredMinBuild.value),
);
const isRequired = computed(() => check.value.status === 'required' || cachedRequired.value);

watch(
  () => [site.settings !== null, check.value.status, release.value?.minVersionCode ?? 0] as const,
  ([hasSettings, status, minBuild]) => {
    if (!active || !hasSettings) return;
    if (status === 'required' && minBuild > 0) {
      cachedRequiredMinBuild.value = minBuild;
      void nativeSet(REQUIRED_MIN_BUILD_KEY, String(minBuild));
    } else {
      cachedRequiredMinBuild.value = 0;
      void nativeRemove(REQUIRED_MIN_BUILD_KEY);
    }
  },
);

const visible = computed(() => {
  if (!active || !ready.value) return false;
  if (isRequired.value) return true;
  return check.value.status === 'optional' && popups.updateNotice !== 'shown';
});

watchEffect(() => {
  popups.appUpdateRequired = Boolean(visible.value && isRequired.value);
});

const badgeText = computed(() => (isRequired.value ? t('必須更新') : t('版本更新')));

const title = computed(() =>
  isRequired.value ? t('目前版本過舊，請先更新') : t(`發現新版本 v${check.value.latestVersionName}`),
);

const versionMeta = computed(() =>
  isRequired.value ? t(`最新版本 v${check.value.latestVersionName}（目前 v${installedVersion.value}）`) : '',
);

const primaryLabel = computed(() => {
  if (!isRequired.value) return t('立即更新');
  return platform === 'ios' ? t('前往更新') : t('立即下載更新');
});

const guideText = computed(() => {
  if (platform === 'ios') {
    return check.value.downloadUrl.includes('testflight.apple.com')
      ? t('將開啟 TestFlight 更新至最新版本，不會遺失登入狀態。')
      : t('將前往 App Store 更新至最新版本，不會遺失登入狀態。');
  }
  return t('將開啟系統瀏覽器下載最新安裝包，下載完成後直接點擊安裝即可覆蓋更新，不會遺失登入狀態。');
});

async function updateNow() {
  if (busy.value) return;
  busy.value = true;
  try {
    const opened = await openExternalUrl(check.value.downloadUrl);
    if (!opened) {
      toast(platform === 'ios' ? '無法開啟更新頁面，請前往 App Store 或 TestFlight 更新' : '無法開啟瀏覽器，請前往官網下載頁更新');
    }
  } finally {
    busy.value = false;
  }
}

async function dismiss() {
  if (isRequired.value) return;
  const code = check.value.latestVersionCode;
  dismissedBuild.value = code;
  if (code > 0) await nativeSet(DISMISSED_KEY, String(code));
}

function onResume() {
  if (active) void refreshSite();
}

onMounted(async () => {
  if (!active) return;
  const [info, saved, savedRequiredMin] = await Promise.all([
    getNativeAppInfo(),
    nativeGet(DISMISSED_KEY),
    nativeGet(REQUIRED_MIN_BUILD_KEY),
  ]);
  installedVersion.value = info.version;
  installedBuild.value = info.build;
  const parsed = saved ? Number.parseInt(saved, 10) : 0;
  dismissedBuild.value = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  const parsedMin = savedRequiredMin ? Number.parseInt(savedRequiredMin, 10) : 0;
  cachedRequiredMinBuild.value = Number.isFinite(parsedMin) && parsedMin > 0 ? parsedMin : 0;
  ready.value = true;
  if (typeof window !== 'undefined') window.addEventListener(APP_RESUME_EVENT, onResume);
});

onBeforeUnmount(() => {
  popups.appUpdateRequired = false;
  if (typeof window !== 'undefined') window.removeEventListener(APP_RESUME_EVENT, onResume);
});
</script>

<template>
  <div v-if="visible" class="app-update" :role="isRequired ? 'alertdialog' : 'dialog'" aria-modal="true" :aria-label="title">
    <div class="app-update__card" :class="{ 'app-update__card--required': isRequired }">
      <span class="app-update__badge" :class="{ 'app-update__badge--required': isRequired }">{{ badgeText }}</span>
      <h2 class="app-update__title">{{ title }}</h2>
      <p v-if="versionMeta" class="app-update__meta">{{ versionMeta }}</p>
      <p v-if="isRequired" class="app-update__notice">{{ t('為了確保行程與接單功能正常運作，請先更新至最新版本後繼續使用。') }}</p>
      <p v-if="check.releaseNotes" class="app-update__notes">{{ t(check.releaseNotes) }}</p>
      <p class="app-update__hint">{{ guideText }}</p>
      <div class="app-update__actions">
        <button class="button block large" type="button" :disabled="busy" @click="updateNow">{{ primaryLabel }}</button>
        <button v-if="check.status === 'optional'" class="app-update__later" type="button" @click="dismiss">{{ t('稍後再說') }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.app-update {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-xl) var(--space-lg);
  background: rgba(10, 18, 32, 0.68);
}
.app-update__card {
  width: min(340px, 100%);
  padding: var(--space-xl);
  border-radius: 18px;
  background: var(--color-surface);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.28);
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
}
.app-update__card--required {
  border-top: 4px solid var(--color-gold-ink);
}
.app-update__badge {
  align-self: center;
  padding: 3px var(--space-md);
  border-radius: var(--radius-pill);
  background: var(--color-tint);
  color: var(--color-primary-dark);
  font-size: var(--font-caption);
  font-weight: 700;
}
.app-update__badge--required {
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
}
.app-update__title {
  margin: 0;
  font-size: 20px;
  line-height: 1.3;
  color: var(--color-text);
  text-align: center;
}
.app-update__meta {
  margin: calc(var(--space-xs) * -1) 0 0;
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  text-align: center;
}
.app-update__notice {
  margin: 0;
  color: var(--color-gold-ink);
  font-size: var(--font-label);
  line-height: 1.5;
  text-align: center;
}
.app-update__notes {
  margin: 0;
  padding: var(--space-md);
  border-radius: var(--radius-input);
  background: var(--color-tint);
  color: var(--color-text);
  font-size: var(--font-body);
  line-height: 1.5;
  white-space: pre-wrap;
}
.app-update__hint {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-label);
  line-height: 1.5;
}
.app-update__actions {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  margin-top: var(--space-xs);
}
.app-update__later {
  min-height: 40px;
  border: none;
  background: none;
  color: var(--color-text-secondary);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
</style>
