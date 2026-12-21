<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, can } from '../api';
import AdminSelect from '../components/AdminSelect.vue';
import OtpWaitTable, { type RouteWait } from '../components/OtpWaitTable.vue';
import SmsCostCard, { type SmsCostRange, type SmsCostResponse } from '../components/SmsCostCard.vue';
import { ask, notify } from '../feedback';
import { dateTime } from '../format';

/**
 * 簡訊與登入：預設先看「發送狀態與紀錄」方便排障；「通道與路由」統一呈現號碼區分流；
 * 「審核與開發測試」隔離高危開關，並保留開發模式登入所有既有安全規範（見
 * .github/instructions/phone-login-development-mode.instructions.md）。
 */
type Tab = 'history' | 'channels' | 'testing';
type CountryCode = '+852' | '+86' | '+853';
type SmsRoute = 'DOMESTIC' | 'INTERNATIONAL';
type Provider = 'SMS253' | 'SPUG' | 'ACCESSYOU';
type AccessYouMode = 'VERCODE' | 'OTP_TEMPLATE';
type AccessYouVar = 'a' | 'b' | 'c' | 'd' | 'e' | 'f';
type AccessYouOptionalVar = '' | AccessYouVar;
type SmsPriceCurrency = 'HKD' | 'CNY' | 'USD';

interface DevelopmentStatus {
  enabled: boolean;
  updatedAt: string;
  updatedBy: string | null;
}
interface AppReviewStatus {
  enabled: boolean;
  countryCode: CountryCode;
  phone: string;
  expiresAt: string | null;
  updatedAt: string;
  updatedBy: string | null;
}
interface Channel {
  route: SmsRoute;
  provider: Provider;
  enabled: boolean;
  endpoint: string;
  account: string;
  passwordConfigured: boolean;
  template: string;
  testPhone: string;
  unitPrice: number;
  priceCurrency: SmsPriceCurrency;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  lastTestMessage: string | null;
  updatedAt: string;
  updatedBy: string | null;
}
interface Spug {
  enabled: boolean;
  endpoint: string;
  templateConfigured: boolean;
  testPhone: string;
  unitPrice: number;
  priceCurrency: SmsPriceCurrency;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  lastTestMessage: string | null;
  updatedAt: string;
  updatedBy: string | null;
}
interface AccessYou {
  enabled: boolean;
  mode: AccessYouMode;
  endpoint: string;
  accountNo: string;
  apiUser: string;
  apiPwdConfigured: boolean;
  senderId: string;
  template: string;
  templateId: string;
  codeVar: AccessYouVar;
  minutesVar: AccessYouOptionalVar;
  testPhone: string;
  unitPrice: number;
  priceCurrency: SmsPriceCurrency;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  lastTestMessage: string | null;
  updatedAt: string;
  updatedBy: string | null;
}
interface Message {
  id: string;
  route: SmsRoute;
  provider: Provider;
  countryCode: string;
  phone: string;
  purpose: string;
  status: string;
  providerCode: string | null;
  providerError: string | null;
  createdAt: string;
}

const ROUTE: Record<SmsRoute, { tab: string; numbers: string }> = {
  DOMESTIC: { tab: '國內簡訊', numbers: '+86 內地號碼' },
  INTERNATIONAL: { tab: '國際簡訊', numbers: '+852 香港、+853 澳門號碼' },
};
const ROUTES: SmsRoute[] = ['DOMESTIC', 'INTERNATIONAL'];
const SENT_STATUS: Record<string, string> = { sent: '已送出', rejected: '被拒絕', failed: '發送失敗' };

const MSG_ROUTE_OPTIONS = [
  { value: '', label: '全部號碼區' },
  { value: 'DOMESTIC', label: '國內（+86）' },
  { value: 'INTERNATIONAL', label: '國際（+852／+853）' },
];
const MSG_PROVIDER_OPTIONS = [
  { value: '', label: '全部供應商' },
  { value: 'SMS253', label: '253 雲通訊' },
  { value: 'SPUG', label: 'Spug 推送助手' },
  { value: 'ACCESSYOU', label: 'AccessYou 易通訊' },
];
const PROVIDER_SHORT: Record<Provider, string> = {
  SMS253: '253',
  SPUG: 'Spug',
  ACCESSYOU: 'AccessYou',
};
const ACCESSYOU_CODE_VAR_OPTIONS = ['a', 'b', 'c', 'd', 'e', 'f'].map((value) => ({ value, label: `變數 ${value}` }));
const ACCESSYOU_MINUTES_VAR_OPTIONS = [{ value: '', label: '不使用' }, ...ACCESSYOU_CODE_VAR_OPTIONS];
const SMS_CURRENCY_OPTIONS: { value: SmsPriceCurrency; label: string }[] = [
  { value: 'HKD', label: 'HKD 港幣' },
  { value: 'CNY', label: 'CNY 人民幣' },
  { value: 'USD', label: 'USD 美元' },
];
const MSG_STATUS_OPTIONS = [
  { value: '', label: '全部狀態' },
  { value: 'sent', label: '已送出' },
  { value: 'error', label: '失敗／拒絕' },
];
const COUNTRY_CODE_OPTIONS = [
  { value: '+86', label: '+86 內地' },
  { value: '+852', label: '+852 香港' },
  { value: '+853', label: '+853 澳門' },
];

const route = useRoute();
const router = useRouter();
const TABS: { key: Tab; label: string }[] = [
  { key: 'history', label: '發送狀態與紀錄' },
  { key: 'channels', label: '通道與路由設定' },
  { key: 'testing', label: '審核與開發測試' },
];
const tab = ref<Tab>(TABS.some((item) => item.key === route.query.tab) ? (route.query.tab as Tab) : 'history');
watch(tab, (value) => void router.replace({ query: { ...route.query, tab: value } }));
watch(
  () => route.query.tab,
  (value) => {
    if (typeof value === 'string' && TABS.some((item) => item.key === value)) tab.value = value as Tab;
  },
);

const pageError = ref('');

// ------------------------------------------------------------ Data
const development = ref<DevelopmentStatus | null>(null);
const appReview = ref<AppReviewStatus | null>(null);
const channels = ref<Channel[]>([]);
const spug = ref<Spug | null>(null);
const accessYou = ref<AccessYou | null>(null);
const messages = ref<Message[]>([]);
const waits = ref<{ days: number; routes: RouteWait[] } | null>(null);
const smsCosts = ref<SmsCostResponse | null>(null);
const smsCostRange = ref<SmsCostRange>('month');
const smsCostLoading = ref(false);
const historyLoading = ref(false);

