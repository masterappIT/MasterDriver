<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { session } from '../api';
import PageBack from '../components/PageBack.vue';
import { t } from '../i18n';
import { openSupportChat, supportChat } from '../masterbox';

/**
 * 客服 (2026-11-19): opens MasterBox's chat (masterbox.ts). Since 2026-11-28 a phone sees only MasterBox's screen: the
 * chat covers this page, with MasterBox's title bar and close button, and closing it goes back as 返回 does. This page
 * is what shows under it: while it loads, when it cannot open, and on a computer, where the chat sits in the corner.
 */
const top = ref<InstanceType<typeof PageBack> | null>(null);
let close: (() => void) | null = null;

onMounted(() => {
  close = openSupportChat(() => top.value?.back());
});
onBeforeUnmount(() => {
  close?.();
});
</script>

<template>
  <div class="page support-chat">
    <PageBack ref="top" :title="t('客服')" :fallback="session.user ? '/app/me' : '/'" history />
    <p v-if="supportChat.state === 'failed'" class="notice error">{{ t('客服暫時打不開，請檢查網路後再試') }}</p>
    <p v-else-if="supportChat.state !== 'ready'" class="muted">{{ t('客服載入中…') }}</p>
  </div>
</template>
