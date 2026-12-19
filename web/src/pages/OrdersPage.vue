<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { errorText } from '../api';
import { dataVersion } from '../cache-events';
import AdBanner from '../components/AdBanner.vue';
import OrderCard, { type OrderSummary } from '../components/OrderCard.vue';
import { t } from '../i18n';
import { reportFirstScreenData } from '../load-report';
import { isOwnWholeTrip, needsPayment, needsSettlement, orderStatusOf } from '../order-accounting';
import { fetchOrdersByRole, peekOrdersByRole } from '../warmup-store';

defineOptions({ name: 'OrdersPage' });

const route = useRoute();
const router = useRouter();
const tab = ref<'claimed' | 'dispatched'>(route.query.tab === 'dispatched' ? 'dispatched' : 'claimed');
const preClaimed = peekOrdersByRole<OrderSummary>('claimed');
const preDispatched = peekOrdersByRole<OrderSummary>('dispatched');
const roleCache = reactive<{ claimed: OrderSummary[] | null; dispatched: OrderSummary[] | null }>({
  claimed: preClaimed,
  dispatched: preDispatched,
});
const orders = computed(() => roleCache[tab.value] ?? []);
const error = ref('');
const loaded = computed(() => roleCache[tab.value] !== null);
const ORDERS_REFRESH_MS = 20_000;
const nowMs = Date.now();
const lastLoadedAt = {
  claimed: preClaimed !== null ? nowMs : 0,
  dispatched: preDispatched !== null ? nowMs : 0,
};
let seenOrdersVersion = dataVersion.orders;
let active = false;

/** Which orders to show. The page opens on those in progress, since that is what the driver acts on. */
type Phase = 'all' | 'live' | 'done' | 'cancelled' | 'unpaid' | 'unsettled';
const PHASES: { value: Phase; label: string; statuses: string[] }[] = [
  { value: 'all', label: '全部', statuses: ['OPEN', 'ASSIGNED', 'COMPLETED', 'CANCELLED'] },
  { value: 'live', label: '進行中', statuses: ['OPEN', 'ASSIGNED'] },
  { value: 'done', label: '已完成', statuses: ['COMPLETED'] },
  { value: 'cancelled', label: '已取消', statuses: ['CANCELLED'] },
  // 收款: orders sent to others (我出的), or wholly self-driven orders (我接的), not yet marked paid.
  { value: 'unpaid', label: '未收款', statuses: ['ASSIGNED', 'COMPLETED'] },
  // 已結清: finished orders whose account between dispatcher and driver is not marked settled; both sides.
  { value: 'unsettled', label: '未結清', statuses: ['COMPLETED'] },
];
const showUnpaidFilter = computed(() => tab.value === 'dispatched' || orders.value.some((order) => isOwnWholeTrip(order)));
const phases = computed(() => PHASES.filter((item) => item.value !== 'unpaid' || showUnpaidFilter.value));
const phase = ref<Phase>('live');
const shown = computed(() => {
  const statuses = PHASES.find((item) => item.value === phase.value)?.statuses ?? [];
  return listed.value.filter((order) => {
    if (phase.value === 'unpaid') return needsPayment(order, tab.value);
    if (phase.value === 'unsettled') return needsSettlement(order, tab.value);
    return statuses.includes(orderStatusOf(order, tab.value));
  });
});
const listed = computed(() => orders.value);

async function load(target: 'claimed' | 'dispatched' = tab.value, force = false) {
  error.value = '';
  const targetVersion = dataVersion.orders;
  try {
    const result = await fetchOrdersByRole<OrderSummary>(target, { force });
    roleCache[target] = result;
    lastLoadedAt[target] = Date.now();
    seenOrdersVersion = targetVersion;
    if (target === tab.value && phase.value === 'unpaid' && !showUnpaidFilter.value) phase.value = 'live';
    reportFirstScreenData({ cached: false });
  } catch (e) {
    if (target === tab.value && roleCache[target] === null) error.value = errorText(e);
    reportFirstScreenData({ cached: roleCache[target] !== null });
  }
}

/** Back on the page (another tab, or from the order itself): show it as it is now. */
function onVisible() {
  if (document.visibilityState === 'visible') void load(tab.value, true);
}

