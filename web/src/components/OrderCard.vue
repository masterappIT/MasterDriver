<script setup lang="ts">
import { computed } from 'vue';
import { loadLine, money, pickup } from '../format';
import { t } from '../i18n';
import { journeyRoute, journeyTag, legLabel, legName, plateRequirement, type Journey, type PlateRegion } from '../journey';
import { needsSettlement, showUnpaidTag } from '../order-accounting';
import StatusBadge from './StatusBadge.vue';
import { charterHours } from '@masterdriver/shared/charter';

export interface OrderSummary {
  id?: string;
  code: string;
  status: string;
  pickupAt: string;
  origin: string;
  destination: string;
  passengers: number;
  luggage: number;
  vehicleType: string | null;
  /** 即時單: pickupAt is when it was put out to leave now. */
  immediate?: boolean;
  /** 航班號 of an airport pickup or drop-off. */
  flightNo?: string | null;
  driverPrice: { amount: number; currency: string } | null;
  passengerConfirmedAt: string | null;
  dispatcherName: string | null;
  driver?: { name: string | null } | null;
  selfDrive?: boolean;
  /** 司機已刪除 (dispatcher only): the driver who took it was deleted by the platform since. */
  driverDeleted?: boolean;
  requiredPlates?: PlateRegion[];
  /** 收款 (dispatcher only): when the fare was marked received. */
  paidAt?: string | null;
  /** 已結清: when the dispatcher marked the account with the driver as settled. */
  settledAt?: string | null;
  /** 接駁 or 往返: the order this leg belongs to. */
  journey?: Journey | null;
  /** 接單池: the viewer put this order out; it opens their own page and cannot be claimed. */
  mine?: boolean;
  /** 包鐘 (按小時計費): the hours booked, said on the card. */
  charter?: { minutes: number } | null;
}

/** `pool`: an order in the 接單池, which opens its claim page instead of the order's own page (unless it is the viewer's own). */
const props = defineProps<{ order: OrderSummary; role: 'dispatched' | 'claimed' | 'pool' }>();
/** 接單池: one of the viewer's own orders, seen as other drivers see it. */
const mineInPool = computed(() => props.role === 'pool' && Boolean(props.order.mine));

/** "4人｜3件行李｜7座", the same line as in the group text. */
const load = computed(() => loadLine(props.order.passengers, props.order.luggage, props.order.vehicleType));

/**
 * 接駁 or 往返 shown as one order (the dispatcher's list and the 接單池): the whole route and each leg in a
 * word. A driver's own list shows the leg they took instead.
 */
const whole = computed(() => (props.role !== 'claimed' ? (props.order.journey ?? null) : null));
const status = computed(() => whole.value?.status ?? props.order.status);
function legState(leg: Journey['legs'][number]) {
  if (leg.status === 'CANCELLED') return '已取消';
  if (leg.status === 'COMPLETED') return '已完成';
  if (leg.selfDrive) return props.role === 'dispatched' || mineInPool.value ? '你自己開' : '出單者自己開';
  // 往返 同一位司機來回: both legs go with one claim, so neither reads as claimable on its own.
  if (leg.status === 'OPEN') return props.role === 'pool' && !mineInPool.value ? (whole.value?.sameDriver ? '來回一起搶' : '可搶') : '等司機搶';
  return leg.driver?.name ? `${leg.driver.name} 接了` : '已有司機';
}
</script>