function normalizeUnitPrice(raw: number | string): { ok: true; value: number } | { ok: false; message: string } {
  if (raw === '' || raw === null || raw === undefined) return { ok: true, value: 0 };
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    return { ok: false, message: '每條單價須為 0 至 100 之間的數字' };
  }
  return { ok: true, value };
}

// ------------------------------------------------------------ Tab 1: 狀態與合併紀錄
const msgFilter = reactive({ q: '', provider: '', route: '', status: '' });
const msgFiltered = computed(() => Boolean(msgFilter.q.trim() || msgFilter.provider || msgFilter.route || msgFilter.status));
function clearMsgFilters() {
  Object.assign(msgFilter, { q: '', provider: '', route: '', status: '' });
}
const filteredMessages = computed(() =>
  messages.value.filter((item) => {
    if (msgFilter.provider && item.provider !== msgFilter.provider) return false;
    if (msgFilter.route && item.route !== msgFilter.route) return false;
    if (msgFilter.status === 'sent' && item.status !== 'sent') return false;
    if (msgFilter.status === 'error' && item.status === 'sent') return false;
    if (msgFilter.q.trim()) {
      const needle = msgFilter.q.trim();
      if (!`${item.countryCode}${item.phone}`.includes(needle) && !item.phone.includes(needle)) return false;
    }
    return true;
  }),
);

function ready253(item: Channel) {
  return Boolean(item.enabled && item.endpoint && item.account && item.passwordConfigured);
}
const spugReady = computed(() => Boolean(spug.value?.enabled && spug.value.endpoint.trim() && spug.value.templateConfigured));
const accessYouReady = computed(() => {
  const row = accessYou.value;
  if (!row || !row.enabled || !row.endpoint.trim() || !row.accountNo.trim() || !row.apiUser.trim() || !row.apiPwdConfigured) return false;
  return row.mode !== 'OTP_TEMPLATE' || Boolean(row.templateId.trim());
});

function routeHealth(key: SmsRoute) {
  const item = channels.value.find((c) => c.route === key);
  if (!item) return { providerLabel: '—', ok: false, label: '載入中', detail: '' };
  if (item.provider === 'SPUG') {
    return {
      providerLabel: 'Spug 推送助手',
      ok: spugReady.value,
      label: spugReady.value ? '已啟用' : '未就緒',
      detail: spug.value?.lastTestMessage ? `最近檢查：${spug.value.lastTestMessage}` : '由 Spug 代發',
    };
  }
  if (item.provider === 'ACCESSYOU') {
    const modeLabel = accessYou.value?.mode === 'OTP_TEMPLATE' ? 'Part D 模板' : 'Part E 驗證碼';
    return {
      providerLabel: 'AccessYou 易通訊',
      ok: accessYouReady.value,
      label: accessYouReady.value ? '已啟用' : '未就緒',
      detail: accessYou.value?.lastTestMessage ? `最近檢查：${accessYou.value.lastTestMessage}` : `模式：${modeLabel}`,
    };
  }
  const ok = ready253(item);
  return {
    providerLabel: '253 雲通訊',
    ok,
    label: ok ? '已啟用' : '未就緒',
    detail: item.lastTestMessage ? `最近檢查：${item.lastTestMessage}` : item.account ? `帳號：${item.account}` : '尚未設定帳號',
  };
}

async function loadCosts(range = smsCostRange.value) {
  smsCostLoading.value = true;
  try {
    smsCosts.value = await api<SmsCostResponse>('GET', `/sms-costs?range=${range}`);
    smsCostRange.value = range;
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    smsCostLoading.value = false;
  }
}

async function loadHistory() {
  historyLoading.value = true;
  try {
    [messages.value, waits.value, smsCosts.value] = await Promise.all([
      api<Message[]>('GET', '/sms-messages'),
      api<{ days: number; routes: RouteWait[] }>('GET', '/sms-waits').catch(() => waits.value),
      api<SmsCostResponse>('GET', `/sms-costs?range=${smsCostRange.value}`).catch(() => smsCosts.value),
    ]);
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    historyLoading.value = false;
  }
}

// ------------------------------------------------------------ Tab 2: 通道與路由
const routeChoice = reactive<Record<SmsRoute, Provider>>({ DOMESTIC: 'SMS253', INTERNATIONAL: 'SMS253' });
const routingSaving = ref(false);
const routingDirty = computed(() =>
  ROUTES.some((key) => {
    const saved = channels.value.find((c) => c.route === key)?.provider;
    return saved && routeChoice[key] !== saved;
  }),
);
const routingWarnings = computed(() => {
  const list: string[] = [];
  for (const key of ROUTES) {
    const ch = channels.value.find((c) => c.route === key);
    if (!ch) continue;
    if (routeChoice[key] === 'SPUG' && !spugReady.value) list.push(`${ROUTE[key].tab}選擇了 Spug，但 Spug 尚未啟用或未填好設定。`);
    if (routeChoice[key] === 'ACCESSYOU' && !accessYouReady.value) list.push(`${ROUTE[key].tab}選擇了 AccessYou，但 AccessYou 尚未啟用或未填好設定。`);
    if (routeChoice[key] === 'SMS253' && !ready253(ch)) list.push(`${ROUTE[key].tab}選擇了 253，但該帳號尚未啟用或未填好設定。`);
  }
  return list;
});

function fillRouteChoice() {
  for (const key of ROUTES) {
    const ch = channels.value.find((c) => c.route === key);
    if (ch) routeChoice[key] = ch.provider;
  }
}

async function saveRouting() {
  routingSaving.value = true;
  try {
    for (const key of ROUTES) {
      const ch = channels.value.find((c) => c.route === key);
      if (ch && routeChoice[key] !== ch.provider) {
        channels.value = await api<Channel[]>('PUT', `/sms-channels/${key}`, { provider: routeChoice[key] });
      }
    }
    fillRouteChoice();
    notify('號碼區發送路由已更新');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    routingSaving.value = false;
  }
}

const configTarget = ref<'DOMESTIC' | 'INTERNATIONAL' | 'SPUG' | 'ACCESSYOU'>('DOMESTIC');
type ChannelForm = {
  enabled: boolean;
  endpoint: string;
  account: string;
  password: string;
  template: string;
  testPhone: string;
  unitPrice: number | string;
  priceCurrency: SmsPriceCurrency;
};
const smsForms = reactive<Record<SmsRoute, ChannelForm>>({
  DOMESTIC: { enabled: false, endpoint: '', account: '', password: '', template: '', testPhone: '', unitPrice: 0, priceCurrency: 'CNY' },
  INTERNATIONAL: { enabled: false, endpoint: '', account: '', password: '', template: '', testPhone: '', unitPrice: 0, priceCurrency: 'CNY' },
});
const smsDirty = reactive<Record<SmsRoute, boolean>>({ DOMESTIC: false, INTERNATIONAL: false });
const smsSaving = ref(false);
const smsTesting = ref(false);