watch(
  () => route.query.tab,
  (queryTab) => {
    if (!active) return;
    const next = queryTab === 'dispatched' ? 'dispatched' : queryTab === 'claimed' ? 'claimed' : tab.value;
    if (next !== tab.value) tab.value = next;
  },
);

watch(tab, (value) => {
  if (phase.value === 'unpaid' && value === 'claimed' && !showUnpaidFilter.value) phase.value = 'live';
  if (route.path === '/app/orders' && route.query.tab !== value) {
    void router.replace({ query: { tab: value } });
  }
  void load(value, false);
});
watch(
  () => dataVersion.orders,
  () => {
    if (active) void load(tab.value, true);
  },
);
onMounted(() => {
  active = true;
  if (roleCache[tab.value] !== null) reportFirstScreenData({ cached: true });
  else void load(tab.value, false);
  document.addEventListener('visibilitychange', onVisible);
});
onActivated(() => {
  active = true;
  const queryTab = route.query.tab;
  if (queryTab === 'dispatched' || queryTab === 'claimed') {
    if (tab.value !== queryTab) {
      tab.value = queryTab;
      return;
    }
  }
  if (seenOrdersVersion !== dataVersion.orders || Date.now() - lastLoadedAt[tab.value] >= ORDERS_REFRESH_MS) {
    void load(tab.value, true);
  }
  document.addEventListener('visibilitychange', onVisible);
});
onDeactivated(() => {
  active = false;
  document.removeEventListener('visibilitychange', onVisible);
});
onBeforeUnmount(() => {
  active = false;
  document.removeEventListener('visibilitychange', onVisible);
});
</script>

<template>
  <div class="page">
    <h1>{{ t('訂單') }}</h1>
    <div class="orders-page__tabs" role="tablist">
      <button class="orders-page__tab" :class="{ active: tab === 'claimed' }" type="button" role="tab" :aria-selected="tab === 'claimed'" @click="tab = 'claimed'">{{ t('我接的') }}</button>
      <button class="orders-page__tab" :class="{ active: tab === 'dispatched' }" type="button" role="tab" :aria-selected="tab === 'dispatched'" @click="tab = 'dispatched'">{{ t('我出的') }}</button>
    </div>
    <div class="chips orders-page__phases">
      <button
        v-for="item in phases"
        :key="item.value"
        class="chip"
        :class="{ 'chip--on': phase === item.value }"
        type="button"
        :aria-pressed="phase === item.value"
        @click="phase = item.value"
      >
        {{ t(item.label) }}
      </button>
    </div>
    <div v-if="error" class="notice error">{{ error }}</div>
    <template v-if="!loaded && !error && shown.length === 0">
      <div class="card orders-page__skel">
        <span class="skeleton" style="height: 18px; width: 38%" />
        <span class="skeleton" style="height: 22px; width: 72%" />
        <span class="skeleton" style="height: 16px; width: 58%" />
      </div>
      <div class="card orders-page__skel">
        <span class="skeleton" style="height: 18px; width: 42%" />
        <span class="skeleton" style="height: 22px; width: 66%" />
        <span class="skeleton" style="height: 16px; width: 52%" />
      </div>
    </template>
    <OrderCard v-for="order in shown" :key="order.code" :order="order" :role="tab" />
    <p v-if="loaded && !error && shown.length === 0" class="card muted">
      <template v-if="orders.length === 0">{{ tab === 'claimed' ? t('還沒有接過單。在群裡看到單，點連結就能搶。') : t('還沒有出過單。按下面的「出單」開始。') }}</template>
      <template v-else>{{ t(`沒有${PHASES.find((item) => item.value === phase)?.label}的單。`) }}</template>
    </p>
    <AdBanner position="MY_ORDERS" />
  </div>
</template>

<style scoped>
.orders-page__tabs {
  display: flex;
  background: var(--color-card);
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-pill);
  padding: var(--space-xs);
  margin-bottom: var(--space-md);
}
.orders-page__tab {
  flex: 1;
  border: none;
  background: none;
  border-radius: var(--radius-pill);
  min-height: 40px;
  font: inherit;
  font-weight: 600;
  color: var(--color-nav-inactive);
  cursor: pointer;
}
.orders-page__tab.active {
  background: var(--color-primary);
  color: var(--color-on-primary);
}
.orders-page__phases {
  gap: var(--space-sm);
  margin-bottom: var(--space-lg);
}
.orders-page__skel {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
}
</style>