<template>
  <RouterLink
    :to="role === 'pool' && !mineInPool ? `/o/${order.code}` : `/app/orders/${order.id}`"
    class="card order-card"
    :class="{ 'order-card--urgent': order.immediate && status === 'OPEN' }"
  >
    <div class="order-card__top">
      <!-- 即時單 still open: its time is when it went out, so it reads 現在出發 like the claim page. -->
      <strong class="order-card__time">
        {{ order.immediate && order.status === 'OPEN' ? t('現在出發') : pickup(order.pickupAt) }}<span v-if="order.immediate" class="now-tag order-card__now"><span v-if="status === 'OPEN'" class="pulse-dot order-card__pulse" aria-hidden="true" />{{ t('即時') }}</span>
      </strong>
      <span v-if="role === 'pool' && order.driverPrice && !whole" class="order-card__price">{{ money(order.driverPrice) }}</span>
      <StatusBadge v-else-if="role !== 'pool'" :status="status" :confirmed="Boolean(order.passengerConfirmedAt)" />
    </div>
    <div v-if="whole" class="order-card__route">{{ t(journeyRoute(whole)) }}</div>
    <ol v-else class="order-card__route-list">
      <li class="order-card__stop order-card__stop--origin">{{ t(order.origin) }}</li>
      <li class="order-card__stop order-card__stop--dest">{{ t(order.destination) }}</li>
    </ol>
    <div class="order-card__meta">
      <span>{{ t(load) }}</span>
      <span v-if="!whole && order.requiredPlates?.length" class="gold-tag">{{ t(plateRequirement(order.requiredPlates)) }}</span>
      <span v-if="mineInPool" class="leg-tag">{{ t('你出的') }}</span>
      <span v-if="whole" class="leg-tag">{{ t(journeyTag(whole)) }}</span>
      <span v-else-if="order.journey" class="leg-tag">{{ t(order.journey.kind === 'ROUND_TRIP' ? `往返 ${legLabel(order.journey)}` : `接駁 ${legLabel(order.journey)}`) }}</span>
      <span v-if="order.charter" class="leg-tag">{{ t(`包鐘 ${charterHours(order.charter.minutes)}`) }}</span>
      <span v-if="showUnpaidTag(order, role)" class="gold-tag">{{ t('未收款') }}</span>
      <span v-if="role !== 'pool' && needsSettlement(order, role)" class="gold-tag">{{ t('未結清') }}</span>
    </div>
    <!-- 接駁 and 往返: one line per leg, so the card says which leg still needs a driver. -->
    <ul v-if="whole" class="order-card__legs">
      <li v-for="leg in whole.legs" :key="leg.legIndex">
        <span>{{ t(legName(whole.kind, leg.legIndex)) }}</span>
        <span>{{ t(legState(leg)) }}</span>
        <span v-if="role === 'pool' && leg.driverPrice && leg.status === 'OPEN'" class="order-card__foot-price">{{ money(leg.driverPrice) }}</span>
      </li>
    </ul>
    <div v-if="!(whole && role === 'dispatched')" class="order-card__foot">
      <template v-if="role === 'dispatched'">
        {{
          order.selfDrive && order.status === 'ASSIGNED'
            ? t('你自己做')
            : order.driverDeleted
              ? t('接單司機：司機已刪除')
              : order.driver?.name
                ? t(`${order.driver.name} 接了`)
                : t('等司機搶')
        }}
        <span v-if="order.driverPrice" class="order-card__foot-price">{{ money(order.driverPrice) }}</span>
      </template>
      <template v-else-if="mineInPool">{{ t('你出的單，其他司機看到的就是這樣') }}</template>
      <template v-else-if="role === 'claimed' && order.selfDrive">{{ t('你自己做') }}</template>
      <template v-else>
        {{ order.dispatcherName ? t(`${order.dispatcherName} 出的單`) : t('出單者沒有留名') }}
        <span v-if="role === 'claimed' && order.driverPrice" class="order-card__foot-price">{{ money(order.driverPrice) }}</span>
      </template>
    </div>
  </RouterLink>
</template>

<style scoped>
.order-card__legs {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--font-label);
  color: var(--color-text-secondary);
}
.order-card__legs li {
  display: flex;
  gap: var(--space-sm);
}
.order-card__legs .order-card__foot-price {
  margin-left: auto;
}
.order-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  color: var(--color-text);
  margin-bottom: var(--space-md);
}
.order-card--urgent {
  border-left: 4px solid var(--color-gold);
}
.order-card__now {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: var(--space-sm);
  vertical-align: middle;
}
.order-card__pulse {
  width: 6px;
  height: 6px;
}
.order-card__top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-sm);
}
.order-card__time {
  font-size: var(--font-body-large);
  font-variant-numeric: tabular-nums;
}
.order-card__price {
  color: var(--color-gold-ink);
  font-size: 20px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.order-card__route {
  font-size: var(--font-body-large);
  font-weight: 600;
  overflow-wrap: anywhere;
}
.order-card__route-list {
  position: relative;
  margin: 2px 0;
  padding: 0 0 0 18px;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.order-card__route-list::before {
  content: '';
  position: absolute;
  left: 3.5px;
  top: 11px;
  bottom: 11px;
  border-left: 1.5px dotted var(--color-border);
}
.order-card__stop {
  position: relative;
  font-size: var(--font-body);
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.order-card__stop::before {
  content: '';
  position: absolute;
  left: -18px;
  top: 6px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.order-card__stop--origin::before {
  background: var(--color-route-origin);
}
.order-card__stop--dest::before {
  background: var(--color-route-destination);
}
.order-card__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-xs) var(--space-sm);
  color: var(--color-label);
  font-size: var(--font-label);
}
.order-card__foot {
  display: flex;
  justify-content: space-between;
  gap: var(--space-sm);
  margin-top: var(--space-xs);
  padding-top: var(--space-sm);
  border-top: 1px solid var(--color-divider);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
}
.order-card__foot-price {
  color: var(--color-gold-ink);
  font-weight: 700;
}
</style>