function fillChannels(list: Channel[], only?: SmsRoute) {
  channels.value = list;
  for (const item of list) {
    if (only && item.route !== only) continue;
    Object.assign(smsForms[item.route], {
      enabled: item.enabled,
      endpoint: item.endpoint,
      account: item.account,
      password: '',
      template: item.template,
      testPhone: item.testPhone,
      unitPrice: item.unitPrice,
      priceCurrency: item.priceCurrency,
    });
    smsDirty[item.route] = false;
  }
  fillRouteChoice();
}

const currentSmsChannel = computed(() =>
  configTarget.value === 'SPUG' || configTarget.value === 'ACCESSYOU'
    ? null
    : (channels.value.find((item) => item.route === configTarget.value) ?? null),
);

async function saveSmsRoute(key: SmsRoute) {
  const price = normalizeUnitPrice(smsForms[key].unitPrice);
  if (!price.ok) {
    notify(price.message, true);
    return;
  }
  smsSaving.value = true;
  try {
    fillChannels(await api<Channel[]>('PUT', `/sms-channels/${key}`, { ...smsForms[key], unitPrice: price.value }), key);
    await loadCosts();
    notify(`${ROUTE[key].tab}（253）設定已儲存`);
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    smsSaving.value = false;
  }
}

async function check253(key: SmsRoute) {
  smsTesting.value = true;
  try {
    const res = await api<{ message: string; channels: Channel[] }>('POST', `/sms-channels/${key}/test-connection`);
    channels.value = res.channels;
    notify(res.message);
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    smsTesting.value = false;
  }
}

async function sendTest253(key: SmsRoute) {
  if (smsDirty[key]) {
    notify('請先儲存設定，再發送測試簡訊', true);
    return;
  }
  const ok = await ask({
    title: '發送測試簡訊',
    text: `會真的經 253 發出一則簡訊到 ${smsForms[key].testPhone || '測試號碼'}（會產生費用）。`,
    confirm: '發送測試',
  });
  if (ok === null) return;
  smsTesting.value = true;
  try {
    const res = await api<{ status: string; providerError: string | null }>('POST', `/sms-channels/${key}/test-send`, {});
    await loadHistory();
    if (res.status === 'sent') notify('測試簡訊已送出，請檢查手機');
    else notify(`發送失敗：${res.providerError ?? res.status}`, true);
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    smsTesting.value = false;
  }
}

const spugForm = reactive({
  enabled: false,
  endpoint: '',
  templateCode: '',
  testPhone: '',
  unitPrice: 0 as number | string,
  priceCurrency: 'CNY' as SmsPriceCurrency,
});
const spugDirty = ref(false);
const spugSaving = ref(false);
const spugTesting = ref(false);

function fillSpug(value: Spug) {
  spug.value = value;
  Object.assign(spugForm, {
    enabled: value.enabled,
    endpoint: value.endpoint,
    templateCode: '',
    testPhone: value.testPhone,
    unitPrice: value.unitPrice,
    priceCurrency: value.priceCurrency,
  });
  spugDirty.value = false;
}

async function saveSpug() {
  const price = normalizeUnitPrice(spugForm.unitPrice);
  if (!price.ok) {
    notify(price.message, true);
    return;
  }
  spugSaving.value = true;
  try {
    fillSpug(await api<Spug>('PUT', '/sms-spug', { ...spugForm, unitPrice: price.value }));
    await loadCosts();
    notify('Spug 推送助手設定已儲存');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    spugSaving.value = false;
  }
}

async function sendTestSpug() {
  if (spugDirty.value) {
    notify('請先儲存 Spug 設定，再發送測試簡訊', true);
    return;
  }
  const ok = await ask({
    title: '經 Spug 發送測試簡訊',
    text: `會真的經 Spug 發出一則簡訊到 ${spugForm.testPhone || '測試號碼'}（會產生費用）。`,
    confirm: '發送測試',
  });
  if (ok === null) return;
  spugTesting.value = true;
  try {
    const res = await api<{ status: string; providerError: string | null; providerCode: string | null; spug: Spug }>('POST', '/sms-spug/test-send', {});
    fillSpug(res.spug);
    await loadHistory();
    if (res.status === 'sent') notify('測試簡訊已送出，請檢查手機');
    else notify(`發送失敗：${res.providerError ?? res.providerCode ?? res.status}`, true);
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    spugTesting.value = false;
  }
}

const accessYouForm = reactive({
  enabled: false,
  mode: 'VERCODE' as AccessYouMode,
  endpoint: '',
  accountNo: '',
  apiUser: '',
  apiPwd: '',
  senderId: '',
  template: '',
  templateId: '',
  codeVar: 'a' as AccessYouVar,
  minutesVar: '' as AccessYouOptionalVar,
  testPhone: '',
  unitPrice: 0.3 as number | string,
  priceCurrency: 'HKD' as SmsPriceCurrency,
});
const accessYouDirty = ref(false);
const accessYouSaving = ref(false);
const accessYouTesting = ref(false);

const accessYouTemplateChars = computed(() => accessYouForm.template.trim().replace('{code}', '000000').length);
const accessYouValidationError = computed(() => {
  const endpoint = accessYouForm.endpoint.trim();
  if (endpoint.includes('*')) return '接口網址不能包含星號（****），請填入 AccessYou 開戶後提供的完整網址';
  if (/\?.+/.test(endpoint)) return '接口網址不要包含 ? 查詢參數，只填到 .php 或網域即可';
  if (
    (accessYouForm.mode === 'OTP_TEMPLATE' && /\/sendsms-vercode\.php(?:[/?]|$)/i.test(endpoint)) ||
    (accessYouForm.mode === 'VERCODE' && /\/sendsms-otp\.php(?:[/?]|$)/i.test(endpoint))
  ) {
    return '接口網址路徑與所選模式不符（Part E 為 sendsms-vercode.php，Part D 為 sendsms-otp.php）';
  }
  if (accessYouForm.mode === 'OTP_TEMPLATE' && accessYouForm.minutesVar && accessYouForm.minutesVar === accessYouForm.codeVar) {
    return '驗證碼變數與有效分鐘數變數不能使用同一個欄位';
  }
  if (accessYouForm.mode === 'VERCODE' && accessYouForm.template.trim() !== '' && !accessYouForm.template.includes('{code}')) {
    return '簡訊範本必須包含 {code}';
  }
  const price = normalizeUnitPrice(accessYouForm.unitPrice);
  if (!price.ok) return price.message;
  return '';
});

