<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { api, errorText } from '../api';
import { alertPreference, playTone, TONES, unlockSound, type AlertTone } from '../alert-sound';
import PageBack from '../components/PageBack.vue';
import { t } from '../i18n';
import {
  APP_ACTIVE_EVENT,
  enableNativePushNotifications,
  getNativePushPermission,
  isNativeApp,
  nativePlatform,
  openNativeNotificationSettings,
  type NativePushPermissionState,
} from '../native';
import { toast } from '../toast';

type Group = 'DISPATCHED' | 'CLAIMED' | 'BOOKINGS' | 'SUPPORT' | 'POOL';

/**
 * 通知設定: the sound is kept on this phone (like Master Travel); which notifications to receive
 * is kept with the account, and a group turned off is not recorded at all.
 */
const GROUPS: { key: Group; title: string; detail: string }[] = [
  { key: 'POOL', title: '接單池新單', detail: '有人把新單放到接單池時推播通知（App 鎖屏即時提醒）' },
  { key: 'DISPATCHED', title: '我出的單', detail: '有司機接單、乘客確認行程、行程完成' },
  { key: 'CLAIMED', title: '我接的單', detail: '被取消、被改派、已結清、可以看乘客電話了' },
  { key: 'BOOKINGS', title: '名片頁詢價與拼車', detail: '新詢價、乘客同意報價、乘客取消；拼車有人報位、取消、成行、截止' },
  { key: 'SUPPORT', title: '客服', detail: '客服回覆你' },
];

const sound = ref(alertPreference.sound);
const tone = ref<AlertTone>(alertPreference.tone);
const off = ref<Group[] | null>(null);
const error = ref('');
const pushPerm = ref<NativePushPermissionState>('unavailable');
const platform = nativePlatform();

const soundDetail = computed(() => {
  if (!isNativeApp) {
    return '打開 MasterDriver 後先點一下畫面，之後有新通知才會響。iPhone 靜音時不響，也不支援震動';
  }
  if (platform === 'android') {
    return 'App 開啟時的站內提醒音與震動；鎖屏或背景推播的鈴聲與震動由手機系統通知設定控制';
  }
  return 'App 開啟時的站內提醒音；iPhone 切至靜音模式時不響。鎖屏或背景推播由系統通知控制';
});

async function refreshPushPermission() {
  if (!isNativeApp) return;
  pushPerm.value = await getNativePushPermission();
}

async function turnOnSystemPush() {
  if (pushPerm.value === 'prompt' || pushPerm.value === 'prompt-with-rationale') {
    const next = await enableNativePushNotifications();
    pushPerm.value = next;
    if (next === 'granted') toast('已開啟系統推播通知');
    return;
  }
  const opened = await openNativeNotificationSettings();
  if (!opened) {
    toast('請到手機「設定 → MasterDriver → 通知」開啟允許通知');
  }
}

async function preview(which: AlertTone) {
  if (!(await unlockSound()) || !playTone(which)) toast('這個瀏覽器不能播放提示音');
}

async function setSound() {
  alertPreference.sound = sound.value;
  if (sound.value) await preview(tone.value);
}

async function setTone(which: AlertTone) {
  tone.value = which;
  alertPreference.tone = which;
  await preview(which);
}

async function toggle(key: Group, on: boolean) {
  if (!off.value) return;
  const before = off.value;
  off.value = on ? before.filter((group) => group !== key) : [...before, key];
  try {
    off.value = (await api<{ off: Group[] }>('PUT', '/me/notification-settings', { off: off.value })).off;
    toast('已更新');
  } catch {
    off.value = before;
    toast('更新失敗，請再試一次');
  }
}

onMounted(async () => {
  if (typeof window !== 'undefined') {
    window.addEventListener(APP_ACTIVE_EVENT, refreshPushPermission);
  }
  void refreshPushPermission();
  try {
    off.value = (await api<{ off: Group[] }>('GET', '/me/notification-settings')).off;
  } catch (e) {
    error.value = errorText(e);
  }
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener(APP_ACTIVE_EVENT, refreshPushPermission);
  }
});
</script>

