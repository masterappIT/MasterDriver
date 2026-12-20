<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, can } from '../api';
import AdminSelect from '../components/AdminSelect.vue';
import PagerBar from '../components/PagerBar.vue';
import UserDrawer from '../components/UserDrawer.vue';
import { ask, notify } from '../feedback';
import { dateTime, hkd, money, PLATE_TYPE } from '../format';
import { useDrawer, useListQuery } from '../list-query';

interface UserDeviceInfo {
  client: 'IOS_APP' | 'ANDROID_APP' | 'WECHAT' | 'WHATSAPP' | 'BROWSER' | 'NONE';
  clientLabel: string;
  appVersion: string | null;
  appBuild: number | null;
  versionLabel: string | null;
  deviceModel: string | null;
  osLabel: string | null;
  deviceLabel: string | null;
  ipRegion: string | null;
  active: boolean;
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  pushEnabled: boolean;
  lastSeenAt: string;
  createdAt: string;
  userAgent: string | null;
}

interface UserRow {
  id: string;
  code: string;
  phone: string;
  name: string | null;
  plates: string[];
  plateType: string | null;
  vehicleType: string | null;
  pagePublished: boolean;
  pageBlocked: boolean;
  suspended: boolean;
  poolBlocked?: boolean;
  device: UserDeviceInfo | null;
  activeDeviceCount: number;
  dispatched: number;
  claimed: number;
  credits: number;
  createdAt: string;
}

interface UserList {
  total: number;
  pageSize: number;
  summary: { all: number; drivers: number; published: number; blockedPages: number; suspended: number };
  items: UserRow[];
}

interface DealListItem {
  id: string;
  url: string;
  state: 'OPEN' | 'FULL' | 'CLOSED' | 'CANCELLED' | 'EXPIRED';
  pickupAt: string;
  pickupUntil: string | null;
  origin: string;
  destination: string;
  price: { amount: number; currency: string };
  originalPrice: { amount: number; currency: string } | null;
  bookings: number;
  ordered: number;
  maxBookings: number | null;
  staffReason: string | null;
  deletedAt: string | null;
  createdAt: string;
  driver: { id: string; name: string | null; phone: string };
}

interface DealList {
  total: number;
  pageSize: number;
  items: DealListItem[];
}

const STATUS: Record<string, string> = {
  DRIVER: '已填司機資料',
  NO_PROFILE: '未填司機資料',
  PAGE_PUBLISHED: '名片頁已公開',
  PAGE_BLOCKED: '名片頁已下架',
  SUSPENDED: '已停用',
};

const DEAL_STATE: Record<DealListItem['state'], { label: string; tone: string }> = {
  OPEN: { label: '開放預約', tone: 'pending' },
  FULL: { label: '已接滿', tone: 'completed' },
  CLOSED: { label: '司機已關閉', tone: '' },
  CANCELLED: { label: '已下架', tone: 'cancelled' },
  EXPIRED: { label: '已過期', tone: '' },
};

const STATUS_OPTIONS = [
  { value: '', label: '全部狀態' },
  ...Object.entries(STATUS).map(([value, label]) => ({ value, label })),
];
const DEAL_STATE_OPTIONS = [
  { value: '', label: '全部狀態' },
  ...Object.entries(DEAL_STATE).map(([value, item]) => ({ value, label: item.label })),
];

const route = useRoute();
const router = useRouter();
const view = computed<'users' | 'deals'>(() => (route.query.view === 'deals' ? 'deals' : 'users'));

function setView(next: 'users' | 'deals') {
  if (next === view.value) return;
  const query: Record<string, string> = {};
  if (next === 'deals') query.view = 'deals';
  void router.replace({ query });
}

// ---- 用戶列表
const result = ref<UserList | null>(null);
const error = ref('');
const loading = ref(false);