function fillAccessYou(value: AccessYou) {
  accessYou.value = value;
  Object.assign(accessYouForm, {
    enabled: value.enabled,
    mode: value.mode,
    endpoint: value.endpoint,
    accountNo: value.accountNo,
    apiUser: value.apiUser,
    apiPwd: '',
    senderId: value.senderId,
    template: value.template,
    templateId: value.templateId,
    codeVar: value.codeVar,
    minutesVar: value.minutesVar,
    testPhone: value.testPhone,
    unitPrice: value.unitPrice,
    priceCurrency: value.priceCurrency,
  });
  accessYouDirty.value = false;
}

async function saveAccessYou() {
  const price = normalizeUnitPrice(accessYouForm.unitPrice);
  if (!price.ok) {
    notify(price.message, true);
    return;
  }
  accessYouSaving.value = true;
  try {
    fillAccessYou(await api<AccessYou>('PUT', '/sms-accessyou', { ...accessYouForm, unitPrice: price.value }));
    await loadCosts();
    notify('AccessYou 易通訊設定已儲存');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    accessYouSaving.value = false;
  }
}

async function sendTestAccessYou() {
  if (accessYouDirty.value) {
    notify('請先儲存 AccessYou 設定，再發送測試簡訊', true);
    return;
  }
  const ok = await ask({
    title: '經 AccessYou 發送測試簡訊',
    text: `會真的經 AccessYou（${accessYouForm.mode === 'OTP_TEMPLATE' ? 'Part D 模板' : 'Part E 驗證碼'}）發出一則簡訊到 ${accessYouForm.testPhone || '測試號碼'}（會產生費用）。`,
    confirm: '發送測試',
  });
  if (ok === null) return;
  accessYouTesting.value = true;
  try {
    const res = await api<{ status: string; providerError: string | null; providerCode: string | null; accessYou: AccessYou }>(
      'POST',
      '/sms-accessyou/test-send',
      {},
    );
    fillAccessYou(res.accessYou);
    await loadHistory();
    if (res.status === 'sent') notify('測試簡訊已送出，請檢查手機');
    else notify(`發送失敗：${res.providerError ?? res.providerCode ?? res.status}`, true);
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    accessYouTesting.value = false;
  }
}

// ------------------------------------------------------------ Tab 3: 審核與開發測試
const reviewForm = reactive({ enabled: false, countryCode: '+86' as CountryCode, phone: '', code: '' });
const reviewDirty = ref(false);
const reviewSaving = ref(false);
const reviewCodeValid = computed(() => reviewForm.code === '' || /^\d{6}$/.test(reviewForm.code));

function fillAppReview(status: AppReviewStatus) {
  appReview.value = status;
  Object.assign(reviewForm, { enabled: status.enabled, countryCode: status.countryCode || '+86', phone: status.phone, code: '' });
  reviewDirty.value = false;
}

async function saveAppReview() {
  if (!appReview.value || !reviewDirty.value || !reviewCodeValid.value) return;
  reviewSaving.value = true;
  try {
    const body: { enabled?: boolean; countryCode?: CountryCode; phone?: string; code?: string } = {
      countryCode: reviewForm.countryCode,
      phone: reviewForm.phone.trim(),
      enabled: reviewForm.enabled,
    };
    if (reviewForm.code) body.code = reviewForm.code;
    fillAppReview(await api<AppReviewStatus>('POST', '/settings/app-review-login', body));
    notify('商店審核測試號碼已儲存');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    reviewSaving.value = false;
  }
}

const devForm = reactive({ enabled: false, code: '' });
const devDirty = ref(false);
const devSaving = ref(false);
const devCodeValid = computed(() => devForm.code === '' || /^\d{6}$/.test(devForm.code));

function fillDevelopment(status: DevelopmentStatus) {
  development.value = status;
  devForm.enabled = status.enabled;
  devForm.code = '';
  devDirty.value = false;
}

async function saveDevelopment() {
  if (!development.value || !devDirty.value || !devCodeValid.value) return;
  const turningOn = devForm.enabled && !development.value.enabled;
  if (turningOn) {
    const ok = await ask({
      title: '開啟開發模式登入',
      text: '開啟後，所有號碼的新登入申請都不發簡訊，並可用指定碼登入。只應在開發或內部測試期間開啟，正式上線前必須關閉。',
      confirm: '確定開啟',
      danger: true,
    });
    if (ok === null) return;
  }
  devSaving.value = true;
  try {
    const body: { enabled?: boolean; code?: string } = {};
    if (devForm.enabled !== development.value.enabled) body.enabled = devForm.enabled;
    if (devForm.code) body.code = devForm.code;
    fillDevelopment(await api<DevelopmentStatus>('POST', '/settings/phone-login-development', body));
    notify('開發模式登入設定已儲存');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    devSaving.value = false;
  }
}

async function loadAll() {
  pageError.value = '';
  try {
    const [devRes, reviewRes, chanRes, spugRes, accessYouRes] = await Promise.all([
      api<DevelopmentStatus>('GET', '/settings/phone-login-development'),
      api<AppReviewStatus>('GET', '/settings/app-review-login'),
      api<Channel[]>('GET', '/sms-channels'),
      api<Spug>('GET', '/sms-spug'),
      api<AccessYou>('GET', '/sms-accessyou'),
    ]);
    fillDevelopment(devRes);
    fillAppReview(reviewRes);
    fillChannels(chanRes);
    fillSpug(spugRes);
    fillAccessYou(accessYouRes);
    await loadHistory();
  } catch (e) {
    pageError.value = (e as Error).message;
  }
}

onMounted(loadAll);
</script>

