<script setup lang="ts">
import { computed, ref } from 'vue';
import type { AdminAuditCategory } from '@masterdriver/shared';
import { api } from '../api';
import AdminSelect from '../components/AdminSelect.vue';
import PagerBar from '../components/PagerBar.vue';
import { dateTime } from '../format';
import { useListQuery } from '../list-query';

interface Entry {
  id: string;
  action: string;
  admin: { username: string; displayName: string } | null;
  targetType: string | null;
  targetId: string | null;
  detail: unknown;
  ip: string | null;
  createdAt: string;
}

interface AdminOption {
  id: string;
  username: string;
  displayName: string;
}

const CATEGORY_LABEL: Record<AdminAuditCategory, string> = {
  AUTH: '登入與密碼',
  ACCOUNTS: '後台帳號',
  USERS: '用戶與內容處理',
  ORDERS: '訂單',
  BILLING: '收費與方案',
  CONTENT: '觸達與發佈',
  CHANNELS: '簡訊與測試登入',
  SETTINGS: '系統與 SEO',
};

const ACTION: Record<string, { label: string; category: AdminAuditCategory }> = {
  'admin.login': { label: '登入', category: 'AUTH' },
  'admin.login.failed': { label: '登入失敗', category: 'AUTH' },
  'admin.logout': { label: '登出', category: 'AUTH' },
  'admin.password.change': { label: '修改密碼', category: 'AUTH' },
  'admin.account.create': { label: '新增帳號', category: 'ACCOUNTS' },
  'admin.account.resetPassword': { label: '重設密碼', category: 'ACCOUNTS' },
  'admin.account.disable': { label: '停用帳號', category: 'ACCOUNTS' },
  'admin.account.enable': { label: '啟用帳號', category: 'ACCOUNTS' },
  'credits.topup': { label: '人工充值', category: 'USERS' },
  'credits.adjust': { label: '調整點數', category: 'USERS' },
  'entitlement.override.create': { label: '贈送方案或功能', category: 'USERS' },
  'entitlement.override.end': { label: '結束贈送', category: 'USERS' },
  'leads.update': { label: '更新潛在客戶跟進', category: 'USERS' },
  'user.suspend': { label: '停用用戶', category: 'USERS' },
  'user.restore': { label: '恢復用戶', category: 'USERS' },
  'user.poolBlock': { label: '禁止放入接單池', category: 'USERS' },
  'user.poolRestore': { label: '恢復接單池權限', category: 'USERS' },
  'user.delete': { label: '刪除用戶', category: 'USERS' },
  'user.profile.update': { label: '代改司機資料', category: 'USERS' },
  'profile-page.block': { label: '下架名片頁', category: 'USERS' },
  'profile-page.restore': { label: '恢復名片頁', category: 'USERS' },
  'profile-page.photo.remove': { label: '刪除名片頁照片', category: 'USERS' },
  'group-invite.remove': { label: '移除派單群', category: 'USERS' },
  'deal.cancel': { label: '下架特價車', category: 'USERS' },
  'order.viewPassenger': { label: '查看乘客資料', category: 'ORDERS' },
  'order.cancel': { label: '代出單者取消訂單', category: 'ORDERS' },
  'billing.plan.feature': { label: '修改方案內容', category: 'BILLING' },
  'billing.policy.create': { label: '新增免費期', category: 'BILLING' },
  'billing.policy.update': { label: '修改免費期', category: 'BILLING' },
  'billing.serviceFee': { label: '修改平台服務費', category: 'BILLING' },
  'ads.create': { label: '新增廣告', category: 'CONTENT' },
  'ads.update': { label: '修改廣告', category: 'CONTENT' },
  'ads.delete': { label: '刪除廣告', category: 'CONTENT' },
  'settings.updateNotice': { label: '修改彈窗廣告', category: 'CONTENT' },
  'settings.appInterest': { label: '開關 App 意向問卷', category: 'CONTENT' },
  'settings.appRelease': { label: '修改 App 版本更新設定', category: 'CONTENT' },
  'settings.developmentLogin': { label: '修改開發模式登入', category: 'CHANNELS' },
  'settings.appReviewLogin': { label: '修改商店審核測試號碼', category: 'CHANNELS' },
  'channels.stripe.save': { label: '修改 Stripe 設定', category: 'CHANNELS' },
  'channels.stripe.test': { label: '檢查 Stripe 連線', category: 'CHANNELS' },
  'channels.alipayhk.save': { label: '修改 AlipayHK 設定', category: 'CHANNELS' },
  'channels.alipayhk.test': { label: '檢查 AlipayHK 金鑰', category: 'CHANNELS' },
  'channels.payment.enable': { label: '啟用付款通道', category: 'CHANNELS' },
  'channels.payment.disable': { label: '停用付款通道', category: 'CHANNELS' },
  'channels.sms.save': { label: '修改簡訊通道', category: 'CHANNELS' },
  'channels.sms.test': { label: '檢查簡訊連線', category: 'CHANNELS' },
  'channels.sms.testSend': { label: '發送測試簡訊', category: 'CHANNELS' },
  'channels.spug.save': { label: '修改 Spug 設定', category: 'CHANNELS' },
  'channels.spug.testSend': { label: 'Spug 發送測試簡訊', category: 'CHANNELS' },
  'channels.accessyou.save': { label: '修改 AccessYou 設定', category: 'CHANNELS' },
  'channels.accessyou.testSend': { label: 'AccessYou 發送測試簡訊', category: 'CHANNELS' },
  'settings.general': { label: '修改一般設定', category: 'SETTINGS' },
  'settings.limits': { label: '修改防濫用設定', category: 'SETTINGS' },
  'settings.logo': { label: '修改 Logo', category: 'SETTINGS' },
  'seo.site': { label: '修改 SEO 網站設定', category: 'SETTINGS' },
  'seo.page': { label: '修改頁面 SEO', category: 'SETTINGS' },
  'support.open': { label: '客服主動聯絡', category: 'USERS' },
  'support.reply': { label: '客服回覆', category: 'USERS' },
  'support.handled': { label: '客服標記不用回覆', category: 'USERS' },
  'support.delete': { label: '刪除客服對話', category: 'USERS' },
};

