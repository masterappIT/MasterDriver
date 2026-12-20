<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, can } from '../api';
import { ask, notify } from '../feedback';
import { dateTime } from '../format';

type Tab = 'limits' | 'payment';
const route = useRoute();
const router = useRouter();

const availableTabs = computed<{ key: Tab; label: string }[]>(() => {
  const list: { key: Tab; label: string }[] = [{ key: 'limits', label: '防濫用上限' }];
  if (can.superAdmin()) list.push({ key: 'payment', label: '付款通道' });
  return list;
});

const tab = ref<Tab>(route.query.tab === 'payment' && can.superAdmin() ? 'payment' : 'limits');
watch(tab, (value) => void router.replace({ query: { ...route.query, tab: value } }));
watch(
  () => route.query.tab,
  (value) => {
    if (value === 'payment' && can.superAdmin()) tab.value = 'payment';
    else if (value === 'limits') tab.value = 'limits';
  },
);

// --------------------------------------------------------- Tab 1: 防濫用上限
interface Limits {
  bookingPerIpPerDay: number;
  bookingPerPagePerDay: number;
  bookingPerPhonePerPagePerDay: number;
  bookingPerPhonePerDay: number;
  bookingPendingPerPage: number;
  dealBookingPerPhonePerDay: number;
  dealBookingPerIpPerDay: number;
  dealBookingPerDriverPerDay: number;
  otpResendSeconds: number;
  otpPerPhonePerHour: number;
  otpPerIpPerHour: number;
  orderCreatePerMinute: number;
  orderCreatePerHour: number;
  orderCreatePerDay: number;
  openPoolOrdersPerDriver: number;
  openDealsPerDriver: number;
  openCarpoolsPerDriver: number;
  releaseLimitPerHour: number;
  releaseCooldownMinutes: number;
  carpoolSeatPerPhonePerDay: number;
  carpoolSeatPerIpPerDay: number;
  carpoolSeatPerDriverPerDay: number;
  crossDriverPagesPerPhone: number;
  crossDriverPagesPerIp: number;
  updatedAt: string;
  updatedBy: string | null;
}
type LimitField = { key: keyof typeof limitForm; label: string; hint: string; min: number; max: number };

