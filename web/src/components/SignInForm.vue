<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { api, errorText, loadSession, rememberToken, session } from '../api';
import { t } from '../i18n';
import AppIcon from './AppIcon.vue';
import { isNativeApp } from '../native';

const emit = defineEmits<{ signedIn: []; step: [sent: boolean] }>();

type CountryCode = '+852' | '+86' | '+853';
const REGIONS: { code: CountryCode; name: string; dot: 'hk' | 'mainland' | 'macau' }[] = [
  { code: '+852', name: '香港', dot: 'hk' },
  { code: '+86', name: '內地', dot: 'mainland' },
  { code: '+853', name: '澳門', dot: 'macau' },
];
const AREA_NAME: Record<CountryCode, string> = { '+852': '香港', '+86': '內地', '+853': '澳門' };
const PLACEHOLDER: Record<CountryCode, string> = {
  '+852': '輸入 8 位香港手機號碼',
  '+86': '輸入 11 位內地手機號碼',
  '+853': '輸入 8 位澳門手機號碼',
};

const countryCode = ref<CountryCode>('+852');
const phone = ref('');
const code = ref('');
const sent = ref(false);
const wait = ref(0);
const waitTarget = ref('');
const waitingThisNumber = computed(() => wait.value > 0 && waitTarget.value === `${countryCode.value}:${phone.value.trim()}`);
const busy = ref(false);
const error = ref('');
const phoneInput = ref<HTMLInputElement | null>(null);
const codeInput = ref<HTMLInputElement | null>(null);
let timer: ReturnType<typeof setInterval> | undefined;

watch(sent, (value) => emit('step', value));

/**
 * The areas whose SMS is not set up, as the server says. They cannot be chosen, and the form says
 * which areas can sign in now; the server still refuses the others. If the list cannot be loaded,
 * every area stays open and the request's own error says why.
 */
const COUNTRY_ORDER: CountryCode[] = ['+852', '+86', '+853'];
const closedAreas = ref<CountryCode[]>([]);
const areaClosed = computed(() => closedAreas.value.includes(countryCode.value));
/** Whether the open areas have been loaded (or failed to load) from the server. */
const areasLoaded = ref(false);
/**
 * The App shows only the areas that can sign in now, so a closed area never appears as a dead button;
 * once the server opens one it shows up with no App update. The web keeps every area with the note below.
 */
const shownRegions = computed(() =>
  isNativeApp ? (areasLoaded.value ? REGIONS.filter((region) => !closedAreas.value.includes(region.code)) : []) : REGIONS,
);
/** e.g. "目前只可以用 +86 內地號碼登入，香港、澳門號碼暫未開通。" */
const areasNote = computed(() => {
  if (!closedAreas.value.length) return '';
  const open = COUNTRY_ORDER.filter((area) => !closedAreas.value.includes(area));
  if (!open.length) return '暫時未能發送簡訊驗證碼。';
  if (isNativeApp) return '';
  const closedNames = closedAreas.value.map((area) => AREA_NAME[area]).join('、');
  return `目前只可以用 ${open.map((area) => `${area} ${AREA_NAME[area]}`).join('、')}號碼登入，${closedNames}號碼暫未開通。`;
});

onMounted(async () => {
  try {
    const { areas } = await api<{ areas: { countryCode: CountryCode; available: boolean }[] }>('GET', '/auth/otp/areas');
    closedAreas.value = areas.filter((area) => !area.available).map((area) => area.countryCode);
    const open = areas.find((area) => area.available);
    if (areaClosed.value && open) countryCode.value = open.countryCode;
  } catch {
    closedAreas.value = [];
  } finally {
    areasLoaded.value = true;
  }
});

/** The six digit slots of the code, filled as the driver types into the one real input underneath. */
const slots = computed(() => Array.from({ length: 6 }, (_, index) => code.value[index] ?? ''));

function selectArea(area: CountryCode) {
  if (closedAreas.value.includes(area)) return;
  countryCode.value = area;
  error.value = '';
  setTimeout(() => phoneInput.value?.focus(), 0);
}

