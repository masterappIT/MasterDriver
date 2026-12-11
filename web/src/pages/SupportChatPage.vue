<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { session } from '../api';
import AppIcon from '../components/AppIcon.vue';
import { t } from '../i18n';
import { openSupportChat, retrySupportChat, supportChat } from '../masterbox';
import { isNativeApp } from '../native';

/**
 * 客服 (MasterBox Chat Box): full-screen MasterBox chat with no MasterDriver header chrome.
 * On iOS native, router.ts opens MasterBoxSupportPlugin directly in-place; this component serves Web and Android
 * (`https://` origin) while widget.js loads, when offline, and on desktop where MasterBox floats in the corner.
 */
const router = useRouter();
let cleanup: (() => void) | null = null;

function leave() {
  const previous = typeof window !== 'undefined' ? ((window.history.state as { back?: unknown } | null)?.back ?? null) : null;
  const previousPath = typeof previous === 'string' ? previous.split(/[?#]/)[0] : null;
  const bounces = !session.user && Boolean(previousPath?.startsWith('/app'));
  if (previousPath && !bounces) {
    router.back();
    return;
  }
  void router.replace(session.user ? '/app/me' : isNativeApp ? '/login' : '/');
}

function retry() {
  cleanup?.();
  cleanup = retrySupportChat(leave);
}

onMounted(() => {
  cleanup = openSupportChat(leave);
});

onBeforeUnmount(() => {
  cleanup?.();
});
</script>

<template>
  <div class="support-shell">
    <header class="support-shell__bar">
      <button type="button" class="support-shell__close" :aria-label="t('關閉')" @click="leave">
        <AppIcon name="close" :size="20" />
      </button>
    </header>

    <main v-if="supportChat.state !== 'ready'" class="support-shell__body">
      <template v-if="supportChat.state === 'failed'">
        <p class="support-shell__text support-shell__text--failed">{{ t('客服暫時打不開，請檢查網路後再試') }}</p>
        <button type="button" class="button support-shell__retry" @click="retry">{{ t('重試') }}</button>
      </template>
      <template v-else>
        <span class="support-shell__spinner" aria-hidden="true"></span>
        <p class="support-shell__text" role="status">{{ t('正在開啟對話…') }}</p>
      </template>
    </main>
  </div>
</template>

<style scoped>
.support-shell {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--color-surface);
}
.support-shell__bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-top: env(safe-area-inset-top, 0px);
  height: calc(44px + env(safe-area-inset-top, 0px));
  flex-shrink: 0;
}
.support-shell__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}
.support-shell__body {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-md);
  padding: var(--space-xl);
  text-align: center;
}
.support-shell__spinner {
  width: 26px;
  height: 26px;
  border: 2.5px solid var(--color-divider);
  border-top-color: var(--color-text-secondary);
  border-radius: 50%;
  animation: support-spin 0.85s linear infinite;
}
.support-shell__text {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-label);
}
.support-shell__text--failed {
  color: var(--color-text-secondary);
}
.support-shell__retry {
  min-height: 40px;
  padding: 0 var(--space-xl);
}
@keyframes support-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .support-shell__spinner {
    animation: none;
  }
}
</style>
