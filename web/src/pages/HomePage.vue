<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { api, ApiError, errorText, session } from '../api';
import { onDeferredBoot } from '../boot-tier';
import { dataVersion } from '../cache-events';
import AdBanner from '../components/AdBanner.vue';
import AppDownloadBanner from '../components/AppDownloadBanner.vue';
import AppIcon from '../components/AppIcon.vue';
import HomeFlightCard, { type TripFlightShortcut } from '../components/HomeFlightCard.vue';
import NotificationBell from '../components/NotificationBell.vue';
import { type OrderSummary } from '../components/OrderCard.vue';
import { hkDateOffset, hkDateOfIso } from '../flights';
import { money, pickup, shortTime } from '../format';
import { t } from '../i18n';
import { reportFirstScreenData } from '../load-report';
import { APP_RESUME_EVENT, isNativeApp, readOfflineHomeTrips, saveOfflineHomeTrips } from '../native';
import { timeUntil } from '../relative-time';
import { unread } from '../unread';
import { fetchOrdersByRole, fetchPoolOrders, peekOrdersByRole, peekPoolOrders } from '../warmup-store';

defineOptions({ name: 'HomePage' });

type Listed = OrderSummary & {
  viewer: 'dispatcher' | 'driver';
  passengerContact?: string | null;
  contactRevealAt?: string | null;
};

/**
 * 首頁: today's information, not a second order list. Only what needs the driver now:
 * things waiting, quick ways to dispatch, the trips they drive today and tomorrow,
 * how their own orders stand, and what is in the 接單池. Every order lives in 訂單.
 */
const preDispatched = peekOrdersByRole<Listed>('dispatched');
const preClaimed = peekOrdersByRole<Listed>('claimed');
const prePool = peekPoolOrders<OrderSummary>();
const hasPrewarmedOrders = preDispatched !== null && preClaimed !== null;

const dispatched = ref<Listed[]>(preDispatched ?? []);
const claimed = ref<Listed[]>(preClaimed ?? []);
const pool = ref<OrderSummary[] | null>(prePool ? prePool.filter((order) => !order.mine) : null);
const fee = ref<{ enabled: boolean; feePerOrder: { amount: number; currency: string }; exempt: boolean } | null>(null);
const balance = ref<{ amount: number; currency: string } | null>(null);
const error = ref('');
const offlineAt = ref<string | null>(null);
const loaded = ref(hasPrewarmedOrders);
const now = ref(new Date());
let clock: ReturnType<typeof setInterval> | undefined;

/**
 * A driver who has just joined is told once what the 名片頁 is for; the card stays until they
 * open the guide or put it away. Remembered on this phone only.
 */
const GUIDE_KEY = 'md.customerGuideSeen';
function guideSeen() {
  try {
    return localStorage.getItem(GUIDE_KEY) === '1';
  } catch {
    return false;
  }
}
const showGuide = ref(!guideSeen());

function closeGuide() {
  showGuide.value = false;
  try {
    localStorage.setItem(GUIDE_KEY, '1');
  } catch {
    /* private mode: the card comes back next time */
  }
}

/** The end of tomorrow in Hong Kong (UTC+8), where these trips run. */
const endOfTomorrow = computed(() => {
  const local = new Date(now.value.getTime() + 8 * 60 * 60 * 1000);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 2) - 8 * 60 * 60 * 1000;
});

/**
 * Trips this driver drives: ones they claimed, and legs they kept for themselves (這單我自己做).
 * A leg they kept is in both lists, as its dispatcher and its driver, so each order is listed once.
 */
const myTrips = computed(() =>
  [...new Map([...claimed.value, ...dispatched.value.filter((order) => order.selfDrive)].map((order) => [order.id, order])).values()]
    .filter((order) => order.status === 'ASSIGNED' && new Date(order.pickupAt).getTime() <= endOfTomorrow.value)
    .sort((a, b) => a.pickupAt.localeCompare(b.pickupAt)),
);

/**
 * Flights attached to today's and tomorrow's trips, deduplicated so drivers can
 * check live status in one tap without typing.
 */