function clearPhone() {
  phone.value = '';
  error.value = '';
  setTimeout(() => phoneInput.value?.focus(), 0);
}

function countdown(seconds: number) {
  waitTarget.value = `${countryCode.value}:${phone.value.trim()}`;
  wait.value = seconds;
  clearInterval(timer);
  timer = setInterval(() => {
    wait.value -= 1;
    if (wait.value <= 0) clearInterval(timer);
  }, 1000);
}

async function requestCode() {
  error.value = '';
  busy.value = true;
  try {
    const result = await api<{ resendAfterSeconds: number }>('POST', '/auth/otp/request', { countryCode: countryCode.value, phone: phone.value });
    sent.value = true;
    countdown(result.resendAfterSeconds);
    setTimeout(() => codeInput.value?.focus(), 0);
  } catch (e) {
    error.value = errorText(e);
    const retry = (e as { detail?: { retryAfterSeconds?: number } }).detail?.retryAfterSeconds;
    if (retry) countdown(retry);
  } finally {
    busy.value = false;
  }
}

async function verify() {
  // The sixth digit and a tap on 登入 can arrive together; send the code once.
  if (busy.value || code.value.length !== 6) return;
  error.value = '';
  busy.value = true;
  try {
    const result = await api<{ token: string }>('POST', '/auth/otp/verify', { countryCode: countryCode.value, phone: phone.value, code: code.value });
    codeInput.value?.blur();
    rememberToken(result.token);
    await loadSession();
    if (!session.user) await loadSession();
    if (!session.user) {
      error.value = t('驗證已通過，但暫時無法載入帳號資料，請重新整理頁面再試。');
      return;
    }
    emit('signedIn');
  } catch (e) {
    error.value = errorText(e);
    // A wrong code: empty the boxes and keep the keyboard up for the next try.
    code.value = '';
    setTimeout(() => codeInput.value?.focus(), 0);
  } finally {
    busy.value = false;
  }
}

/**
 * Only digits go into the code, so pasting "驗證碼 123456" still works. The sixth digit signs in
 * at once (typed, pasted, or filled in by the phone from the SMS), so the keyboard never has to
 * be closed to reach 登入.
 */
function onCode(event: Event) {
  code.value = (event.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6);
  if (code.value.length === 6) void verify();
}

/** Back to step one to fix the number; the countdown keeps running, as the server's limit does. */
function changeNumber() {
  sent.value = false;
  code.value = '';
  error.value = '';
  setTimeout(() => phoneInput.value?.focus(), 0);
}

onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <form class="sign-in" @submit.prevent="sent ? verify() : requestCode()">
    <div v-if="error" class="notice error sign-in__error" role="alert">{{ error }}</div>

    <template v-if="!sent">
      <!-- Unified 3-region segmented track: one tap switches region without duplicating the +code twice. -->
      <div v-if="shownRegions.length > 1" class="sign-in__track" role="radiogroup" :aria-label="t('號碼地區')">
        <button
          v-for="region in shownRegions"
          :key="region.code"
          type="button"
          role="radio"
          class="sign-in__tab"
          :class="{ 'sign-in__tab--on': countryCode === region.code }"
          :aria-checked="countryCode === region.code"
          :disabled="closedAreas.includes(region.code)"
          @click="selectArea(region.code)"
        >
          <span class="sign-in__dot" :class="`sign-in__dot--${region.dot}`" aria-hidden="true"></span>
          <span>{{ t(region.name) }}</span>
        </button>
      </div>

      <!-- Tactile soft-filled phone input pod: crisp contrast on white without heavy table borders. -->
      <!-- In the App the area comes from the server, so the number field waits for it instead of flashing another code. -->
      <div class="sign-in__pod" :style="isNativeApp && !areasLoaded ? { visibility: 'hidden' } : undefined">
        <span class="sign-in__prefix" aria-hidden="true">{{ countryCode }}</span>
        <span class="sign-in__sep" aria-hidden="true"></span>
        <input
          ref="phoneInput"
          v-model="phone"
          class="sign-in__number"
          type="tel"
          inputmode="numeric"
          autocomplete="tel-national"
          :placeholder="t(PLACEHOLDER[countryCode])"
          :aria-label="t('手機號碼')"
          required
        />
        <button v-if="phone" class="sign-in__clear" type="button" :aria-label="t('清除號碼')" @click="clearPhone">
          <AppIcon name="cancel" :size="20" />
        </button>
      </div>

      <p v-if="areasNote" class="sign-in__closed" role="status">
        {{ t(areasNote) }}<RouterLink to="/support">{{ t('有問題請聯絡客服') }}</RouterLink>
      </p>

      <button class="button large block sign-in__submit" type="submit" :disabled="busy || waitingThisNumber || areaClosed">
        {{ waitingThisNumber ? t(`${wait} 秒後可重新發送`) : busy ? t('發送中…') : t('取得驗證碼') }}
      </button>
      <p class="sign-in__note">{{ t('驗證一次手機，之後在這部手機都會記住你') }}</p>
    </template>

    <template v-else>
      <div class="sign-in__sent-bar">
        <span class="sign-in__sent-to">
          {{ t('已發送至') }} <strong>{{ countryCode }} {{ phone }}</strong>
        </span>
        <button class="sign-in__link" type="button" @click="changeNumber">{{ t('更改號碼') }}</button>
      </div>

      <!-- Six tactile slots under one real input, keeping paste and one-time-code autofill. -->
      <div class="sign-in__slots">
        <input
          ref="codeInput"
          :value="code"
          class="sign-in__code"
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength="6"
          :aria-label="t('6 位驗證碼')"
          required
          @input="onCode"
        />
        <span v-for="(digit, index) in slots" :key="index" class="sign-in__slot" :class="{ filled: digit, next: index === code.length }" aria-hidden="true">{{ digit }}</span>
      </div>

      <p class="sign-in__wait">{{ t('簡訊可能要 1 分鐘左右才收到，請稍候。重新發送後，收到哪一則驗證碼都可以用。') }}</p>

      <button class="button large block sign-in__submit" type="submit" :disabled="busy || code.length !== 6">{{ busy ? t('登入中…') : t('登入') }}</button>

      <p class="sign-in__note">
        <span v-if="wait > 0">{{ t(`${wait} 秒後可重新發送驗證碼`) }}</span>
        <button v-else class="sign-in__link" type="button" :disabled="busy" @click="requestCode">{{ t('沒收到？重新發送驗證碼') }}</button>
      </p>
    </template>
  </form>
</template>

<style scoped>
.sign-in {
  display: flex;
  flex-direction: column;
  gap: var(--space-lg);
}
.sign-in__error {
  margin: 0;
}

/* Unified 3-region segmented capsule track */
.sign-in__track {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  border-radius: 14px;
  background: #f1f5fa;
}
.sign-in__tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 40px;
  padding: 0 var(--space-sm);
  border: none;
  border-radius: 11px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: var(--font-label);
  font-weight: 600;
  cursor: pointer;
  transition:
    background 0.18s ease,
    color 0.18s ease,
    box-shadow 0.18s ease;
}
.sign-in__tab--on {
  background: var(--color-surface);
  color: var(--color-text);
  font-weight: 700;
  box-shadow: 0 2px 8px rgba(20, 32, 51, 0.08);
}
.sign-in__tab:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.sign-in__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}
.sign-in__dot--hk {
  background: var(--plate-gold);
  box-shadow: inset 0 0 0 1px rgba(20, 32, 51, 0.32);
}
.sign-in__dot--mainland {
  background: var(--color-teal);
}
.sign-in__dot--macau {
  background: var(--plate-black);
}

