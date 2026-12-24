<script setup lang="ts">
import { onActivated, ref } from 'vue';
import {
  APP_DOWNLOAD_URL,
  appDownloadBannerDue,
  appDownloadStorage,
  dismissAppDownloadBanner,
} from '../app-download';
import { t } from '../i18n';
import { isNativeApp } from '../native';
import { popups } from '../popups';
import AppIcon from './AppIcon.vue';

/**
 * 下載 App 橫幅 on the driver home, web only (never inside the installed app). It is a quiet strip:
 * closing it hides it for 3 days, after which it comes back. It waits while the App 意向問卷 is asking. The page behind it is the existing /download/.
 */
const visible = ref(!isNativeApp && appDownloadBannerDue(Date.now(), appDownloadStorage()));

// The home page is kept alive, so the cooldown is checked again each time the driver comes back to it.
onActivated(() => {
  if (!isNativeApp) visible.value = appDownloadBannerDue(Date.now(), appDownloadStorage());
});

function close() {
  dismissAppDownloadBanner(Date.now(), appDownloadStorage());
  visible.value = false;
}
</script>

<template>
  <section v-if="visible && !popups.appInterestAsking" class="app-download" :aria-label="t('下載 App')">
    <a class="app-download__main pressable" :href="APP_DOWNLOAD_URL" target="_blank" rel="noopener">
      <AppIcon name="download" class="app-download__icon" />
      <span class="app-download__text">
        <strong>{{ t('下載 MasterDriver App') }}</strong>
        <small>{{ t('新單通知更即時') }}</small>
      </span>
      <span class="app-download__go">{{ t('下載') }}</span>
    </a>
    <button class="app-download__close" type="button" :aria-label="t('關閉')" @click="close">
      <AppIcon name="close" :size="18" />
    </button>
  </section>
</template>

<style scoped>
.app-download {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  margin-bottom: var(--space-md);
  padding: var(--space-xs) var(--space-xs) var(--space-xs) var(--space-md);
  border: 1px solid rgba(31, 95, 214, 0.22);
  border-radius: 14px;
  background: var(--color-tint);
}
.app-download__main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--space-sm);
  min-width: 0;
  min-height: 44px;
  color: var(--color-text);
}
.app-download__icon {
  flex: none;
  color: var(--color-primary);
}
.app-download__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.app-download__text strong {
  font-size: var(--font-label);
  font-weight: 700;
}
.app-download__text small {
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
}
.app-download__go {
  flex: none;
  padding: 6px 14px;
  border-radius: var(--radius-pill);
  background: var(--color-primary);
  color: var(--color-on-primary);
  font-size: var(--font-caption);
  font-weight: 700;
}
.app-download__close {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: 0;
  background: transparent;
  color: var(--color-text-muted);
}
</style>