const tripFlights = computed<TripFlightShortcut[]>(() => {
  const todayStr = hkDateOffset(0, now.value.getTime());
  const seen = new Set<string>();
  const items: TripFlightShortcut[] = [];
  for (const order of myTrips.value) {
    const raw = order.flightNo?.trim();
    if (!raw) continue;
    const date = hkDateOfIso(order.pickupAt);
    const key = `${date}:${raw.replace(/[\s-]+/g, '').toUpperCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      flightNo: raw.toUpperCase(),
      date,
      dayLabel: date === todayStr ? '今天' : '明天',
    });
  }
  return items;
});

/** How the orders they put out stand (whole-order status for multi-leg): waiting for a driver, taken, confirmed. */
const sent = computed(() => {
  const statusOf = (order: Listed) => order.journey?.status ?? order.status;
  const mine = dispatched.value.filter((order) => {
    const st = statusOf(order);
    return (st === 'OPEN' || st === 'ASSIGNED') && (!order.selfDrive || Boolean(order.journey?.legs.some((leg) => !leg.selfDrive)));
  });
  return {
    open: mine.filter((order) => statusOf(order) === 'OPEN').length,
    taken: mine.filter((order) => statusOf(order) === 'ASSIGNED' && !order.passengerConfirmedAt).length,
    confirmed: mine.filter((order) => statusOf(order) === 'ASSIGNED' && order.passengerConfirmedAt).length,
  };
});
const sentTotal = computed(() => sent.value.open + sent.value.taken + sent.value.confirmed);
const waiting = computed(() => unread.bookings + unread.deals + unread.support + unread.carpools);

/** "今天 10/14（二）" under the greeting. */
const today = computed(() => pickup(now.value.toISOString()).replace(/\s?\d{2}:\d{2}$/, ''));

const HOME_REFRESH_MS = 20_000;
let lastLoadedAt = hasPrewarmedOrders ? Date.now() : 0;
let seenOrdersVersion = dataVersion.orders;
let active = false;
let networkSettled = hasPrewarmedOrders;

function loadPoolSummary(force = false) {
  if (!session.profile) return;
  void fetchPoolOrders<OrderSummary>('', { force })
    // Only what this driver can claim: their own orders in the pool are not news to them.
    .then((orders) => (pool.value = orders.filter((order) => !order.mine)))
    .catch(() => {
      if (pool.value === null) pool.value = null;
    });
}

async function hydrateFromCache() {
  if (!session.user || networkSettled) return false;
  const cached = await readOfflineHomeTrips<Listed>(session.user.id);
  if (!cached || networkSettled) return false;
  dispatched.value = cached.dispatched;
  claimed.value = cached.claimed;
  loaded.value = true;
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offline) offlineAt.value = cached.updatedAt;
  reportFirstScreenData({ cached: true, offlineFallback: offline });
  return true;
}

async function loadHome(includePool = false, force = false) {
  if (includePool) loadPoolSummary(force);
  const targetVersion = dataVersion.orders;
  try {
    const [sentOrders, takenOrders, credits] = await Promise.all([
      fetchOrdersByRole<Listed>('dispatched', { force }),
      fetchOrdersByRole<Listed>('claimed', { force }),
      isNativeApp
        ? Promise.resolve(null)
        : api<{ balance: { amount: number; currency: string }; serviceFee: NonNullable<typeof fee.value> }>('GET', '/me/credits'),
    ]);
    networkSettled = true;
    dispatched.value = sentOrders;
    claimed.value = takenOrders;
    fee.value = credits?.serviceFee ?? null;
    balance.value = credits?.balance ?? null;
    error.value = '';
    offlineAt.value = null;
    lastLoadedAt = Date.now();
    seenOrdersVersion = targetVersion;
    loaded.value = true;
    reportFirstScreenData({ cached: false });
    if (session.user) void saveOfflineHomeTrips(session.user.id, sentOrders, takenOrders);
  } catch (e) {
    networkSettled = true;
    if (session.user && e instanceof ApiError && e.code === 'NETWORK_UNSTABLE') {
      const cached = await readOfflineHomeTrips<Listed>(session.user.id);
      if (cached) {
        dispatched.value = cached.dispatched;
        claimed.value = cached.claimed;
        offlineAt.value = cached.updatedAt;
        error.value = '';
        loaded.value = true;
        reportFirstScreenData({ cached: true, offlineFallback: true });
        return;
      }
    }
    if (!loaded.value) error.value = errorText(e);
    loaded.value = true;
    reportFirstScreenData({ cached: false, offlineFallback: offlineAt.value !== null });
  }
}

function onResume() {
  void loadHome(true, true);
}

watch(
  () => dataVersion.orders,
  () => {
    if (active) void loadHome(true, true);
  },
);

onMounted(() => {
  active = true;
  clock = setInterval(() => (now.value = new Date()), 30_000);
  window.addEventListener(APP_RESUME_EVENT, onResume);
  if (hasPrewarmedOrders) {
    reportFirstScreenData({ cached: true });
    if (session.user) void saveOfflineHomeTrips(session.user.id, dispatched.value, claimed.value);
    if (!isNativeApp) void loadHome(false, false);
  } else {
    void hydrateFromCache();
    void loadHome(false, false);
  }
  onDeferredBoot(() => {
    if (pool.value === null) loadPoolSummary(false);
  });
});
onActivated(() => {
  active = true;
  if (!clock) clock = setInterval(() => (now.value = new Date()), 30_000);
  if (seenOrdersVersion !== dataVersion.orders || Date.now() - lastLoadedAt >= HOME_REFRESH_MS) {
    void loadHome(true, true);
  }
});
onDeactivated(() => {
  active = false;
  clearInterval(clock);
  clock = undefined;
});
onBeforeUnmount(() => {
  active = false;
  clearInterval(clock);
  clock = undefined;
  window.removeEventListener(APP_RESUME_EVENT, onResume);
});
</script>

<template>
  <div class="page home">
    <header class="home__hello">
      <div class="home__greeting">
        <h1>{{ t(`你好，${session.profile?.name ?? '師傅'}`) }}</h1>
        <span>{{ today }}</span>
      </div>
      <NotificationBell />
    </header>
    <div v-if="error" class="notice error">{{ error }}</div>
    <div v-else-if="offlineAt" class="notice" role="status">
      {{ t(`離線顯示（上次更新於 ${shortTime(offlineAt)}），連線後自動更新`) }}
    </div>

    <AppDownloadBanner />

    <!-- Only when something is waiting; compact strip so the next trip stays above the fold. -->
    <section v-if="waiting" class="home__waiting" role="status">
      <RouterLink v-if="unread.bookings" to="/app/bookings" class="home__row pressable">
        <span class="home__row-lead"><span class="pulse-dot" aria-hidden="true" />{{ t(`${unread.bookings} 個客人詢價等你報價`) }}</span>
        <span class="home__go">{{ t('查看') }}<AppIcon name="chevron" :size="16" /></span>
      </RouterLink>
      <RouterLink v-if="unread.deals" to="/app/deals" class="home__row pressable">
        <span class="home__row-lead"><span class="pulse-dot" aria-hidden="true" />{{ t(`${unread.deals} 組特價車預約等你處理`) }}</span>
        <span class="home__go">{{ t('查看') }}<AppIcon name="chevron" :size="16" /></span>
      </RouterLink>
      <RouterLink v-if="unread.carpools" to="/app/carpools" class="home__row pressable">
        <span class="home__row-lead"><span class="pulse-dot" aria-hidden="true" />{{ t(`${unread.carpools} 個拼車報位等你確認`) }}</span>
        <span class="home__go">{{ t('查看') }}<AppIcon name="chevron" :size="16" /></span>
      </RouterLink>
      <RouterLink v-if="unread.support" to="/support" class="home__row pressable">
        <span class="home__row-lead"><span class="pulse-dot" aria-hidden="true" />{{ t('客服回覆了你') }}</span>
        <span class="home__go">{{ t('查看') }}<AppIcon name="chevron" :size="16" /></span>
      </RouterLink>
    </section>

    <!-- For a driver who has just joined: what the 名片頁 is for, said once. -->
    <section v-if="showGuide" class="card home__guide">
      <strong>{{ t('想有自己的客人？用名片頁') }}</strong>
      <p>{{ t('一條屬於你的連結，放到朋友圈或傳給熟客，客人就能直接向你詢價、約車。') }}</p>
      <div class="home__guide-actions">
        <RouterLink class="button" to="/guide/profile-page" @click="closeGuide">{{ t('看怎麼用') }}</RouterLink>
        <button class="home__guide-later" type="button" @click="closeGuide">{{ t('知道了') }}</button>
      </div>
    </section>

    <p v-if="!isNativeApp && fee?.enabled && !fee.exempt" class="hint home__fee">
      {{ t(`每出一張單扣 ${money(fee.feePerOrder)} 點數，取消會退回。目前餘額 ${money(balance)}。`) }}
    </p>

    <div v-if="!loaded && !error && myTrips.length === 0" class="skeleton home__skel-hero" />
    <template v-else-if="myTrips.length > 0">
      <RouterLink :to="`/app/orders/${myTrips[0].id}`" class="home__hero-trip pressable">
        <div class="home__hero-top">
          <span class="home__hero-pill">
            {{ timeUntil(myTrips[0].pickupAt, now) ? t(`下一趟・${timeUntil(myTrips[0].pickupAt, now)}`) : t('下一趟') }}
          </span>
          <span v-if="myTrips[0].passengerConfirmedAt" class="home__hero-ok">{{ t('乘客已確認') }}</span>
          <span v-else-if="myTrips[0].selfDrive" class="home__hero-self">{{ t('這單你自己做') }}</span>
        </div>
        <strong class="home__hero-time">{{ pickup(myTrips[0].pickupAt) }}</strong>
        <ol class="home__hero-route-list">
          <li class="home__hero-stop home__hero-stop--origin">{{ t(myTrips[0].origin) }}</li>
          <li class="home__hero-stop home__hero-stop--dest">{{ t(myTrips[0].destination) }}</li>
        </ol>
        <div class="home__hero-foot">
          <span v-if="myTrips[0].flightNo" class="home__hero-meta">
            <AppIcon name="flight" :size="15" />
            <span>{{ myTrips[0].flightNo }}</span>
          </span>
          <span v-else-if="!myTrips[0].passengerContact && myTrips[0].contactRevealAt" class="home__hero-meta">
            {{ t(`乘客電話 ${shortTime(myTrips[0].contactRevealAt)} 顯示`) }}
          </span>
          <span v-else class="home__hero-meta">{{ t('今天和明天的行程') }}</span>
          <span class="home__hero-go">{{ t('進入詳情') }}<AppIcon name="chevron" :size="16" /></span>
        </div>
      </RouterLink>

      <section v-if="myTrips.length > 1" class="card home__more-trips">
        <h2 class="home__label">{{ t(`接下來還有 ${myTrips.length - 1} 趟`) }}</h2>
        <RouterLink v-for="order in myTrips.slice(1)" :key="order.code" :to="`/app/orders/${order.id}`" class="home__trip">
          <div class="home__trip-top">
            <strong>{{ pickup(order.pickupAt) }}</strong>
            <span v-if="timeUntil(order.pickupAt, now)" class="home__until">{{ t(timeUntil(order.pickupAt, now) ?? '') }}</span>
          </div>
          <span class="home__route">{{ t(`${order.origin} 至 ${order.destination}`) }}</span>
          <span v-if="!order.passengerContact && order.contactRevealAt" class="home__note">{{ t(`乘客電話 ${shortTime(order.contactRevealAt)} 顯示`) }}</span>
          <span v-else-if="order.selfDrive" class="home__note">{{ t('這單你自己做') }}</span>
        </RouterLink>
      </section>
    </template>
    <section v-else class="card">
      <h2 class="home__label">{{ t('今天和明天的行程') }}</h2>
      <p class="home__empty">{{ t('今天和明天沒有行程。在群裡看到單，點連結就能搶。') }}</p>
    </section>

    <!-- The driver's own customers: icon-medallion quick actions for 名片頁, 拼車 and 特價車. -->
    <div class="home__own">
      <RouterLink to="/app/profile-page" class="card home__own-item home__own-item--card">
        <span class="home__own-icon home__own-icon--card"><AppIcon name="card" :size="20" /></span>
        <strong>{{ t('分享名片') }}</strong>
        <span>{{ t('客人直接約你') }}</span>
      </RouterLink>
      <RouterLink to="/app/carpools" class="card home__own-item home__own-item--carpool">
        <span class="home__own-icon home__own-icon--carpool"><AppIcon name="people" :size="20" /></span>
        <strong>{{ t('開拼車') }}</strong>
        <span>{{ t('乘客自己報位') }}</span>
      </RouterLink>
      <RouterLink to="/app/deals" class="card home__own-item home__own-item--deal">
        <span class="home__own-icon home__own-icon--deal"><AppIcon name="tag" :size="20" /></span>
        <strong>{{ t('特價車') }}</strong>
        <span>{{ t('乘客直接下單') }}</span>
      </RouterLink>
    </div>

    <HomeFlightCard :trip-flights="tripFlights" />

    <div v-if="sentTotal || (pool && pool.length)" class="home__summaries" :class="{ 'home__summaries--pair': sentTotal && pool && pool.length }">
      <RouterLink v-if="sentTotal" to="/app/orders?tab=dispatched" class="card home__summary">
        <span class="home__label">{{ t('我出的單') }}</span>
        <span class="home__counts">
          <span><strong>{{ sent.open }}</strong>{{ t('待搶') }}</span>
          <span><strong>{{ sent.taken }}</strong>{{ t('已接') }}</span>
          <span><strong>{{ sent.confirmed }}</strong>{{ t('已確認') }}</span>
        </span>
      </RouterLink>

      <RouterLink v-if="pool && pool.length" to="/app/pool" class="card home__summary">
        <span class="home__label">{{ t('接單池') }}</span>
        <span class="home__pool-count">
          <strong>{{ pool.length }}</strong>
          <span>{{ t(pool[0].immediate ? '張可搶・有即時單' : '張可立即搶') }}</span>
        </span>
      </RouterLink>
    </div>

    <AdBanner position="HOME" />
  </div>
</template>

<style scoped>
.home__guide {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  background: var(--color-tint);
}
.home__guide strong {
  font-size: var(--font-body-large);
}
.home__guide p {
  margin: 0;
  color: var(--color-text-secondary);
  line-height: 1.6;
}
.home__guide-actions {
  display: flex;
  align-items: center;
  gap: var(--space-lg);
  margin-top: var(--space-xs);
}
.home__guide-later {
  padding: 0;
  border: none;
  background: none;
  color: var(--color-text-secondary);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.home__hello {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  margin: var(--space-sm) 0 var(--space-lg);
}
.home__greeting {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0 var(--space-md);
  min-width: 0;
}
.home__hello h1 {
  margin: 0;
}
.home__greeting span {
  color: var(--color-text-secondary);
  font-size: var(--font-label);
}
.home__label {
  display: block;
  margin: 0 0 var(--space-sm);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  font-weight: 600;
}
.home__waiting {
  margin-bottom: var(--space-md);
  padding: var(--space-xs) var(--space-md);
  border: 1px solid rgba(31, 95, 214, 0.25);
  border-radius: 14px;
  background: var(--color-tint);
}
.home__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  min-height: 40px;
  padding: var(--space-xs) 0;
  color: var(--color-primary-dark);
  font-size: var(--font-label);
  font-weight: 700;
}
.home__row-lead {
  display: inline-flex;
  align-items: center;
  gap: var(--space-sm);
  min-width: 0;
}
.home__row + .home__row {
  border-top: 1px solid rgba(23, 73, 168, 0.14);
}
.home__go {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--color-primary-dark);
  font-size: var(--font-caption);
  font-weight: 700;
}
.home__skel-hero {
  height: 96px;
  border-radius: var(--radius-card);
  margin-bottom: var(--space-md);
}
.home__hero-trip {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  margin-bottom: var(--space-md);
  padding: var(--space-lg);
  border: 1px solid rgba(31, 95, 214, 0.22);
  border-top: 3px solid var(--color-primary);
  border-radius: var(--radius-card);
  background: linear-gradient(180deg, #ffffff 0%, #f4f8ff 100%);
  color: var(--color-text);
  box-shadow: 0 8px 22px rgba(20, 32, 51, 0.08);
}
.home__hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-xs);
}
.home__hero-pill,
.home__hero-ok,
.home__hero-self {
  padding: 2px var(--space-sm);
  border-radius: var(--radius-pill);
  font-size: var(--font-caption);
  font-weight: 700;
}
.home__hero-pill {
  background: var(--color-tint);
  color: var(--color-primary-dark);
}
.home__hero-ok {
  background: var(--status-confirmed-tint);
  color: var(--status-confirmed);
}
.home__hero-self {
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
}
.home__hero-time {
  margin-top: var(--space-xs);
  font-size: 24px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.home__hero-route-list {
  position: relative;
  margin: 4px 0 2px;
  padding: 0 0 0 18px;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.home__hero-route-list::before {
  content: '';
  position: absolute;
  left: 3.5px;
  top: 11px;
  bottom: 11px;
  border-left: 1.5px dotted var(--color-border);
}
.home__hero-stop {
  position: relative;
  font-size: var(--font-body);
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.home__hero-stop::before {
  content: '';
  position: absolute;
  left: -18px;
  top: 6px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.home__hero-stop--origin::before {
  background: var(--color-route-origin);
}
.home__hero-stop--dest::before {
  background: var(--color-route-destination);
}
.home__hero-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  margin-top: var(--space-sm);
  padding-top: var(--space-sm);
  border-top: 1px solid var(--color-divider);
  font-size: var(--font-caption);
}
.home__hero-meta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--color-text-secondary);
  font-weight: 600;
}
.home__hero-meta :deep(.app-icon) {
  color: var(--color-primary);
}
.home__hero-go {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--color-primary);
  font-weight: 700;
}
.home__more-trips {
  margin-bottom: var(--space-md);
}
.home__own {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-sm);
  margin-bottom: var(--space-lg);
}
.home__own-item {
  margin: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: var(--space-md) var(--space-xs);
  text-align: center;
  color: var(--color-text);
}
.home__own-icon {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 2px;
}
.home__own-icon--card {
  background: var(--color-tint);
  color: var(--color-primary);
}
.home__own-icon--carpool {
  background: var(--color-teal-tint);
  color: var(--color-teal-ink);
}
.home__own-icon--deal {
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
}
.home__own-item strong {
  font-size: 14px;
  line-height: 1.25;
}
.home__own-item span:last-child {
  font-size: 12px;
  color: var(--color-text-secondary);
  font-weight: 500;
}
.home__summaries {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--space-sm);
  margin-bottom: var(--space-lg);
}
.home__summaries--pair {
  grid-template-columns: 1fr 1fr;
}
.home__summary {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  padding: var(--space-md);
  color: var(--color-text);
}
.home__pool-count {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--space-xs);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
}
.home__pool-count strong {
  color: var(--color-teal-ink);
  font-size: 20px;
  font-variant-numeric: tabular-nums;
}
.home__fee {
  margin: 0 0 var(--space-lg);
}
.home__trip {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-sm) 0;
  color: var(--color-text);
}
.home__trip + .home__trip {
  border-top: 1px solid var(--color-divider);
}
.home__trip-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-sm);
}
.home__trip-top strong {
  font-variant-numeric: tabular-nums;
}
.home__until {
  color: var(--color-teal);
  font-size: var(--font-label);
  font-weight: 700;
  white-space: nowrap;
}
.home__route {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.home__note {
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
}
.home__empty {
  margin: 0;
  color: var(--color-text-secondary);
}
.home__summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  color: var(--color-text);
}
.home__summary .home__label {
  margin: 0;
}
.home__counts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs) var(--space-md);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
}
.home__counts strong {
  margin-right: 3px;
  color: var(--color-text);
  font-size: 18px;
  font-variant-numeric: tabular-nums;
}
</style>