/* Soft-surface phone input pod */
.sign-in__pod {
  display: flex;
  align-items: center;
  min-height: 58px;
  padding: 0 var(--space-md) 0 var(--space-lg);
  border: 1.5px solid #e4ecf5;
  border-radius: 16px;
  background: #f5f8fc;
  transition:
    background 0.18s ease,
    border-color 0.18s ease,
    box-shadow 0.18s ease;
}
.sign-in__pod:focus-within {
  border-color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: 0 6px 20px rgba(31, 95, 214, 0.11);
}
.sign-in__prefix {
  flex-shrink: 0;
  min-width: 50px;
  color: var(--color-primary);
  font-size: 20px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
.sign-in__sep {
  width: 1px;
  height: 22px;
  margin: 0 var(--space-md);
  background: #d5dfec;
  flex-shrink: 0;
}
.sign-in__number {
  flex: 1;
  min-width: 0;
  height: 54px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 21px;
  font-weight: 700;
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
  outline: none;
}
.sign-in__number::placeholder {
  color: var(--color-text-muted);
  font-size: var(--font-body);
  font-weight: 400;
  letter-spacing: normal;
}
.sign-in__clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 36px;
  height: 36px;
  padding: 0;
  border: none;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
}
.sign-in__clear:active {
  color: var(--color-text-secondary);
}

/* Step 2: OTP slots */
.sign-in__sent-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  padding: 10px var(--space-md);
  border-radius: 14px;
  background: #f4f7fb;
}
.sign-in__sent-to {
  color: var(--color-text-secondary);
  font-size: var(--font-label);
}
.sign-in__sent-to strong {
  color: var(--color-text);
  font-variant-numeric: tabular-nums;
}
.sign-in__slots {
  position: relative;
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: var(--space-sm);
}
.sign-in__code {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  opacity: 0;
  border: none;
  font-size: 17px;
  caret-color: transparent;
}
.sign-in__slot {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 56px;
  border: 1.5px solid #e4ecf5;
  border-radius: 14px;
  background: #f5f8fc;
  color: var(--color-text);
  font-size: 24px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  transition:
    background 0.16s ease,
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}
.sign-in__slot.filled {
  border-color: var(--color-primary-dark);
  background: var(--color-surface);
}
.sign-in__code:focus ~ .sign-in__slot.next {
  border-color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: 0 4px 14px rgba(31, 95, 214, 0.14);
}
.sign-in__code:focus ~ .sign-in__slot.next::after {
  content: '';
  width: 2px;
  height: 22px;
  border-radius: 1px;
  background: var(--color-primary);
  animation: slot-caret 1s steps(2, start) infinite;
}
@keyframes slot-caret {
  to {
    opacity: 0;
  }
}

.sign-in__closed {
  margin: calc(var(--space-xs) * -1) 0 0;
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-input);
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: var(--font-caption);
  line-height: 1.6;
}
.sign-in__closed a {
  color: var(--color-primary-dark);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.sign-in__wait {
  margin: calc(var(--space-xs) * -1) 0 0;
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  line-height: 1.6;
}
.sign-in__submit {
  min-height: 54px;
  margin-top: 2px;
  background: linear-gradient(135deg, #2b6ee8 0%, var(--color-primary) 58%, #164db5 100%);
  box-shadow: 0 10px 22px rgba(31, 95, 214, 0.24);
  font-size: var(--font-body-large);
  letter-spacing: 0.03em;
}
.sign-in__submit:active:not(:disabled) {
  background: var(--color-primary-dark);
}
.sign-in__submit:disabled {
  background: var(--color-primary);
  box-shadow: none;
}
.sign-in__note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--space-sm);
  margin: calc(var(--space-xs) * -1) 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-caption);
  text-align: center;
}
.sign-in__link {
  padding: 0;
  border: none;
  background: none;
  color: var(--color-primary);
  font: inherit;
  font-size: var(--font-label);
  font-weight: 700;
  cursor: pointer;
}
.sign-in__link:disabled {
  opacity: 0.5;
}

@media (max-width: 359px) {
  .sign-in__pod {
    padding-left: var(--space-md);
  }
  .sign-in__number {
    font-size: 19px;
  }
  .sign-in__slots {
    gap: 6px;
  }
  .sign-in__slot {
    height: 48px;
    font-size: 21px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .sign-in__code:focus ~ .sign-in__slot.next::after {
    animation: none;
  }
}
</style>