const OTP_FIELDS: LimitField[] = [
  { key: 'otpResendSeconds', label: '同一個號碼隔多少秒才能再申請驗證碼', hint: '司機按「重新發送」要等的時間。', min: 30, max: 600 },
  { key: 'otpPerPhonePerHour', label: '同一個號碼每小時最多申請幾次', hint: '被人用來刷簡訊時可以調低。', min: 1, max: 20 },
  { key: 'otpPerIpPerHour', label: '同一個 IP 每小時最多申請幾次', hint: '同一個 Wi-Fi 下共用一個 IP，不要調得太低。', min: 1, max: 500 },
];
const ORDER_FIELDS: LimitField[] = [
  { key: 'orderCreatePerMinute', label: '每帳號每分鐘最多出幾張主單', hint: '往返／接駁只算 1 張主單。', min: 1, max: 120 },
  { key: 'orderCreatePerHour', label: '每帳號每小時最多出幾張主單', hint: '避免腳本洗版。', min: 1, max: 1000 },
  { key: 'orderCreatePerDay', label: '每帳號每天最多出幾張主單', hint: '預留高頻車隊司機容量。', min: 1, max: 5000 },
  { key: 'openPoolOrdersPerDriver', label: '每帳號同時在接單池有效待搶單上限', hint: '過期或已被接走的單不計入。', min: 1, max: 500 },
  { key: 'openDealsPerDriver', label: '每帳號同時進行中特價車上限', hint: '未過期且未關閉／刪除的特價車。', min: 1, max: 500 },
  { key: 'openCarpoolsPerDriver', label: '每帳號同時進行中拼車上限', hint: '未截止報位的拼車。', min: 1, max: 500 },
  { key: 'releaseLimitPerHour', label: '1 小時內主動退單達幾次觸發冷卻', hint: '防惡意搶單後秒退卡單（按行程計次）。', min: 1, max: 100 },
  { key: 'releaseCooldownMinutes', label: '觸發退單冷卻後暫停搶單分鐘數', hint: '冷卻期間不可搶新單，仍可正常瀏覽。', min: 1, max: 1440 },
];
const BOOKING_FIELDS: LimitField[] = [
  { key: 'bookingPerIpPerDay', label: '同一個 IP 每天最多送出幾筆預約', hint: '不含特價車與垃圾單。填 0 表示暫停所有名片頁的預約。', min: 0, max: 100 },
  { key: 'bookingPerPagePerDay', label: '每個名片頁每天最多收幾筆非垃圾預約', hint: '垃圾單不扣配額；超過後顯示「今天的預約已滿」。', min: 0, max: 1000 },
  { key: 'bookingPerPhonePerPagePerDay', label: '同一個電話對同一名片頁每天上限', hint: '精準防刷單，避免共用 Wi-Fi 誤傷。', min: 0, max: 100 },
  { key: 'bookingPerPhonePerDay', label: '同一個電話全站名片頁每天上限', hint: '填 0 表示暫停所有名片頁的預約。', min: 0, max: 500 },
  { key: 'bookingPendingPerPage', label: '每個名片頁同時待回覆上限', hint: '司機處理或標記垃圾後即釋放名額。', min: 0, max: 500 },
  { key: 'crossDriverPagesPerPhone', label: '10 分鐘內同電話向幾位不同司機下單觸發攔截', hint: '填 0 關閉此檢查。', min: 0, max: 100 },
  { key: 'crossDriverPagesPerIp', label: '10 分鐘內同 IP 向幾位不同司機下單觸發攔截', hint: '兜底防腳本；建議設較寬避免口岸共用網路誤殺。', min: 0, max: 200 },
];
const DEAL_FIELDS: LimitField[] = [
  { key: 'dealBookingPerPhonePerDay', label: '同一個乘客電話每天最多預約幾次特價車', hint: '填 0 表示暫停所有特價車的預約。', min: 0, max: 100 },
  { key: 'dealBookingPerIpPerDay', label: '同一個 IP 每天最多送出幾筆特價車預約', hint: '只用來擋大量灌單，不要調得太低。', min: 0, max: 1000 },
  { key: 'dealBookingPerDriverPerDay', label: '每位司機的特價車每天最多收幾筆預約', hint: '一位司機所有特價車一起算。', min: 0, max: 5000 },
];
const CARPOOL_FIELDS: LimitField[] = [
  { key: 'carpoolSeatPerPhonePerDay', label: '同一個乘客電話每天最多拼車報位幾次', hint: '獨立於名片頁限額；填 0 暫停拼車報位。', min: 0, max: 100 },
  { key: 'carpoolSeatPerIpPerDay', label: '同一個 IP 每天最多送出幾筆拼車報位', hint: '避免共用網路誤傷。', min: 0, max: 1000 },
  { key: 'carpoolSeatPerDriverPerDay', label: '每位司機的拼車每天最多收幾筆報位', hint: '一位司機所有拼車一起算。', min: 0, max: 5000 },
];

const limitForm = reactive({
  bookingPerIpPerDay: 0,
  bookingPerPagePerDay: 0,
  bookingPerPhonePerPagePerDay: 3,
  bookingPerPhonePerDay: 5,
  bookingPendingPerPage: 15,
  dealBookingPerPhonePerDay: 0,
  dealBookingPerIpPerDay: 0,
  dealBookingPerDriverPerDay: 0,
  otpResendSeconds: 60,
  otpPerPhonePerHour: 1,
  otpPerIpPerHour: 1,
  orderCreatePerMinute: 5,
  orderCreatePerHour: 40,
  orderCreatePerDay: 150,
  openPoolOrdersPerDriver: 20,
  openDealsPerDriver: 15,
  openCarpoolsPerDriver: 15,
  releaseLimitPerHour: 3,
  releaseCooldownMinutes: 30,
  carpoolSeatPerPhonePerDay: 5,
  carpoolSeatPerIpPerDay: 20,
  carpoolSeatPerDriverPerDay: 100,
  crossDriverPagesPerPhone: 3,
  crossDriverPagesPerIp: 10,
});
const limitSaved = ref('');
const limitMeta = ref<{ updatedAt: string; updatedBy: string | null } | null>(null);
const limitSaving = ref(false);
const limitError = ref('');
const limitDirty = computed(() => limitSaved.value !== '' && JSON.stringify(limitForm) !== limitSaved.value);

