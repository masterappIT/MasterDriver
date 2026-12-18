<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { apiFetch } from '../api';
import { copyText, inWeChat } from '../device';
import { t } from '../i18n';
import { toast } from '../toast';
import BrandLogo from './BrandLogo.vue';

export interface TripGroup {
  platform: 'WHATSAPP' | 'WECHAT';
  inviteUrl: string | null;
  qrUrl: string | null;
  expiresAt?: string | null;
  expired?: boolean;
}

/**
 * 行程群: the way into the group the dispatcher made for one trip (passenger, dispatcher, driver).
 * WhatsApp cannot be opened from inside WeChat, so there the link is copied.
 * Loaded through `apiFetch` -> Blob URL so cross-origin Capacitor WebViews attach `Authorization: Bearer`.
 */
const props = defineProps<{ group: TripGroup }>();
const qrObjectUrl = ref('');

function revokeQr() {
  if (qrObjectUrl.value) {
    URL.revokeObjectURL(qrObjectUrl.value);
    qrObjectUrl.value = '';
  }
}

watch(
  () => props.group.qrUrl,
  async (qrUrl) => {
    revokeQr();
    if (!qrUrl) return;
    try {
      const response = await apiFetch('GET', qrUrl.replace(/^\/api/, ''));
      qrObjectUrl.value = URL.createObjectURL(await response.blob());
    } catch {
      qrObjectUrl.value = '';
    }
  },
  { immediate: true },
);

onBeforeUnmount(revokeQr);

async function copyLink(url: string) {
  toast((await copyText(url)) ? t('已複製連結，請在 WhatsApp 打開') : t('複製失敗，請長按連結自行複製'));
}
</script>

<template>
  <div class="trip-group">
    <template v-if="group.platform === 'WHATSAPP' && group.inviteUrl">
      <button v-if="inWeChat" class="button block" type="button" @click="copyLink(group.inviteUrl)">
        <BrandLogo name="whatsapp" :size="18" mono />{{ t('複製 WhatsApp 群連結') }}
      </button>
      <a v-else class="button block" :href="group.inviteUrl" target="_blank" rel="noopener">
        <BrandLogo name="whatsapp" :size="18" mono />{{ t('用 WhatsApp 加入行程群') }}
      </a>
    </template>
    <template v-else-if="group.qrUrl && qrObjectUrl">
      <img :src="qrObjectUrl" :alt="t('行程群二維碼')" class="trip-group__qr" />
      <span class="hint">{{ t('在微信長按識別二維碼加入群聊') }}</span>
    </template>
  </div>
</template>

<style scoped>
.trip-group {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-sm);
  text-align: center;
}
.trip-group > .button {
  align-self: stretch;
}
.trip-group__qr {
  width: 220px;
  height: 220px;
  object-fit: contain;
  background: var(--color-surface);
}
</style>
