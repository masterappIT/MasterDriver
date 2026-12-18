<script setup lang="ts">
import { ref } from 'vue';
import { api } from '../api';
import AdminSelect from '../components/AdminSelect.vue';
import PagerBar from '../components/PagerBar.vue';
import StatusBadge from '../components/StatusBadge.vue';
import { dateTime, hkd, money, ORDER_STATUS } from '../format';
import { useListQuery, useRowLink } from '../list-query';

interface Person {
  id: string;
  name: string | null;
  phone: string;
}

interface OrderRow {
  id: string;
  code: string;
  status: string;
  pickupAt: string;
  origin: string;
  destination: string;
  driverPrice: { amount: number; currency: string } | null;
  serviceFee: number | null;
  dispatcher: Person;
  claimedBy: Person | null;
  driverDeleted: boolean;
  claimAttempts: number;
  passengerConfirmed: boolean;
  selfDrive: boolean;
  legIndex: number | null;
  journeyKind: 'TRANSFER' | 'ROUND_TRIP' | null;
  charterMinutes: number | null;
  paidAt: string | null;
  settledAt: string | null;
  createdAt: string;
}

const result = ref<{ total: number; pageSize: number; items: OrderRow[] } | null>(null);
const error = ref('');
const loading = ref(false);
const rowLink = useRowLink();