function fillLimits(limits: Limits) {
  for (const field of [...OTP_FIELDS, ...ORDER_FIELDS, ...BOOKING_FIELDS, ...DEAL_FIELDS, ...CARPOOL_FIELDS]) limitForm[field.key] = limits[field.key];
  limitSaved.value = JSON.stringify(limitForm);
  limitMeta.value = { updatedAt: limits.updatedAt, updatedBy: limits.updatedBy };
}

function resetLimits() {
  if (!limitSaved.value) return;
  Object.assign(limitForm, JSON.parse(limitSaved.value));
}

async function saveLimits() {
  limitSaving.value = true;
  try {
    fillLimits(await api<Limits>('PUT', '/settings/limits', { ...limitForm }));
    notify('防濫用設定已儲存，立即生效');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    limitSaving.value = false;
  }
}

// --------------------------------------------------------- Tab 2: 付款通道（僅超管）
type Provider = 'STRIPE' | 'ALIPAY_HK';
type Environment = 'sandbox' | 'production';
interface Channel {
  provider: Provider;
  environment: Environment;
  saved: boolean;
  enabled: boolean;
  publishableKey: string | null;
  secretKeyConfigured: boolean;
  webhookSecretConfigured: boolean;
  paymentMethods: string[];
  gatewayUrl: string | null;
  partner: string | null;
  appId: string | null;
  privateKeyConfigured: boolean;
  publicKeyConfigured: boolean;
  notifyUrl: string | null;
  returnUrl: string | null;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  lastTestMessage: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}
const METHODS: Record<string, string> = {
  card: '信用卡／扣帳卡',
  apple_pay: 'Apple Pay',
  google_pay: 'Google Pay',
  alipay: '支付寶',
  wechat_pay: '微信支付',
};
const ENV_LABEL: Record<Environment, string> = { sandbox: '測試（Sandbox）', production: '正式（Production）' };
const PATH: Record<Provider, string> = { STRIPE: 'stripe', ALIPAY_HK: 'alipay-hk' };

const channels = ref<Channel[]>([]);
const provider = ref<Provider>('STRIPE');
const environment = ref<Environment>('sandbox');
const channelBusy = ref(false);
const stripe = reactive({ publishableKey: '', secretKey: '', webhookSecret: '', paymentMethods: ['card'] as string[] });
const alipay = reactive({ gatewayUrl: 'https://openapi.alipay.com', partner: '', appId: '', privateKey: '', publicKey: '', notifyUrl: '', returnUrl: '' });
const currentChannel = computed(() => channels.value.find((c) => c.provider === provider.value && c.environment === environment.value));
const channelSavedSnapshot = ref('');
const channelDirty = computed(() => {
  if (!channelSavedSnapshot.value) return false;
  const current = provider.value === 'STRIPE' ? JSON.stringify(stripe) : JSON.stringify(alipay);
  return current !== channelSavedSnapshot.value;
});

function fillChannelForm() {
  const c = currentChannel.value;
  if (!c) return;
  Object.assign(stripe, { publishableKey: c.publishableKey ?? '', secretKey: '', webhookSecret: '', paymentMethods: c.paymentMethods.length ? [...c.paymentMethods] : ['card'] });
  Object.assign(alipay, {
    gatewayUrl: c.gatewayUrl ?? 'https://openapi.alipay.com',
    partner: c.partner ?? '',
    appId: c.appId ?? '',
    privateKey: '',
    publicKey: '',
    notifyUrl: c.notifyUrl ?? '',
    returnUrl: c.returnUrl ?? '',
  });
  channelSavedSnapshot.value = provider.value === 'STRIPE' ? JSON.stringify(stripe) : JSON.stringify(alipay);
}

function selectChannel(p: Provider, env: Environment) {
  provider.value = p;
  environment.value = env;
  fillChannelForm();
}

async function runChannel<T extends { channels?: Channel[] } | Channel[]>(action: () => Promise<T>, done: (res: T) => string) {
  channelBusy.value = true;
  try {
    const res = await action();
    channels.value = Array.isArray(res) ? res : (res.channels ?? channels.value);
    fillChannelForm();
    const text = done(res);
    if (text) notify(text);
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    channelBusy.value = false;
  }
}