const DETAIL_KEY_LABEL: Record<string, string> = {
  reason: '原因',
  amount: '金額',
  type: '類型',
  enabled: '啟用',
  fee: '費用',
  platform: '平台',
  title: '標題',
  name: '名稱',
  phone: '電話',
  status: '狀態',
  fields: '欄位',
  codeChanged: '已更換驗證碼',
  latestVersionName: '版本',
  latestVersionCode: 'Build',
  minVersionCode: '強制門檻',
  position: '位置',
  active: '啟用',
};

const result = ref<{ total: number; pageSize: number; admins?: AdminOption[]; items: Entry[] } | null>(null);
const admins = ref<AdminOption[]>([]);
const expanded = ref<Record<string, boolean>>({});
const error = ref('');
const loading = ref(false);

const list = useListQuery({ category: '', action: '', adminId: '', q: '', from: '', to: '' }, async (query) => {
  error.value = '';
  loading.value = true;
  try {
    const params = new URLSearchParams({ page: String(query.page) });
    for (const key of ['category', 'action', 'adminId', 'q', 'from', 'to'] as const) if (query[key]) params.set(key, query[key]);
    const res = await api<{ total: number; pageSize: number; admins?: AdminOption[]; items: Entry[] }>('GET', `/audit?${params}`);
    result.value = res;
    if (res.admins) admins.value = res.admins;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
});
const { filters } = list;

const categoryOptions = [
  { value: '', label: '全部分類' },
  ...Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label })),
];
const actionOptions = computed(() => [
  { value: '', label: '全部操作' },
  ...Object.entries(ACTION)
    .filter(([, meta]) => !filters.category || meta.category === filters.category)
    .map(([value, meta]) => ({ value, label: meta.label })),
]);
const adminOptions = computed(() => [
  { value: '', label: '全部操作者' },
  ...admins.value.map((admin) => ({ value: admin.id, label: `${admin.displayName}（${admin.username}）` })),
]);

function onCategoryChange() {
  if (filters.action && ACTION[filters.action]?.category !== filters.category) filters.action = '';
  list.apply();
}

function summarize(detail: unknown): { key: string; value: string }[] {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return [];
  const entries: { key: string; value: string }[] = [];
  for (const [rawKey, rawVal] of Object.entries(detail as Record<string, unknown>)) {
    if (rawVal === null || rawVal === undefined || rawVal === '') continue;
    const label = DETAIL_KEY_LABEL[rawKey] ?? rawKey;
    const value =
      typeof rawVal === 'boolean'
        ? rawVal
          ? '是'
          : '否'
        : Array.isArray(rawVal)
          ? rawVal.join('、')
          : typeof rawVal === 'object'
            ? JSON.stringify(rawVal)
            : String(rawVal);
    entries.push({ key: label, value });
    if (entries.length >= 4) break;
  }
  return entries;
}
</script>