const list = useListQuery({ q: '', status: '' }, async (query) => {
  if (view.value !== 'users') return;
  error.value = '';
  loading.value = true;
  try {
    const params = new URLSearchParams({ page: String(query.page) });
    if (query.q) params.set('q', query.q);
    if (query.status) params.set('status', query.status);
    result.value = await api('GET', `/users?${params}`);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
});
const { filters } = list;
const drawer = useDrawer();

// ---- 特價車巡檢（狀態同步至 URL query：dq / dstate / dpage）
const dealResult = ref<DealList | null>(null);
const dealError = ref('');
const dealLoading = ref(false);
const dealFilters = ref({
  q: typeof route.query.dq === 'string' ? route.query.dq : '',
  state: typeof route.query.dstate === 'string' ? route.query.dstate : '',
  page: Math.max(1, Math.floor(Number(route.query.dpage)) || 1),
});

async function loadDeals(page = dealFilters.value.page, syncUrl = true) {
  dealFilters.value.page = page;
  if (syncUrl && view.value === 'deals') {
    const query: Record<string, string> = { view: 'deals' };
    if (typeof route.query.open === 'string') query.open = route.query.open;
    if (dealFilters.value.q.trim()) query.dq = dealFilters.value.q.trim();
    if (dealFilters.value.state) query.dstate = dealFilters.value.state;
    if (page > 1) query.dpage = String(page);
    void router.replace({ query });
  }
  dealError.value = '';
  dealLoading.value = true;
  try {
    const params = new URLSearchParams({ page: String(page) });
    if (dealFilters.value.q.trim()) params.set('q', dealFilters.value.q.trim());
    if (dealFilters.value.state) params.set('state', dealFilters.value.state);
    dealResult.value = await api<DealList>('GET', `/deals?${params}`);
  } catch (e) {
    dealError.value = (e as Error).message;
  } finally {
    dealLoading.value = false;
  }
}

watch(
  view,
  (next) => {
    if (next === 'deals') void loadDeals(dealFilters.value.page, false);
    else list.reload();
  },
  { immediate: true },
);

const initial = (user: UserRow) => (user.name || user.phone.replace(/\D/g, '').slice(-2) || '?').slice(0, 1).toUpperCase();

function pick(status: string) {
  list.apply({ status: filters.status === status ? '' : status });
}

async function suspend(user: UserRow) {
  const reason = await ask({
    title: '停用這個帳號',
    text: `「${user.name ?? user.phone}」會立即被登出，之後不能再登入，直到恢復。已出的單不會自動取消。`,
    reason: '原因（會記在操作紀錄）',
    confirm: '停用帳號',
    danger: true,
  });
  if (!reason) return;
  await act(() => api('POST', `/users/${user.id}/suspend`, { reason }), '帳號已停用');
}

async function restore(user: UserRow) {
  if ((await ask({ title: '恢復這個帳號', text: `「${user.name ?? user.phone}」可以再登入。`, confirm: '恢復帳號' })) === null) return;
  await act(() => api('POST', `/users/${user.id}/restore`), '帳號已恢復');
}

async function cancelDeal(deal: DealListItem) {
  const reason = await ask({
    title: '下架這個特價車',
    text: '乘客不能再預約，還在等的預約會婉拒；已成單的照常進行，要取消請到那張單。司機看得到你寫的原因。',
    reason: '原因（司機看得到，也會記在操作紀錄）',
    confirm: '下架',
    danger: true,
  });
  if (!reason) return;
  try {
    await api('POST', `/users/${deal.driver.id}/deals/${deal.id}/cancel`, { reason });
    notify('特價車已下架');
    await loadDeals(dealFilters.value.page);
  } catch (e) {
    notify((e as Error).message, true);
  }
}

async function act(action: () => Promise<unknown>, done: string) {
  try {
    await action();
    notify(done);
    list.reload();
  } catch (e) {
    notify((e as Error).message, true);
  }
}
</script>

<template>
  <section class="mt-page">
    <div class="page-head">
      <div>
        <div class="page-head__title">
          <h1>用戶與司機</h1>
          <span v-if="view === 'users' && result" class="muted">{{ list.filtered.value ? '符合' : '共' }} {{ result.total }} 位</span>
          <span v-else-if="view === 'deals' && dealResult" class="muted">共 {{ dealResult.total }} 個特價車</span>
        </div>
        <p class="page-head__desc">查看司機資料、名片頁、訂單、點數與特價車，處理投訴與帳號狀態。</p>
      </div>
    </div>

    <div class="mt-tabs" role="tablist" aria-label="用戶與巡檢檢視">
      <button type="button" role="tab" class="mt-tab" :class="{ 'is-active': view === 'users' }" :aria-selected="view === 'users'" @click="setView('users')">
        用戶列表
      </button>
      <button type="button" role="tab" class="mt-tab" :class="{ 'is-active': view === 'deals' }" :aria-selected="view === 'deals'" @click="setView('deals')">
        特價車巡檢
      </button>
    </div>

    <template v-if="view === 'users'">
      <div class="mt-stats">
        <button type="button" class="mt-stat" :class="{ 'is-active': !filters.status }" @click="list.apply({ status: '' })">
          <span>用戶總數</span><strong>{{ result?.summary.all ?? '—' }}</strong><small>全部帳號</small>
        </button>
        <button type="button" class="mt-stat" :class="{ 'is-active': filters.status === 'DRIVER' }" @click="pick('DRIVER')">
          <span>已填司機資料</span><strong>{{ result?.summary.drivers ?? '—' }}</strong><small>可以搶單</small>
        </button>
        <button type="button" class="mt-stat" :class="{ 'is-active': filters.status === 'PAGE_PUBLISHED' }" @click="pick('PAGE_PUBLISHED')">
          <span>名片頁已公開</span><strong>{{ result?.summary.published ?? '—' }}</strong><small>乘客打得開</small>
        </button>
        <button type="button" class="mt-stat" :class="{ 'is-active': filters.status === 'PAGE_BLOCKED' }" @click="pick('PAGE_BLOCKED')">
          <span>名片頁已下架</span><strong>{{ result?.summary.blockedPages ?? '—' }}</strong><small>平台下架</small>
        </button>
        <button type="button" class="mt-stat" :class="{ 'is-active': filters.status === 'SUSPENDED' }" @click="pick('SUSPENDED')">
          <span>已停用</span><strong>{{ result?.summary.suspended ?? '—' }}</strong><small>需要跟進</small>
        </button>
      </div>

      <div class="mt-panel">
        <div class="mt-toolbar">
          <form class="mt-filters" @submit.prevent="list.apply()">
            <label class="mt-search">
              <span aria-hidden="true">⌕</span>
              <input v-model="filters.q" type="search" placeholder="手機號碼、姓名、用戶編號、名片頁連結或 ID" aria-label="搜尋用戶" />
            </label>
            <AdminSelect v-model="filters.status" :options="STATUS_OPTIONS" aria-label="用戶狀態" @change="list.apply()" />
            <button v-if="list.filtered.value" type="button" class="mt-clear" @click="list.clear()">清除篩選</button>
          </form>
        </div>

        <div v-if="error" class="mt-summary">
          <span class="users__error">{{ error }}</span>
          <button type="button" class="mt-action" @click="list.reload()">重試</button>
        </div>

        <div class="mt-table-wrap" :class="{ 'is-loading': loading && result }">
          <table class="mt-table">
            <thead>
              <tr>
                <th>用戶</th>
                <th>聯絡電話</th>
                <th>車輛</th>
                <th>裝置與版本</th>
                <th class="users__nowrap">IP 地區</th>
                <th class="num">派單／接單</th>
                <th class="num col-wide">點數</th>
                <th>狀態</th>
                <th class="col-wide">加入日期</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="user in result?.items ?? []"
                :key="user.id"
                class="mt-row"
                :class="{ 'is-selected': drawer.openId.value === user.id }"
                @click="drawer.open(user.id)"
              >
                <td>
                  <div class="mt-identity">
                    <span class="mt-avatar" aria-hidden="true">{{ initial(user) }}</span>
                    <div>
                      <strong>{{ user.name ?? '未填姓名' }}</strong>
                      <small :title="user.id">{{ user.code }}</small>
                    </div>
                  </div>
                </td>
                <td class="users__nowrap">
                  {{ user.phone }}
                  <small class="narrow-only">{{ dateTime(user.createdAt) }} 加入</small>
                </td>
                <td>
                  <span v-for="plate in user.plates" :key="plate" class="users__plate">{{ plate }}</span>
                  <template v-if="user.plates.length === 0">—</template>
                  <small v-if="user.vehicleType || user.plateType" class="users__nowrap">{{ [user.vehicleType, user.plateType ? PLATE_TYPE[user.plateType] : null].filter(Boolean).join(' · ') }}</small>
                </td>
                <td class="users__device" :title="user.device?.userAgent ?? undefined">
                  <template v-if="!user.device">
                    <span class="mt-muted">—</span>
                  </template>
                  <template v-else>
                    <div class="users__device-main">
                      <template v-if="user.device.client === 'IOS_APP' || user.device.client === 'ANDROID_APP'">
                        <span class="mt-status confirmed">{{ user.device.clientLabel }}</span>
                        <span :class="{ 'mt-muted': !user.device.versionLabel }">{{ user.device.versionLabel ?? '未回報版本' }}</span>
                      </template>
                      <span v-else>{{ user.device.versionLabel ?? user.device.clientLabel }}</span>
                    </div>
                    <small
                      v-if="user.device.deviceLabel || user.activeDeviceCount > 1 || !user.device.active"
                      class="users__nowrap mt-muted"
                    >
                      {{ [user.device.deviceLabel, user.activeDeviceCount > 1 ? `共 ${user.activeDeviceCount} 台` : !user.device.active ? '已登出' : null].filter(Boolean).join(' · ') }}
                    </small>
                  </template>
                </td>
                <td class="users__nowrap">
                  <span :class="{ 'mt-muted': !user.device?.ipRegion }">{{ user.device?.ipRegion ?? '—' }}</span>
                </td>
                <td class="num">
                  {{ user.dispatched }} / {{ user.claimed }}
                  <small class="narrow-only">點數 {{ hkd(user.credits) }}</small>
                </td>
                <td class="num col-wide">{{ hkd(user.credits) }}</td>
                <td>
                  <div class="users__tags">
                    <span class="mt-status" :class="user.suspended ? 'cancelled' : 'completed'">{{ user.suspended ? '已停用' : '使用中' }}</span>
                    <span v-if="user.poolBlocked" class="mt-status danger">禁止進池</span>
                    <span v-if="user.pageBlocked" class="mt-status danger">名片頁已下架</span>
                    <span v-else-if="user.pagePublished" class="mt-status confirmed">名片頁</span>
                  </div>
                </td>
                <td class="users__nowrap col-wide">{{ dateTime(user.createdAt) }}</td>
                <td class="mt-actions" @click.stop>
                  <button type="button" @click="drawer.open(user.id)">查看</button>
                  <template v-if="can.write()">
                    <button v-if="user.suspended" type="button" class="is-restore" @click="restore(user)">恢復</button>
                    <button v-else type="button" class="is-danger" @click="suspend(user)">停用</button>
                  </template>
                </td>
              </tr>
              <tr v-if="result && result.items.length === 0">
                <td colspan="10" class="mt-empty">
                  <strong>{{ list.filtered.value ? '找不到符合條件的用戶' : '目前沒有用戶資料' }}</strong>
                  <span v-if="list.filtered.value">請調整搜尋關鍵字或狀態篩選。</span>
                </td>
              </tr>
              <tr v-if="!result && loading">
                <td colspan="10" class="mt-empty"><span>載入中…</span></td>
              </tr>
            </tbody>
          </table>
        </div>

        <PagerBar v-if="result" :page="list.page.value" :page-size="result.pageSize" :total="result.total" @change="list.goTo" />
      </div>
    </template>

    <template v-else>
      <div class="mt-chips" role="group" aria-label="特價車狀態快篩">
        <button type="button" class="mt-chip" :class="{ 'is-active': !dealFilters.state }" @click="(dealFilters.state = ''), loadDeals(1)">全部</button>
        <button type="button" class="mt-chip" :class="{ 'is-active': dealFilters.state === 'OPEN' }" @click="(dealFilters.state = 'OPEN'), loadDeals(1)">開放預約</button>
        <button type="button" class="mt-chip" :class="{ 'is-active': dealFilters.state === 'FULL' }" @click="(dealFilters.state = 'FULL'), loadDeals(1)">已接滿</button>
        <button type="button" class="mt-chip" :class="{ 'is-active': dealFilters.state === 'CANCELLED' }" @click="(dealFilters.state = 'CANCELLED'), loadDeals(1)">已下架</button>
      </div>

      <div class="mt-panel">
        <div class="mt-toolbar">
          <form class="mt-filters" @submit.prevent="loadDeals(1)">
            <label class="mt-search">
              <span aria-hidden="true">⌕</span>
              <input v-model="dealFilters.q" type="search" placeholder="起點、終點、司機姓名或手機" aria-label="搜尋特價車" />
            </label>
            <AdminSelect v-model="dealFilters.state" :options="DEAL_STATE_OPTIONS" aria-label="特價車狀態" @change="loadDeals(1)" />
            <button type="submit" class="button secondary">搜尋</button>
            <button
              v-if="dealFilters.q || dealFilters.state"
              type="button"
              class="mt-clear"
              @click="(dealFilters.q = ''), (dealFilters.state = ''), loadDeals(1)"
            >
              清除篩選
            </button>
          </form>
        </div>

        <div v-if="dealError" class="mt-summary">
          <span class="users__error">{{ dealError }}</span>
          <button type="button" class="mt-action" @click="loadDeals(dealFilters.page)">重試</button>
        </div>

        <div class="mt-table-wrap" :class="{ 'is-loading': dealLoading && dealResult }">
          <table class="mt-table">
            <thead>
              <tr>
                <th>出發時間</th>
                <th>路線</th>
                <th>司機</th>
                <th class="num">特價</th>
                <th class="num">預約／成單</th>
                <th>狀態</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="deal in dealResult?.items ?? []" :key="deal.id">
                <td class="users__nowrap">
                  {{ dateTime(deal.pickupAt) }}
                  <small v-if="deal.pickupUntil" class="mt-muted" style="display: block">至 {{ dateTime(deal.pickupUntil) }}</small>
                </td>
                <td>
                  <a :href="deal.url" target="_blank" rel="noopener noreferrer"><strong>{{ deal.origin }} 至 {{ deal.destination }}</strong></a>
                  <small v-if="deal.staffReason" class="mt-muted" style="display: block">平台下架：{{ deal.staffReason }}</small>
                </td>
                <td class="users__nowrap">
                  <button type="button" class="mt-inline-link" @click="drawer.open(deal.driver.id)">
                    {{ deal.driver.name ?? '未填姓名' }}
                  </button>
                  <small class="mt-muted" style="display: block">{{ deal.driver.phone }}</small>
                </td>
                <td class="num users__nowrap">
                  {{ money(deal.price) }}
                  <small v-if="deal.originalPrice" class="mt-muted" style="display: block"><s>{{ money(deal.originalPrice) }}</s></small>
                </td>
                <td class="num users__nowrap">
                  {{ deal.bookings }} / {{ deal.ordered }}
                  <small v-if="deal.maxBookings" class="mt-muted" style="display: block">最多 {{ deal.maxBookings }} 組</small>
                </td>
                <td>
                  <span class="mt-status" :class="DEAL_STATE[deal.state].tone">{{ DEAL_STATE[deal.state].label }}</span>
                  <small v-if="deal.deletedAt" class="mt-muted" style="display: block">司機已刪除</small>
                </td>
                <td class="mt-actions">
                  <button v-if="can.write() && deal.state !== 'CANCELLED' && !deal.deletedAt" type="button" class="is-danger" @click="cancelDeal(deal)">下架</button>
                  <span v-else class="mt-muted">—</span>
                </td>
              </tr>
              <tr v-if="dealResult && dealResult.items.length === 0">
                <td colspan="7" class="mt-empty"><strong>沒有符合條件的特價車</strong></td>
              </tr>
              <tr v-if="!dealResult && dealLoading">
                <td colspan="7" class="mt-empty"><span>載入中…</span></td>
              </tr>
            </tbody>
          </table>
        </div>

        <PagerBar v-if="dealResult" :page="dealFilters.page" :page-size="dealResult.pageSize" :total="dealResult.total" @change="loadDeals" />
      </div>
    </template>

    <UserDrawer
      v-if="drawer.openId.value"
      :user-id="drawer.openId.value"
      @close="drawer.close()"
      @changed="view === 'deals' ? loadDeals(dealFilters.page) : list.reload()"
    />
  </section>
</template>

<style scoped>
.users__nowrap {
  white-space: nowrap;
}

.users__plate {
  display: block;
  white-space: nowrap;
}

.users__device-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.users__device-main .mt-status {
  margin-left: 0;
}

.users__tags {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.users__tags .mt-status + .mt-status {
  margin-left: 0;
}

.users__error {
  color: var(--color-danger-text);
}
</style>