const saveChannel = () =>
  runChannel(
    () => api<Channel[]>('PUT', `/payment-channels/${PATH[provider.value]}/${environment.value}`, provider.value === 'STRIPE' ? { ...stripe } : { ...alipay }),
    () => '已儲存。密鑰已加密，之後不會再顯示。',
  );

const testChannel = () =>
  runChannel(
    () => api<{ status: string; message: string; channels: Channel[] }>('POST', `/payment-channels/${PATH[provider.value]}/${environment.value}/test`),
    (res) => res.message,
  );

async function toggleChannel() {
  const c = currentChannel.value;
  if (!c) return;
  const next = !c.enabled;
  if (next && environment.value === 'production') {
    const ok = await ask({
      title: '啟用正式付款通道',
      text: '啟用正式環境後，之後上線的線上付款會使用這組設定收款。確定啟用？',
      confirm: '確定啟用',
      danger: true,
    });
    if (ok === null) return;
  }
  await runChannel(
    () => api<Channel[]>('POST', `/payment-channels/${PATH[provider.value]}/${environment.value}/${next ? 'enable' : 'disable'}`),
    () => (next ? '已啟用付款通道' : '已停用付款通道'),
  );
}

const channelStatusText = (c: Channel) =>
  !c.saved ? '未設定' : c.enabled ? '已啟用' : c.lastTestStatus === 'success' || c.lastTestStatus === 'warning' ? '檢查通過，未啟用' : '已儲存，未檢查';

async function loadLimits() {
  limitError.value = '';
  try {
    fillLimits(await api<Limits>('GET', '/settings/limits'));
  } catch (e) {
    limitError.value = (e as Error).message;
  }
}

onMounted(() => {
  void loadLimits();
  if (can.superAdmin()) void runChannel(() => api<Channel[]>('GET', '/payment-channels'), () => '');
});
</script>