const list = useListQuery({ q: '', status: '', money: '', by: 'pickup', from: '', to: '', user: '', role: '' }, async (query) => {
  error.value = '';
  loading.value = true;
  try {
    const params = new URLSearchParams({ page: String(query.page) });
    for (const key of ['q', 'status', 'money', 'from', 'to', 'user', 'role'] as const) if (query[key]) params.set(key, query[key]);
    if (query.from || query.to) params.set('by', query.by);
    result.value = await api('GET', `/orders?${params}`);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
});
const { filters } = list;

function quickFilter(patch: { status?: string; money?: string }) {
  list.apply({ status: patch.status ?? '', money: patch.money ?? '' });
}

const ORDER_STATUS_OPTIONS = [
  { value: '', label: '全部狀態' },
  ...Object.entries(ORDER_STATUS).map(([value, label]) => ({ value, label })),
];
const MONEY_OPTIONS = [
  { value: '', label: '收款與結清：全部' },
  { value: 'UNPAID', label: '未收款（已有司機或已完成）' },
  { value: 'UNSETTLED', label: '未結清（已完成、別的司機接）' },
];
const DATE_BY_OPTIONS = [
  { value: 'pickup', label: '出發日期' },
  { value: 'created', label: '出單日期' },
];

function moneyMarks(order: OrderRow): string[] {
  if (order.status === 'OPEN' || order.status === 'CANCELLED') return ['—'];
  const paid = order.paidAt ? '已收款' : '未收款';
  if (order.selfDrive) return [paid];
  return order.status === 'COMPLETED' ? [paid, order.settledAt ? '已結清' : '未結清'] : [paid];
}
</script>

<template>
  <section class="mt-page">
    <div class="page-head">
      <div>
        <div class="page-head__title">
          <h1>訂單</h1>
          <span v-if="result" class="muted">{{ list.filtered.value ? '符合' : '共' }} {{ result.total }} 張</span>
        </div>
        <p class="page-head__desc">查閱派單、搶單狀態、服務費與出單者自行標記的收款／結清記號。</p>
      </div>
    </div>

    <div class="mt-chips" role="group" aria-label="訂單快篩">
      <button type="button" class="mt-chip" :class="{ 'is-active': !filters.status && !filters.money }" @click="quickFilter({})">全部</button>
      <button type="button" class="mt-chip" :class="{ 'is-active': filters.status === 'OPEN' && !filters.money }" @click="quickFilter({ status: 'OPEN' })">待搶</button>
      <button type="button" class="mt-chip" :class="{ 'is-active': filters.status === 'ASSIGNED' && !filters.money }" @click="quickFilter({ status: 'ASSIGNED' })">已派</button>
      <button type="button" class="mt-chip" :class="{ 'is-active': filters.status === 'COMPLETED' && !filters.money }" @click="quickFilter({ status: 'COMPLETED' })">已完成</button>
      <button type="button" class="mt-chip" :class="{ 'is-active': filters.money === 'UNPAID' }" @click="quickFilter({ money: 'UNPAID' })">未收款</button>
      <button type="button" class="mt-chip" :class="{ 'is-active': filters.money === 'UNSETTLED' }" @click="quickFilter({ money: 'UNSETTLED' })">未結清</button>
    </div>

    <div v-if="filters.user" class="mt-banner is-info">
      <span>
        只看
        <RouterLink :to="`/users/${filters.user}`"><strong>這位用戶</strong></RouterLink>
        {{ filters.role === 'dispatcher' ? '出的單' : filters.role === 'driver' ? '接的單' : '出或接的單' }}
      </span>
      <button type="button" class="mt-action" @click="list.apply({ user: '', role: '' })">取消篩選</button>
    </div>

    <div class="mt-panel">
      <div class="mt-toolbar">
        <form class="mt-filters orders__filters" @submit.prevent="list.apply()">
          <label class="mt-search orders__search">
            <span aria-hidden="true">⌕</span>
            <input v-model="filters.q" type="search" placeholder="單號、地點或手機號碼" aria-label="搜尋訂單" />
          </label>
          <AdminSelect v-model="filters.status" :options="ORDER_STATUS_OPTIONS" aria-label="狀態" @change="list.apply()" />
          <AdminSelect v-model="filters.money" :options="MONEY_OPTIONS" aria-label="收款與結清" @change="list.apply()" />
          <AdminSelect v-model="filters.by" :options="DATE_BY_OPTIONS" aria-label="日期依據" @change="(filters.from || filters.to) && list.apply()" />
          <div class="mt-date-range">
            <input v-model="filters.from" type="date" aria-label="從" @change="list.apply()" />
            <span class="mt-date-range__sep">至</span>
            <input v-model="filters.to" type="date" aria-label="到" @change="list.apply()" />
          </div>
          <button class="button secondary orders__submit" type="submit">搜尋</button>
          <button v-if="list.filtered.value" class="mt-clear" type="button" @click="list.clear()">清除</button>
        </form>
      </div>

      <div v-if="error" class="mt-summary">
        <span style="color: var(--color-danger-text)">{{ error }}</span>
        <button class="mt-action" type="button" @click="list.goTo(list.page.value)">重試</button>
      </div>

      <div class="mt-table-wrap" :class="{ 'is-loading': loading && result }">
        <table class="mt-table">
          <thead>
            <tr>
              <th>出發時間</th>
              <th>路線</th>
              <th>狀態</th>
              <th>出單者</th>
              <th>接單司機</th>
              <th class="num">出單價</th>
              <th class="col-wide">收款／結清</th>
              <th class="num col-wide">服務費</th>
              <th class="num col-wide">搶單</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="order in result?.items ?? []" :key="order.id" class="mt-row" @click="rowLink(`/orders/${order.id}`)($event)">
              <td class="mt-nowrap">
                <RouterLink :to="`/orders/${order.id}`"><strong>{{ dateTime(order.pickupAt) }}</strong></RouterLink>
                <small class="mt-muted" style="display: block">單號 {{ order.code }}</small>
              </td>
              <td class="orders__route">
                {{ order.origin }} 至 {{ order.destination }}
                <small v-if="order.charterMinutes" class="mt-muted" style="display: block">包鐘 {{ order.charterMinutes / 60 }} 小時</small>
                <small v-if="order.legIndex" class="mt-muted" style="display: block">{{ order.journeyKind === 'ROUND_TRIP' ? `往返${order.legIndex === 1 ? '去程' : '回程'}` : `接駁第 ${order.legIndex} 段` }}</small>
              </td>
              <td class="mt-nowrap">
                <StatusBadge :status="order.status" :confirmed="order.passengerConfirmed" />
                <small v-for="mark in moneyMarks(order)" :key="mark" class="narrow-only mt-muted" style="display: block">{{ mark }}</small>
              </td>
              <td class="mt-nowrap">
                <RouterLink :to="`/users/${order.dispatcher.id}`">{{ order.dispatcher.name ?? '未填姓名' }}</RouterLink>
                <small class="mt-muted" style="display: block">{{ order.dispatcher.phone }}</small>
              </td>
              <td class="mt-nowrap">
                <template v-if="order.selfDrive"><span class="mt-muted">出單者自己做</span></template>
                <template v-else-if="order.claimedBy">
                  <RouterLink :to="`/users/${order.claimedBy.id}`">{{ order.claimedBy.name ?? '未填姓名' }}</RouterLink>
                  <small class="mt-muted" style="display: block">{{ order.claimedBy.phone }}</small>
                </template>
                <span v-else-if="order.driverDeleted" class="mt-muted">司機已刪除</span>
                <span v-else class="mt-muted">—</span>
              </td>
              <td class="num mt-nowrap">
                {{ money(order.driverPrice) }}
                <small class="narrow-only mt-muted" style="display: block">服務費 {{ hkd(order.serviceFee) }}・搶單 {{ order.claimAttempts }}</small>
              </td>
              <td class="mt-nowrap col-wide">
                <div v-for="mark in moneyMarks(order)" :key="mark">{{ mark }}</div>
              </td>
              <td class="num col-wide">{{ hkd(order.serviceFee) }}</td>
              <td class="num col-wide">{{ order.claimAttempts }}</td>
            </tr>
            <tr v-if="result && result.items.length === 0">
              <td colspan="9" class="mt-empty">
                <strong>沒有符合的訂單</strong>
                <span v-if="list.filtered.value">請調整搜尋條件或清除篩選。</span>
              </td>
            </tr>
            <tr v-if="!result && loading">
              <td colspan="9" class="mt-empty"><span>載入中…</span></td>
            </tr>
          </tbody>
        </table>
      </div>

      <PagerBar v-if="result" :page="list.page.value" :page-size="result.pageSize" :total="result.total" @change="list.goTo" />
    </div>

    <p class="hint" style="margin: 0">收款與結清是出單者自己的記號，平台不經手車費，也不核對。</p>
  </section>
</template>

<style scoped>
.orders__filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.orders__search {
  flex: 1 1 150px;
  min-width: 140px;
}

.orders__filters :deep(.admin-select) {
  min-width: 100px;
}

.orders__filters .mt-date-range input[type='date'] {
  width: 112px;
}

.orders__submit {
  flex-shrink: 0;
  padding-inline: 14px;
}

.orders__route {
  min-width: 150px;
}
</style>