<template>
  <div class="page">
    <!-- Opened from 通知 and from 我的: 返回 goes back to whichever it was. -->
    <PageBack :title="t('通知設定')" fallback="/app/notifications" history />
    <div v-if="error" class="notice error">{{ error }}</div>

    <section
      v-if="isNativeApp && (pushPerm === 'denied' || pushPerm === 'prompt' || pushPerm === 'prompt-with-rationale')"
      class="card settings__push-banner"
    >
      <div class="settings__push-copy">
        <strong>{{ pushPerm === 'denied' ? t('這部手機尚未允許系統通知') : t('開啟系統鎖屏推播通知') }}</strong>
        <small>
          {{
            pushPerm === 'denied'
              ? platform === 'android'
                ? t('目前鎖屏或切到其他 App 時收不到新單、詢價與客服提醒，請開啟系統通知權限。')
                : t('請到手機「設定 → MasterDriver → 通知」開啟允許通知，鎖屏時才收得到新單與客服提醒。')
              : t('允許通知後，手機鎖屏或切到微信、WhatsApp 時也能即時收到新單與客服回覆。')
          }}
        </small>
      </div>
      <button
        v-if="pushPerm !== 'denied' || platform === 'android'"
        class="button small"
        type="button"
        @click="turnOnSystemPush"
      >
        {{ pushPerm === 'denied' ? t('前往系統設定') : t('開啟通知') }}
      </button>
    </section>

    <section class="card settings__group">
      <span class="section-label">{{ t('這部手機') }}</span>
      <label class="settings__line">
        <span class="settings__text">
          {{ t('提示音和震動') }}
          <small>{{ t(soundDetail) }}</small>
        </span>
        <input v-model="sound" class="switch" type="checkbox" @change="setSound" />
      </label>
      <div v-if="sound" class="settings__line">
        <span class="settings__text">{{ t('提示音') }}</span>
        <span class="segment" role="group" :aria-label="t('提示音')">
          <button v-for="(shape, key) in TONES" :key="key" type="button" :aria-pressed="tone === key" @click="setTone(key)">
            {{ t(shape.label) }}
          </button>
        </span>
      </div>
    </section>

    <section v-if="off" class="card settings__group">
      <span class="section-label">{{ t('要收的通知') }}</span>
      <label v-for="group in GROUPS" :key="group.key" class="settings__line">
        <span class="settings__text">
          {{ t(group.title) }}
          <small>{{ t(group.detail) }}</small>
        </span>
        <input
          class="switch"
          type="checkbox"
          :checked="!off.includes(group.key)"
          @change="toggle(group.key, ($event.target as HTMLInputElement).checked)"
        />
      </label>
    </section>

    <p class="settings__note">
      {{
        isNativeApp
          ? t('手機鎖屏或切到其他 App 時仍會收到系統推播；如未收到，請檢查手機系統設定是否允許通知。')
          : t('通知只在 MasterDriver 開著時收到。關掉頁面、切到其他 App 或手機鎖屏後收不到，下次打開時在通知列表看得到。')
      }}
    </p>
  </div>
</template>

<style scoped>
.settings__group {
  padding-top: var(--space-md);
  padding-bottom: var(--space-sm);
}
.settings__push-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  border-color: rgba(230, 162, 6, 0.36);
  background: var(--color-gold-tint);
}
.settings__push-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.settings__push-copy strong {
  color: var(--color-gold-ink);
  font-size: var(--font-label);
}
.settings__push-copy small {
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  line-height: 1.5;
}
.settings__line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  min-height: 52px;
  padding: var(--space-sm) 0;
  font-weight: 600;
}
.settings__line + .settings__line {
  border-top: 1px solid var(--color-divider);
}
.settings__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.settings__text small {
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  font-weight: 400;
  line-height: 1.5;
}
.settings__note {
  color: var(--color-text-secondary);
  font-size: var(--font-label);
  line-height: 1.7;
}
</style>