<template>
  <section class="mt-page">
    <div class="page-head">
      <div>
        <h1>安全與通道</h1>
        <p class="page-head__desc">管理防濫用頻率上限{{ can.superAdmin() ? '及線上付款服務商金鑰（Stripe／AlipayHK）' : '' }}。</p>
      </div>
    </div>

    <div v-if="availableTabs.length > 1" class="mt-tabs" role="tablist" aria-label="安全與通道分類">
      <button
        v-for="item in availableTabs"
        :key="item.key"
        type="button"
        role="tab"
        class="mt-tab"
        :class="{ 'is-active': tab === item.key }"
        :aria-selected="tab === item.key"
        @click="tab = item.key"
      >
        {{ item.label }}
      </button>
    </div>

    <!-- Tab 1: 防濫用上限 -->
    <template v-if="tab === 'limits'">
      <div v-if="limitError" class="mt-banner is-danger">
        <span>{{ limitError }}</span>
        <button type="button" class="mt-action" @click="loadLimits">重試</button>
      </div>

      <form class="mt-page" @submit.prevent="saveLimits">
        <section class="mt-card">
          <div class="mt-card-head">
            <div>
              <h2>簡訊驗證碼</h2>
              <p>簡訊按則收費，用來防止被刷驗證碼；開發模式登入時同樣適用。</p>
            </div>
            <RouterLink to="/settings/login?tab=history">查看發送紀錄</RouterLink>
          </div>
          <div class="security__fields">
            <label v-for="field in OTP_FIELDS" :key="field.key" class="field">
              {{ field.label }}
              <input v-model.number="limitForm[field.key]" class="input" type="number" :min="field.min" :max="field.max" step="1" required />
              <span class="hint">{{ field.hint }}（可填 {{ field.min }} 到 {{ field.max }}）</span>
            </label>
          </div>
        </section>

        <section class="mt-card">
          <h2>名片頁預約</h2>
          <div class="security__fields">
            <label v-for="field in BOOKING_FIELDS" :key="field.key" class="field">
              {{ field.label }}
              <input v-model.number="limitForm[field.key]" class="input" type="number" :min="field.min" :max="field.max" step="1" required />
              <span class="hint">{{ field.hint }}（可填 {{ field.min }} 到 {{ field.max }}）</span>
            </label>
          </div>
        </section>

        <section class="mt-card">
          <h2>司機出單、接單池與防卡單</h2>
          <div class="security__fields">
            <label v-for="field in ORDER_FIELDS" :key="field.key" class="field">
              {{ field.label }}
              <input v-model.number="limitForm[field.key]" class="input" type="number" :min="field.min" :max="field.max" step="1" required />
              <span class="hint">{{ field.hint }}（可填 {{ field.min }} 到 {{ field.max }}）</span>
            </label>
          </div>
        </section>

        <section class="mt-card">
          <h2>特價車預約</h2>
          <div class="security__fields">
            <label v-for="field in DEAL_FIELDS" :key="field.key" class="field">
              {{ field.label }}
              <input v-model.number="limitForm[field.key]" class="input" type="number" :min="field.min" :max="field.max" step="1" required />
              <span class="hint">{{ field.hint }}（可填 {{ field.min }} 到 {{ field.max }}）</span>
            </label>
          </div>
        </section>

        <section class="mt-card">
          <h2>拼車報位（獨立限額）</h2>
          <div class="security__fields">
            <label v-for="field in CARPOOL_FIELDS" :key="field.key" class="field">
              {{ field.label }}
              <input v-model.number="limitForm[field.key]" class="input" type="number" :min="field.min" :max="field.max" step="1" required />
              <span class="hint">{{ field.hint }}（可填 {{ field.min }} 到 {{ field.max }}）</span>
            </label>
          </div>
        </section>

        <div class="mt-card">
          <div class="mt-save-bar" style="padding-top: 0; border-top: 0">
            <span v-if="limitDirty" class="mt-save-bar__dirty">有未儲存的修改</span>
            <span v-else-if="limitMeta?.updatedBy" class="mt-save-bar__meta">
              最後修改：{{ dateTime(limitMeta.updatedAt) }} {{ limitMeta.updatedBy }}
            </span>
            <span v-else class="mt-save-bar__meta">修改後立即生效並寫入操作紀錄</span>
            <div class="mt-save-bar__actions">
              <button v-if="limitDirty" type="button" class="button secondary" @click="resetLimits">還原</button>
              <button class="button" type="submit" :disabled="limitSaving || !limitDirty">{{ limitSaving ? '儲存中…' : '儲存上限設定' }}</button>
            </div>
          </div>
        </div>
      </form>
    </template>

    <!-- Tab 2: 付款通道（僅超級管理員） -->
    <template v-else-if="tab === 'payment' && can.superAdmin()">
      <div class="mt-banner is-info">
        <span>這裡只管理 Stripe 與 AlipayHK 金鑰設定；訂閱與點數的線上付款接上後，會使用「已啟用」的那組設定。</span>
      </div>

      <div class="security__channels">
        <button
          v-for="c in channels"
          :key="`${c.provider}-${c.environment}`"
          type="button"
          class="security__channel-card"
          :class="{ 'is-active': c.provider === provider && c.environment === environment }"
          @click="selectChannel(c.provider, c.environment)"
        >
          <strong>{{ c.provider === 'STRIPE' ? 'Stripe' : 'AlipayHK' }}</strong>
          <span class="mt-muted">{{ ENV_LABEL[c.environment] }}</span>
          <span class="mt-status" :class="c.enabled ? 'completed' : c.saved ? 'warning' : ''">{{ channelStatusText(c) }}</span>
        </button>
      </div>

      <form v-if="currentChannel" class="mt-card" @submit.prevent="saveChannel">
        <h2>{{ provider === 'STRIPE' ? 'Stripe' : 'AlipayHK' }}・{{ ENV_LABEL[environment] }}</h2>
        <fieldset :disabled="channelBusy" class="security__channel-fields">
          <template v-if="provider === 'STRIPE'">
            <label class="field">
              Publishable key
              <input v-model="stripe.publishableKey" class="input" :placeholder="environment === 'production' ? 'pk_live_…' : 'pk_test_…'" required />
            </label>
            <label class="field">
              Secret key（{{ currentChannel.secretKeyConfigured ? '已加密儲存；留空不變' : '必填' }}）
              <input v-model="stripe.secretKey" class="input" type="password" autocomplete="off" :placeholder="environment === 'production' ? 'sk_live_…' : 'sk_test_…'" />
            </label>
            <label class="field">
              Webhook 簽章密鑰（{{ currentChannel.webhookSecretConfigured ? '已加密儲存；留空不變' : '選填' }}）
              <input v-model="stripe.webhookSecret" class="input" type="password" autocomplete="off" placeholder="whsec_…" />
            </label>
            <div class="field">
              付款方式
              <div class="mt-check-pills">
                <label
                  v-for="(label, key) in METHODS"
                  :key="key"
                  class="mt-check-pill"
                  :class="{ 'is-checked': stripe.paymentMethods.includes(key) }"
                >
                  <input v-model="stripe.paymentMethods" type="checkbox" :value="key" />
                  <span>{{ label }}</span>
                </label>
              </div>
            </div>
          </template>
          <template v-else>
            <label class="field security__full">支付網關（HTTPS）<input v-model="alipay.gatewayUrl" class="input" required /></label>
            <label class="field">商戶 ID（Partner）<input v-model="alipay.partner" class="input" inputmode="numeric" maxlength="16" placeholder="2160 開頭的 16 位數字" required /></label>
            <label class="field">App ID（選填）<input v-model="alipay.appId" class="input" /></label>
            <label class="field security__full">
              應用私鑰 PKCS8 PEM（{{ currentChannel.privateKeyConfigured ? '已加密儲存；留空不變' : '必填' }}）
              <textarea v-model="alipay.privateKey" class="input security__key" autocomplete="off" spellcheck="false" />
            </label>
            <label class="field security__full">
              支付寶公鑰 SPKI PEM（{{ currentChannel.publicKeyConfigured ? '已加密儲存；留空不變' : '必填' }}）
              <textarea v-model="alipay.publicKey" class="input security__key" autocomplete="off" spellcheck="false" />
            </label>
            <label class="field">異步通知地址（選填）<input v-model="alipay.notifyUrl" class="input" placeholder="https://" /></label>
            <label class="field">同步返回地址（選填）<input v-model="alipay.returnUrl" class="input" placeholder="https://" /></label>
          </template>
        </fieldset>
        <div class="mt-save-bar">
          <div class="mt-save-bar__meta">
            <span v-if="channelDirty" class="mt-save-bar__dirty">有未儲存的修改 · </span>
            最後修改：{{ dateTime(currentChannel.updatedAt) }} {{ currentChannel.updatedBy ?? '' }}
            · 最後檢查：{{ dateTime(currentChannel.lastTestedAt) }} {{ currentChannel.lastTestMessage ?? '' }}
          </div>
          <div class="mt-save-bar__actions">
            <button v-if="channelDirty" class="button secondary" type="button" :disabled="channelBusy" @click="fillChannelForm">還原</button>
            <button class="button secondary" type="button" :disabled="channelBusy || !currentChannel.saved || channelDirty" @click="testChannel">
              {{ provider === 'STRIPE' ? '連線檢查' : '金鑰格式檢查' }}
            </button>
            <button class="button" type="submit" :disabled="channelBusy || !channelDirty">儲存</button>
            <button class="button" :class="{ danger: currentChannel.enabled, secondary: !currentChannel.enabled }" type="button" :disabled="channelBusy || !currentChannel.saved" @click="toggleChannel">
              {{ currentChannel.enabled ? '停用' : '啟用' }}
            </button>
          </div>
        </div>
      </form>
    </template>
  </section>
</template>

<style scoped>
.security__fields {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 16px 20px;
  align-items: start;
}

.security__channels {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 14px;
}

.security__channel-card {
  display: grid;
  gap: 6px;
  justify-items: start;
  padding: 16px 18px;
  border: 2px solid #e1e8f2;
  border-radius: 14px;
  background: #fff;
  text-align: left;
  cursor: pointer;
}

.security__channel-card.is-active {
  border-color: var(--color-primary);
  background: #f5f9ff;
}

.security__channel-fields {
  border: 0;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px 20px;
  align-items: end;
}

.security__full {
  grid-column: 1 / -1;
}

.security__key {
  min-height: 90px;
  font-family: ui-monospace, monospace;
  font-size: 12px;
}

@media (max-width: 700px) {
  .security__channel-fields {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