<template>
  <section class="mt-page">
    <div class="page-head">
      <div>
        <div class="page-head__title">
          <h1>操作紀錄</h1>
          <span v-if="result" class="muted">{{ list.filtered.value ? '符合' : '共' }} {{ result.total }} 筆</span>
        </div>
        <p class="page-head__desc">按操作分類、操作者、日期或關鍵字追查後台每一項敏感操作與變更摘要。</p>
      </div>
    </div>

    <div class="mt-panel">
      <div class="mt-toolbar">
        <form class="audit__filters" @submit.prevent="list.apply()">
          <div class="audit__filter-row">
            <AdminSelect v-model="filters.category" :options="categoryOptions" aria-label="操作分類" @change="onCategoryChange" />
            <AdminSelect v-model="filters.action" :options="actionOptions" aria-label="細項操作" @change="list.apply()" />
            <AdminSelect v-model="filters.adminId" :options="adminOptions" aria-label="操作者" @change="list.apply()" />
            <div class="mt-date-range">
              <input v-model="filters.from" type="date" aria-label="開始日期" @change="list.apply()" />
              <span class="mt-date-range__sep">至</span>
              <input v-model="filters.to" type="date" aria-label="結束日期" @change="list.apply()" />
            </div>
          </div>
          <div class="audit__filter-row audit__filter-row--search">
            <label class="mt-search audit__search">
              <span aria-hidden="true">⌕</span>
              <input v-model="filters.q" type="search" placeholder="對象 ID、IP 或操作者帳號" aria-label="搜尋操作紀錄" />
            </label>
            <button type="submit" class="button secondary">搜尋</button>
            <button v-if="list.filtered.value" type="button" class="mt-clear" @click="list.clear()">清除篩選</button>
          </div>
        </form>
      </div>

      <div v-if="error" class="mt-summary">
        <span style="color: var(--color-danger-text)">{{ error }}</span>
        <button type="button" class="mt-action" @click="list.reload()">重試</button>
      </div>

      <div class="mt-table-wrap" :class="{ 'is-loading': loading && result }">
        <table class="mt-table">
          <thead>
            <tr>
              <th>時間</th>
              <th>操作者</th>
              <th>操作</th>
              <th>對象</th>
              <th>內容摘要</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in result?.items ?? []" :key="entry.id">
              <td class="mt-nowrap">{{ dateTime(entry.createdAt) }}</td>
              <td class="mt-nowrap">{{ entry.admin?.displayName ?? '—' }}</td>
              <td class="mt-nowrap">
                <strong>{{ ACTION[entry.action]?.label ?? entry.action }}</strong>
              </td>
              <td class="mt-nowrap">
                <RouterLink v-if="entry.targetType === 'user'" :to="`/users/${entry.targetId}`">用戶</RouterLink>
                <RouterLink v-else-if="entry.targetType === 'order'" :to="`/orders/${entry.targetId}`">訂單</RouterLink>
                <span v-else class="mt-muted" :title="entry.targetId ?? undefined">{{ entry.targetId ? entry.targetId.slice(0, 12) : '—' }}</span>
              </td>
              <td class="audit__detail">
                <template v-if="entry.detail">
                  <div class="audit__pills">
                    <span v-for="pair in summarize(entry.detail)" :key="pair.key" class="audit__pill">
                      <b>{{ pair.key }}：</b>{{ pair.value }}
                    </span>
                  </div>
                  <button type="button" class="mt-json-toggle" @click="expanded[entry.id] = !expanded[entry.id]">
                    {{ expanded[entry.id] ? '收合原始 JSON ▲' : '檢視原始 JSON ▼' }}
                  </button>
                  <pre v-if="expanded[entry.id]" class="mt-json-box">{{ JSON.stringify(entry.detail, null, 2) }}</pre>
                </template>
                <span v-else class="mt-muted">—</span>
              </td>
              <td class="mt-muted mt-nowrap">{{ entry.ip ?? '—' }}</td>
            </tr>
            <tr v-if="result && result.items.length === 0">
              <td colspan="6" class="mt-empty"><strong>沒有符合條件的操作紀錄</strong></td>
            </tr>
            <tr v-if="!result && loading">
              <td colspan="6" class="mt-empty"><span>載入中…</span></td>
            </tr>
          </tbody>
        </table>
      </div>

      <PagerBar v-if="result" :page="list.page.value" :page-size="result.pageSize" :total="result.total" @change="list.goTo" />
    </div>
  </section>
</template>

<style scoped>
.audit__filters {
  display: grid;
  gap: 10px;
  width: 100%;
  min-width: 0;
}

.audit__filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.audit__filter-row--search {
  flex-wrap: nowrap;
}

.audit__search {
  flex: 1 1 auto;
  min-width: 0;
}

@media (max-width: 560px) {
  .audit__filter-row--search {
    flex-wrap: wrap;
  }

  .audit__search {
    flex: 1 1 100%;
  }
}

.audit__detail {
  min-width: 240px;
}

.audit__pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.audit__pill {
  display: inline-block;
  padding: 2px 8px;
  border: 1px solid #e1e8f2;
  border-radius: 6px;
  background: #f8fafd;
  color: #425974;
  font-size: 12px;
  overflow-wrap: anywhere;
}
</style>