<template>
  <section class="mt-page">
    <div class="page-head">
      <div>
        <h1>簡訊與登入</h1>
        <p class="page-head__desc">排查司機收不到驗證碼的問題、設定國內／國際簡訊路由與供應商，以及管理審核與開發測試登入。</p>
      </div>
    </div>

    <div v-if="!can.superAdmin()" class="mt-banner is-warning">
      <span>你目前為營運角色：可查看發送狀態、紀錄與目前設定，但修改通道金鑰與測試登入限<strong>超級管理員</strong>。</span>
    </div>

    <div v-if="pageError" class="mt-banner is-danger">
      <span>{{ pageError }}</span>
      <button type="button" class="mt-action" @click="loadAll">重試</button>
    </div>

    <div class="mt-tabs" role="tablist" aria-label="簡訊與登入分類">
      <button
        v-for="item in TABS"
        :key="item.key"
        type="button"
        role="tab"
        class="mt-tab"
        :class="{ 'is-active': tab === item.key }"
        :aria-selected="tab === item.key"
        @click="tab = item.key"
      >
        {{ item.label }}
        <span v-if="item.key === 'testing' && (development?.enabled || appReview?.enabled)" class="mt-tab-badge">!</span>
      </button>
    </div>

    <!-- Tab 1: 發送狀態與合併紀錄（預設頁） -->
    <template v-if="tab === 'history'">
      <div class="login-health-grid">
        <article v-for="key in ROUTES" :key="key" class="mt-card">
          <div class="mt-card-head">
            <div>
              <h3>{{ ROUTE[key].tab }}（{{ ROUTE[key].numbers }}）</h3>
              <p>目前通道：<strong>{{ routeHealth(key).providerLabel }}</strong></p>
            </div>
            <span class="mt-status" :class="routeHealth(key).ok ? 'completed' : 'danger'">{{ routeHealth(key).label }}</span>
          </div>
          <small class="mt-muted">{{ routeHealth(key).detail }}</small>
        </article>
        <article class="mt-card">
          <div class="mt-card-head">
            <div>
              <h3>特殊登入模式</h3>
              <p>
                開發模式：<strong>{{ development?.enabled ? '開啟中' : '關閉' }}</strong><br />
                審核測試號：<strong>{{ appReview?.enabled ? `開啟（${appReview.countryCode} ${appReview.phone}）` : '關閉' }}</strong>
              </p>
            </div>
            <button type="button" class="mt-action" @click="tab = 'testing'">查看</button>
          </div>
          <RouterLink to="/settings/security?tab=limits" class="hint">調整驗證碼頻率上限 →</RouterLink>
        </article>
      </div>

      <div v-if="smsCosts" class="mt-card">
        <SmsCostCard
          :data="smsCosts"
          :loading="smsCostLoading"
          @change-range="loadCosts"
          @configure-pricing="tab = 'channels'"
        />
      </div>

      <div v-if="waits" class="mt-card">
        <OtpWaitTable :days="waits.days" :routes="waits.routes" />
      </div>

      <div class="mt-panel">
        <div class="mt-toolbar">
          <div class="mt-filters" style="width: 100%">
            <label class="mt-search">
              <span aria-hidden="true">⌕</span>
              <input v-model="msgFilter.q" type="search" placeholder="搜尋手機號碼" aria-label="搜尋手機號碼" />
            </label>
            <AdminSelect v-model="msgFilter.route" :options="MSG_ROUTE_OPTIONS" aria-label="篩選號碼區" />
            <AdminSelect v-model="msgFilter.provider" :options="MSG_PROVIDER_OPTIONS" aria-label="篩選供應商" />
            <AdminSelect v-model="msgFilter.status" :options="MSG_STATUS_OPTIONS" aria-label="篩選狀態" />
            <button v-if="msgFiltered" type="button" class="mt-clear" @click="clearMsgFilters">清除篩選</button>
            <button type="button" class="button secondary" :disabled="historyLoading" @click="loadHistory">
              {{ historyLoading ? '載入中…' : '重新整理' }}
            </button>
          </div>
          <span v-if="messages.length" class="mt-muted mt-nowrap">
            {{ msgFiltered ? `符合 ${filteredMessages.length} / ` : '' }}共 {{ messages.length }} 筆
          </span>
        </div>
        <div class="mt-table-wrap">
          <table class="mt-table">
            <thead>
              <tr>
                <th>時間</th>
                <th>手機號</th>
                <th>號碼區</th>
                <th>供應商</th>
                <th>用途</th>
                <th>狀態</th>
                <th>服務商訊息</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in filteredMessages" :key="item.id">
                <td class="mt-nowrap">{{ dateTime(item.createdAt) }}</td>
                <td class="mt-nowrap">{{ item.countryCode }} {{ item.phone }}</td>
                <td class="mt-nowrap">{{ ROUTE[item.route].tab }}</td>
                <td class="mt-nowrap">{{ PROVIDER_SHORT[item.provider] ?? item.provider }}</td>
                <td class="mt-nowrap">{{ item.purpose === 'OTP' ? '登入驗證碼' : '測試' }}</td>
                <td>
                  <span class="mt-status" :class="item.status === 'sent' ? 'completed' : 'danger'">
                    {{ SENT_STATUS[item.status] ?? item.status }}
                  </span>
                </td>
                <td>{{ [item.providerCode, item.providerError].filter(Boolean).join(' ') || '—' }}</td>
              </tr>
              <tr v-if="!filteredMessages.length">
                <td colspan="7" class="mt-empty"><strong>沒有符合的發送紀錄</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- Tab 2: 通道與路由設定 -->
    <template v-else-if="tab === 'channels'">
      <section class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>號碼區發送路由</h2>
            <p>統一決定國內與國際號碼各自使用哪個簡訊服務商。</p>
          </div>
        </div>
        <div class="mt-grid-2">
          <div v-for="key in ROUTES" :key="key" class="login-route-box">
            <strong>{{ ROUTE[key].tab }}（{{ ROUTE[key].numbers }}）</strong>
            <div class="mt-route-options">
              <label class="mt-route-option" :class="{ 'is-active': routeChoice[key] === 'SMS253' }">
                <input v-model="routeChoice[key]" type="radio" :name="`sms-route-${key}`" :value="'SMS253'" :disabled="!can.superAdmin()" />
                <span>253 雲通訊</span>
              </label>
              <label class="mt-route-option" :class="{ 'is-active': routeChoice[key] === 'SPUG' }">
                <input v-model="routeChoice[key]" type="radio" :name="`sms-route-${key}`" :value="'SPUG'" :disabled="!can.superAdmin()" />
                <span>Spug 推送助手</span>
              </label>
              <label class="mt-route-option" :class="{ 'is-active': routeChoice[key] === 'ACCESSYOU' }">
                <input v-model="routeChoice[key]" type="radio" :name="`sms-route-${key}`" :value="'ACCESSYOU'" :disabled="!can.superAdmin()" />
                <span>AccessYou 易通訊</span>
              </label>
            </div>
          </div>
        </div>
        <div v-for="warning in routingWarnings" :key="warning" class="mt-banner is-warning">{{ warning }}</div>
        <div v-if="can.superAdmin()" class="mt-save-bar">
          <span v-if="routingDirty" class="mt-save-bar__dirty">路由有未儲存的修改</span>
          <span v-else class="mt-save-bar__meta">切換服務商不會清空任何帳號設定</span>
          <div class="mt-save-bar__actions">
            <button type="button" class="button" :disabled="routingSaving || !routingDirty" @click="saveRouting">
              {{ routingSaving ? '儲存中…' : '儲存路由' }}
            </button>
          </div>
        </div>
      </section>

      <section class="mt-card">
        <div class="mt-card-head">
          <h2>供應商帳號設定</h2>
          <div class="mt-chips">
            <button type="button" class="mt-chip" :class="{ 'is-active': configTarget === 'DOMESTIC' }" @click="configTarget = 'DOMESTIC'">253 國內</button>
            <button type="button" class="mt-chip" :class="{ 'is-active': configTarget === 'INTERNATIONAL' }" @click="configTarget = 'INTERNATIONAL'">253 國際</button>
            <button type="button" class="mt-chip" :class="{ 'is-active': configTarget === 'SPUG' }" @click="configTarget = 'SPUG'">Spug 推送助手</button>
            <button type="button" class="mt-chip" :class="{ 'is-active': configTarget === 'ACCESSYOU' }" @click="configTarget = 'ACCESSYOU'">AccessYou 易通訊</button>
          </div>
        </div>

        <template v-if="configTarget !== 'SPUG' && configTarget !== 'ACCESSYOU' && currentSmsChannel">
          <fieldset :disabled="!can.superAdmin() || smsSaving" class="login-fieldset">
            <label class="row">
              <input v-model="smsForms[configTarget].enabled" type="checkbox" @change="smsDirty[configTarget] = true" />
              <span>啟用 {{ ROUTE[configTarget].tab }} 的 253 帳號</span>
            </label>
            <label class="field">
              API Host（接口網址）
              <input v-model="smsForms[configTarget].endpoint" class="input" placeholder="https://" @input="smsDirty[configTarget] = true" />
            </label>
            <div class="mt-grid-2">
              <label class="field">
                API Account（帳號）
                <input v-model="smsForms[configTarget].account" class="input" autocomplete="off" @input="smsDirty[configTarget] = true" />
              </label>
              <label class="field">
                API Password（密碼）
                <input
                  v-model="smsForms[configTarget].password"
                  class="input"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="currentSmsChannel.passwordConfigured ? '已加密儲存；留空不變' : '必填'"
                  @input="smsDirty[configTarget] = true"
                />
              </label>
            </div>
            <label class="field">
              簡訊範本（必須包含 {code}）
              <textarea v-model="smsForms[configTarget].template" class="input" rows="3" maxlength="300" @input="smsDirty[configTarget] = true" />
            </label>
            <label class="field">
              測試手機號碼（含國碼，純數字）
              <input v-model="smsForms[configTarget].testPhone" class="input" inputmode="numeric" placeholder="例如 8613800138000" @input="smsDirty[configTarget] = true" />
            </label>
            <div class="mt-grid-2">
              <label class="field">
                每條單價（用於費用統計，0 表示未設定）
                <input
                  v-model="smsForms[configTarget].unitPrice"
                  class="input"
                  type="number"
                  min="0"
                  max="100"
                  step="0.0001"
                  inputmode="decimal"
                  @input="smsDirty[configTarget] = true"
                />
              </label>
              <label class="field">
                計費幣別
                <AdminSelect
                  v-model="smsForms[configTarget].priceCurrency"
                  :options="SMS_CURRENCY_OPTIONS"
                  aria-label="253 計費幣別"
                  block
                  :disabled="!can.superAdmin() || smsSaving"
                  @change="smsDirty[configTarget] = true"
                />
              </label>
            </div>
          </fieldset>
          <div class="mt-save-bar">
            <span v-if="smsDirty[configTarget]" class="mt-save-bar__dirty">有未儲存的修改</span>
            <span v-else class="mt-save-bar__meta">
              最後修改：{{ dateTime(currentSmsChannel.updatedAt) }} {{ currentSmsChannel.updatedBy ?? '' }}
              · 最後檢查：{{ currentSmsChannel.lastTestMessage ?? '尚未檢查' }}
            </span>
            <div v-if="can.superAdmin()" class="mt-save-bar__actions">
              <button type="button" class="button secondary" :disabled="smsTesting" @click="check253(configTarget)">檢查連線</button>
              <button type="button" class="button secondary" :disabled="smsTesting" @click="sendTest253(configTarget)">發送測試簡訊</button>
              <button type="button" class="button" :disabled="smsSaving || !smsDirty[configTarget]" @click="saveSmsRoute(configTarget)">
                {{ smsSaving ? '儲存中…' : '儲存設定' }}
              </button>
            </div>
          </div>
        </template>

        <template v-else-if="configTarget === 'SPUG' && spug">
          <fieldset :disabled="!can.superAdmin() || spugSaving" class="login-fieldset">
            <label class="row">
              <input v-model="spugForm.enabled" type="checkbox" @change="spugDirty = true" />
              <span>啟用 Spug 推送助手</span>
            </label>
            <label class="field">
              接口網址
              <input v-model="spugForm.endpoint" class="input" placeholder="https://push.spug.cc" @input="spugDirty = true" />
            </label>
            <div class="mt-grid-2">
              <label class="field">
                範本網址或編碼
                <input
                  v-model="spugForm.templateCode"
                  class="input"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="spug.templateConfigured ? '已加密儲存；留空不變' : '貼上 /sms/… 調用網址'"
                  @input="spugDirty = true"
                />
              </label>
              <label class="field">
                測試手機號碼（含國碼，純數字）
                <input v-model="spugForm.testPhone" class="input" inputmode="numeric" placeholder="例如 8613800138000" @input="spugDirty = true" />
              </label>
            </div>
            <div class="mt-grid-2">
              <label class="field">
                每條單價（用於費用統計，0 表示未設定）
                <input
                  v-model="spugForm.unitPrice"
                  class="input"
                  type="number"
                  min="0"
                  max="100"
                  step="0.0001"
                  inputmode="decimal"
                  @input="spugDirty = true"
                />
              </label>
              <label class="field">
                計費幣別
                <AdminSelect
                  v-model="spugForm.priceCurrency"
                  :options="SMS_CURRENCY_OPTIONS"
                  aria-label="Spug 計費幣別"
                  block
                  :disabled="!can.superAdmin() || spugSaving"
                  @change="spugDirty = true"
                />
              </label>
            </div>
          </fieldset>
          <div class="mt-save-bar">
            <span v-if="spugDirty" class="mt-save-bar__dirty">有未儲存的修改</span>
            <span v-else class="mt-save-bar__meta">
              最後修改：{{ dateTime(spug.updatedAt) }} {{ spug.updatedBy ?? '' }}
              · 最後測試：{{ spug.lastTestMessage ?? '尚未測試' }}
            </span>
            <div v-if="can.superAdmin()" class="mt-save-bar__actions">
              <button type="button" class="button secondary" :disabled="spugTesting" @click="sendTestSpug">發送測試簡訊</button>
              <button type="button" class="button" :disabled="spugSaving || !spugDirty" @click="saveSpug">
                {{ spugSaving ? '儲存中…' : '儲存 Spug 設定' }}
              </button>
            </div>
          </div>
        </template>

        <template v-else-if="configTarget === 'ACCESSYOU' && accessYou">
          <fieldset :disabled="!can.superAdmin() || accessYouSaving" class="login-fieldset">
            <label class="row">
              <input v-model="accessYouForm.enabled" type="checkbox" @change="accessYouDirty = true" />
              <span>啟用 AccessYou 易通訊</span>
            </label>
            <div class="field">
              <span>接口模式（AccessYou OTP API）</span>
              <div class="mt-route-options login-mode-options" role="radiogroup" aria-label="AccessYou 接口模式">
                <label class="mt-route-option login-mode-option" :class="{ 'is-active': accessYouForm.mode === 'VERCODE' }">
                  <input v-model="accessYouForm.mode" type="radio" name="accessyou-mode" value="VERCODE" @change="accessYouDirty = true" />
                  <span class="login-mode-text">
                    <strong>Part E：驗證碼接口</strong>
                    <small>sendsms-vercode.php，直接傳內容</small>
                  </span>
                </label>
                <label class="mt-route-option login-mode-option" :class="{ 'is-active': accessYouForm.mode === 'OTP_TEMPLATE' }">
                  <input v-model="accessYouForm.mode" type="radio" name="accessyou-mode" value="OTP_TEMPLATE" @change="accessYouDirty = true" />
                  <span class="login-mode-text">
                    <strong>Part D：模板驗證碼接口</strong>
                    <small>sendsms-otp.php，傳 tid 模板 ID</small>
                  </span>
                </label>
              </div>
            </div>
            <label class="field">
              接口網址（請填入 AccessYou 開戶後提供的完整 HTTPS 網址，不可含 ****）
              <input
                v-model="accessYouForm.endpoint"
                class="input"
                :placeholder="
                  accessYouForm.mode === 'OTP_TEMPLATE'
                    ? 'https://otp.實際域名/sms/sendsms-otp.php'
                    : 'https://vercode.實際域名/sms/sendsms-vercode.php'
                "
                @input="accessYouDirty = true"
              />
            </label>
            <div class="mt-grid-2">
              <label class="field">
                帳號編號（accountno）
                <input v-model="accessYouForm.accountNo" class="input" autocomplete="off" @input="accessYouDirty = true" />
              </label>
              <label class="field">
                API 用戶名（user，非網頁登入帳號）
                <input v-model="accessYouForm.apiUser" class="input" autocomplete="off" @input="accessYouDirty = true" />
              </label>
            </div>
            <div class="mt-grid-2">
              <label class="field">
                API 密碼（pwd，非網頁登入密碼）
                <input
                  v-model="accessYouForm.apiPwd"
                  class="input"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="accessYou.apiPwdConfigured ? '已加密儲存；留空不變' : '必填'"
                  @input="accessYouDirty = true"
                />
              </label>
              <label class="field">
                Sender ID（from，選填，須先向 AccessYou 登記）
                <input v-model="accessYouForm.senderId" class="input" autocomplete="off" maxlength="20" placeholder="留空使用預設" @input="accessYouDirty = true" />
              </label>
            </div>
            <template v-if="accessYouForm.mode === 'VERCODE'">
              <label class="field">
                簡訊範本（必須包含 {code}；需先經 AccessYou 審核內容）
                <textarea v-model="accessYouForm.template" class="input" rows="3" maxlength="300" @input="accessYouDirty = true" />
                <small class="hint" :class="{ 'is-over': accessYouTemplateChars > 70 }">
                  代入 6 位驗證碼後約 {{ accessYouTemplateChars }} / 70 字{{
                    accessYouTemplateChars > 70 ? '（超過單條 70 字，AccessYou 預設只限單條，須另向客服開通長短信）' : '（AccessYou 預設限單條 70 字內）'
                  }}
                </small>
              </label>
            </template>
            <template v-else>
              <label class="field">
                模板 ID（tid）
                <input v-model="accessYouForm.templateId" class="input" autocomplete="off" placeholder="AccessYou 核發的 tid" @input="accessYouDirty = true" />
              </label>
              <div class="mt-grid-2">
                <label class="field">
                  驗證碼變數（預設 a）
                  <AdminSelect
                    v-model="accessYouForm.codeVar"
                    :options="ACCESSYOU_CODE_VAR_OPTIONS"
                    aria-label="驗證碼變數"
                    block
                    :disabled="!can.superAdmin() || accessYouSaving"
                    @change="accessYouDirty = true"
                  />
                </label>
                <label class="field">
                  有效分鐘數變數（選填，帶入 10）
                  <AdminSelect
                    v-model="accessYouForm.minutesVar"
                    :options="ACCESSYOU_MINUTES_VAR_OPTIONS"
                    aria-label="有效分鐘數變數"
                    block
                    :disabled="!can.superAdmin() || accessYouSaving"
                    @change="accessYouDirty = true"
                  />
                </label>
              </div>
            </template>
            <label class="field">
              測試手機號碼（含區碼純數字，例如 85291234567 或 85361234567）
              <input v-model="accessYouForm.testPhone" class="input" inputmode="numeric" placeholder="例如 85291234567" @input="accessYouDirty = true" />
            </label>
            <div class="mt-grid-2">
              <label class="field">
                每條單價（用於費用統計，0 表示未設定）
                <input
                  v-model="accessYouForm.unitPrice"
                  class="input"
                  type="number"
                  min="0"
                  max="100"
                  step="0.0001"
                  inputmode="decimal"
                  @input="accessYouDirty = true"
                />
              </label>
              <label class="field">
                計費幣別
                <AdminSelect
                  v-model="accessYouForm.priceCurrency"
                  :options="SMS_CURRENCY_OPTIONS"
                  aria-label="AccessYou 計費幣別"
                  block
                  :disabled="!can.superAdmin() || accessYouSaving"
                  @change="accessYouDirty = true"
                />
              </label>
            </div>
          </fieldset>
          <div class="mt-save-bar">
            <span v-if="accessYouValidationError" class="mt-save-bar__dirty">{{ accessYouValidationError }}</span>
            <span v-else-if="accessYouDirty" class="mt-save-bar__dirty">有未儲存的修改</span>
            <span v-else class="mt-save-bar__meta">
              最後修改：{{ dateTime(accessYou.updatedAt) }} {{ accessYou.updatedBy ?? '' }}
              · 最後測試：{{ accessYou.lastTestMessage ?? '尚未測試' }}
            </span>
            <div v-if="can.superAdmin()" class="mt-save-bar__actions">
              <button type="button" class="button secondary" :disabled="accessYouTesting" @click="sendTestAccessYou">發送測試簡訊</button>
              <button
                type="button"
                class="button"
                :disabled="accessYouSaving || !accessYouDirty || Boolean(accessYouValidationError)"
                @click="saveAccessYou"
              >
                {{ accessYouSaving ? '儲存中…' : '儲存 AccessYou 設定' }}
              </button>
            </div>
          </div>
        </template>
      </section>
    </template>

    <!-- Tab 3: 審核與開發測試（高危隔離） -->
    <template v-else-if="tab === 'testing'">
      <section v-if="appReview" class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>商店審核測試號碼</h2>
            <p>專供 Apple App Store 與 Google Play 提審員登入。開啟時<strong>只有這 1 個號碼</strong>不發簡訊，其他真實司機不受影響。</p>
          </div>
          <span class="mt-status" :class="appReview.enabled ? 'warning' : ''">{{ appReview.enabled ? '開啟中' : '已關閉' }}</span>
        </div>
        <fieldset :disabled="!can.superAdmin() || reviewSaving" class="login-fieldset">
          <label class="row">
            <input v-model="reviewForm.enabled" type="checkbox" @change="reviewDirty = true" />
            <span>啟用審核測試號碼</span>
          </label>
          <div class="mt-grid-2">
            <label class="field">
              審核測試手機號碼
              <div class="row" style="flex-wrap: nowrap; gap: 8px">
                <AdminSelect
                  v-model="reviewForm.countryCode"
                  :options="COUNTRY_CODE_OPTIONS"
                  aria-label="區碼"
                  :disabled="!can.superAdmin() || reviewSaving"
                  style="width: 118px; flex-shrink: 0"
                  @change="reviewDirty = true"
                />
                <input v-model="reviewForm.phone" class="input" type="tel" inputmode="numeric" style="flex: 1" @input="reviewDirty = true" />
              </div>
            </label>
            <label class="field">
              審核指定驗證碼（6 位數字）
              <input
                v-model="reviewForm.code"
                class="input"
                type="password"
                inputmode="numeric"
                maxlength="6"
                autocomplete="off"
                placeholder="留空表示不變"
                @input="reviewDirty = true"
              />
            </label>
          </div>
        </fieldset>
        <div class="mt-save-bar">
          <span v-if="!reviewCodeValid" class="mt-save-bar__dirty">指定驗證碼要是 6 位數字</span>
          <span v-else-if="reviewDirty" class="mt-save-bar__dirty">有未儲存的修改</span>
          <span v-else class="mt-save-bar__meta">最後修改：{{ dateTime(appReview.updatedAt) }} {{ appReview.updatedBy ?? '' }}</span>
          <div v-if="can.superAdmin()" class="mt-save-bar__actions">
            <button type="button" class="button" :disabled="reviewSaving || !reviewDirty || !reviewCodeValid" @click="saveAppReview">
              {{ reviewSaving ? '儲存中…' : '儲存審核號碼' }}
            </button>
          </div>
        </div>
      </section>

      <section v-if="development" class="mt-danger-zone">
        <div class="mt-card-head">
          <div>
            <h4>開發模式登入（高風險）</h4>
            <p>開啟後，<strong>所有號碼</strong>的新驗證碼申請都不發簡訊，改為接受指定驗證碼。僅限本機開發或內部測試使用。</p>
          </div>
          <span class="mt-status" :class="development.enabled ? 'danger' : ''">{{ development.enabled ? '開啟中' : '已關閉' }}</span>
        </div>
        <fieldset :disabled="!can.superAdmin() || devSaving" class="login-fieldset">
          <label class="row">
            <input v-model="devForm.enabled" type="checkbox" @change="devDirty = true" />
            <span>開啟全站開發模式登入</span>
          </label>
          <label class="field" style="max-width: 360px">
            指定驗證碼（只存雜湊，永不回傳）
            <input
              v-model="devForm.code"
              class="input"
              type="password"
              inputmode="numeric"
              maxlength="6"
              autocomplete="off"
              placeholder="輸入新的 6 位數字；留空不變"
              @input="devDirty = true"
            />
          </label>
        </fieldset>
        <div class="mt-save-bar">
          <span v-if="!devCodeValid" class="mt-save-bar__dirty">指定驗證碼要是 6 位數字</span>
          <span v-else-if="devDirty" class="mt-save-bar__dirty">有未儲存的修改</span>
          <span v-else class="mt-save-bar__meta">最後修改：{{ dateTime(development.updatedAt) }} {{ development.updatedBy ?? '' }}</span>
          <div v-if="can.superAdmin()" class="mt-save-bar__actions">
            <button type="button" class="button danger" :disabled="devSaving || !devDirty || !devCodeValid" @click="saveDevelopment">
              {{ devSaving ? '儲存中…' : '儲存開發模式設定' }}
            </button>
          </div>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.login-health-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 16px;
}

.login-route-box {
  padding: 14px 16px;
  border: 1px solid #e1e8f2;
  border-radius: 12px;
  background: #f8fafd;
}

.login-fieldset {
  border: 0;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 14px;
}

.login-mode-options {
  margin-top: 0;
}

.login-mode-option {
  align-items: flex-start;
  padding: 12px 14px;
}

.login-mode-text {
  display: grid;
  gap: 2px;
  font-weight: 400;
}

.login-mode-text strong {
  font-size: 13px;
  font-weight: 600;
}

.login-mode-text small {
  color: #647892;
  font-size: 12px;
  font-weight: 400;
}

.hint.is-over {
  color: #c62828;
  font-weight: 600;
}
</style>
