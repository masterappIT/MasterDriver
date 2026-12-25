<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { errorText } from '../api';
import AppIcon from '../components/AppIcon.vue';
import FlightResultRow from '../components/FlightResultRow.vue';
import PageBack from '../components/PageBack.vue';
import {
  adjacentFlightDates,
  filterCurrentWindowFlights,
  formatFlightDateLabel,
  formatFlightUpdated,
  hkDateOffset,
  matchesFlightFilter,
  mergeFlightBoards,
  queryFlights,
  type FlightAirport,
  type FlightItem,
  type FlightQueryDirection,
} from '../flights';
import { t } from '../i18n';
import { APP_RESUME_EVENT } from '../native';

const PAGE_SIZE = 40;
const SEARCH_DEBOUNCE_MS = 350;
const route = useRoute();
const router = useRouter();

const nowMs = ref(Date.now());
const today = computed(() => hkDateOffset(0, nowMs.value));
const tomorrow = computed(() => hkDateOffset(1, nowMs.value));
const minDate = computed(() => hkDateOffset(-30, nowMs.value));
const maxDate = computed(() => hkDateOffset(14, nowMs.value));

const initialDate =
  typeof route.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(route.query.date)
    ? route.query.date
    : today.value;
const initialQ = typeof route.query.q === 'string' ? route.query.q.trim() : '';
const initialDirParam = typeof route.query.direction === 'string' ? route.query.direction : '';
const initialMode: FlightQueryDirection =
  initialDirParam === 'arrival' || initialDirParam === 'departure' || initialDirParam === 'all'
    ? initialDirParam
    : initialQ
      ? 'all'
      : 'arrival';

const date = ref(initialDate);
const filterText = ref(initialQ);
const mode = ref<FlightQueryDirection>(initialMode);
const windowMode = ref<'window' | 'all'>('window');
const loading = ref(false);
const searchPending = ref(false);
const error = ref('');
const items = ref<FlightItem[]>([]);
const lastUpdatedAt = ref<string | null>(null);
const stale = ref(false);
const unavailableAirports = ref<FlightAirport[]>([]);
const loaded = ref(false);
const visibleCount = ref(PAGE_SIZE);
/** Non-empty when the currently loaded items were narrowed on the server by `q`. */
const serverFilteredQuery = ref('');
/** Lazily loaded Simplified converter so mainland city names match Traditional airport labels. */
const simplifyText = ref<((text: string) => string) | undefined>(undefined);

let requestSeq = 0;
let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined;

const isToday = computed(() => date.value === today.value);
const customDateSelected = computed(() => date.value !== today.value && date.value !== tomorrow.value);
const updatedText = computed(() => formatFlightUpdated(lastUpdatedAt.value));
const dateLabel = computed(() => formatFlightDateLabel(date.value, today.value));
const adjacentDates = computed(() => adjacentFlightDates(date.value, today.value, minDate.value, maxDate.value));

const unavailableNotice = computed(() => {
  const missing = unavailableAirports.value;
  if (!missing.length) return '';
  if (missing.includes('MFM') && !missing.includes('HKG')) {
    return t('澳門機場接口暫時繁忙，目前僅顯示香港機場航班');
  }
  if (missing.includes('HKG') && !missing.includes('MFM')) {
    return t('香港機場接口暫時繁忙，目前僅顯示澳門機場航班');
  }
  return '';
});

const filteredFlights = computed(() => {
  const q = filterText.value.trim();
  if (!q) return items.value;
  return items.value.filter((item) => matchesFlightFilter(item, q, simplifyText.value));
});

const isWindowActive = computed(() => date.value === today.value && !filterText.value.trim());
const windowedFlights = computed(() =>
  isWindowActive.value ? filterCurrentWindowFlights(filteredFlights.value, date.value, nowMs.value) : filteredFlights.value,
);
const displayedFlights = computed(() =>
  isWindowActive.value && windowMode.value === 'window' ? windowedFlights.value : filteredFlights.value,
);

const visibleFlights = computed(() => displayedFlights.value.slice(0, visibleCount.value));
const remainingCount = computed(() => Math.max(0, displayedFlights.value.length - visibleFlights.value.length));
const oppositeDirection = computed<'arrival' | 'departure'>(() => (mode.value === 'arrival' ? 'departure' : 'arrival'));
const isBusy = computed(() => loading.value || searchPending.value);
const showDimmedRows = computed(() => isBusy.value && items.value.length > 0);
const showWindowEmpty = computed(
  () =>
    loaded.value &&
    !isBusy.value &&
    isWindowActive.value &&
    windowMode.value === 'window' &&
    displayedFlights.value.length === 0 &&
    filteredFlights.value.length > 0,
);

const metaCountLabel = computed(() => {
  if (searchPending.value) return t('搜尋中');
  if (isWindowActive.value && windowMode.value === 'window') {
    return t(`目前時段 · ${displayedFlights.value.length} 筆`);
  }
  if (mode.value === 'all') return t(`全部 · ${displayedFlights.value.length} 筆`);
  return t(`${mode.value === 'arrival' ? '抵達' : '出發'} · ${displayedFlights.value.length} 筆`);
});

const emptyMessage = computed(() => {
  const q = filterText.value.trim();
  const scopeName = isToday.value ? '香港及澳門機場' : '香港機場';
  if (!q) {
    return t(`${dateLabel.value}暫無${scopeName}航班資料。`);
  }
  if (mode.value === 'all') {
    return t(`${dateLabel.value}的${scopeName}航班中找不到「${q}」`);
  }
  const dirLabel = mode.value === 'arrival' ? '抵達' : '出發';
  return t(`${dateLabel.value}的${dirLabel}航班中找不到「${q}」`);
});

function clearDebounce() {
  if (searchDebounceTimer !== undefined) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = undefined;
  }
  searchPending.value = false;
}

function syncUrl() {
  const q = filterText.value.trim();
  const nextQuery: Record<string, string> = {
    date: date.value,
    direction: mode.value,
  };
  if (q) nextQuery.q = q;

  const curAirport = typeof route.query.airport === 'string' ? route.query.airport : '';
  const curDate = typeof route.query.date === 'string' ? route.query.date : '';
  const curDir = typeof route.query.direction === 'string' ? route.query.direction : '';
  const curQ = typeof route.query.q === 'string' ? route.query.q : '';
  if (!curAirport && curDate === nextQuery.date && curDir === nextQuery.direction && curQ === (nextQuery.q ?? '')) {
    return;
  }
  void router.replace({ path: '/app/flights', query: nextQuery });
}

function refreshClock() {
  const prevToday = today.value;
  nowMs.value = Date.now();
  if (date.value === prevToday && date.value !== today.value && !filterText.value.trim()) {
    date.value = today.value;
    syncUrl();
  }
}

async function loadFlights(options?: { searchServer?: boolean }) {
  clearDebounce();
  const q = filterText.value.trim();
  const targetMode = mode.value;
  const targetDate = date.value;
  const useServerFilter = targetMode === 'all' && Boolean(q) && options?.searchServer !== false;
  const seq = ++requestSeq;

  loading.value = true;
  error.value = '';
  try {
    if (targetMode === 'all' && !useServerFilter) {
      const [arrRes, depRes] = await Promise.all([
        queryFlights({ date: targetDate, direction: 'arrival' }),
        queryFlights({ date: targetDate, direction: 'departure' }),
      ]);
      if (seq !== requestSeq) return;
      const merged = mergeFlightBoards([arrRes, depRes], targetDate);
      items.value = merged.flights;
      lastUpdatedAt.value = merged.lastUpdatedAt;
      stale.value = merged.stale;
      unavailableAirports.value = merged.unavailableAirports;
      serverFilteredQuery.value = '';
    } else {
      const res = await queryFlights({
        date: targetDate,
        direction: targetMode,
        q: useServerFilter ? q : undefined,
      });
      if (seq !== requestSeq) return;
      items.value = res.flights;
      lastUpdatedAt.value = res.lastUpdatedAt;
      stale.value = Boolean(res.stale);
      unavailableAirports.value = res.unavailableAirports ?? [];
      serverFilteredQuery.value = useServerFilter ? q : '';
    }
    visibleCount.value = PAGE_SIZE;
    loaded.value = true;
  } catch (e) {
    if (seq !== requestSeq) return;
    error.value = errorText(e);
  } finally {
    if (seq === requestSeq) {
      loading.value = false;
    }
  }
}

function selectDirection(dir: FlightQueryDirection) {
  const q = filterText.value.trim();
  if (mode.value === dir && loaded.value && !(dir === 'all' && q !== serverFilteredQuery.value)) {
    syncUrl();
    return;
  }
  mode.value = dir;
  syncUrl();
  // When switching to "全部" with an empty search box, load both full boards for instant client filtering.
  void loadFlights({ searchServer: dir === 'all' && Boolean(q) });
}

function selectDay(day: string) {
  if (!day) return;
  date.value = day;
  if (day !== today.value) windowMode.value = 'all';
  else windowMode.value = 'window';
  syncUrl();
  void loadFlights({ searchServer: mode.value === 'all' && Boolean(filterText.value.trim()) && Boolean(serverFilteredQuery.value) });
}

function toggleWindowMode() {
  windowMode.value = windowMode.value === 'window' ? 'all' : 'window';
  visibleCount.value = PAGE_SIZE;
}

function onSearchSubmit() {
  const q = filterText.value.trim();
  clearDebounce();
  syncUrl();
  if (mode.value === 'all' && serverFilteredQuery.value) {
    void loadFlights({ searchServer: Boolean(q) });
  } else {
    visibleCount.value = PAGE_SIZE;
  }
}

function onFilterInput() {
  visibleCount.value = PAGE_SIZE;
  const q = filterText.value.trim();

  if (serverFilteredQuery.value) {
    if (!q) {
      // Keep the user's selected direction (e.g. stay on "全部" instead of jumping back to "抵港").
      clearDebounce();
      syncUrl();
      void loadFlights({ searchServer: false });
      return;
    }
    if (q !== serverFilteredQuery.value && mode.value === 'all') {
      clearDebounce();
      searchPending.value = true;
      searchDebounceTimer = setTimeout(() => {
        searchPending.value = false;
        syncUrl();
        void loadFlights({ searchServer: true });
      }, SEARCH_DEBOUNCE_MS);
      return;
    }
  }

  clearDebounce();
  syncUrl();
}

function clearSearch() {
  clearDebounce();
  filterText.value = '';
  visibleCount.value = PAGE_SIZE;
  syncUrl();
  if (serverFilteredQuery.value) {
    // Preserve current direction; when in "全部", load merged full boards for fast local filtering.
    void loadFlights({ searchServer: false });
  }
}

function searchBothDirections() {
  mode.value = 'all';
  syncUrl();
  void loadFlights({ searchServer: Boolean(filterText.value.trim()) });
}

function onResume() {
  refreshClock();
  if (loaded.value) void loadFlights({ searchServer: Boolean(serverFilteredQuery.value) });
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') refreshClock();
}

onMounted(() => {
  void import('../i18n/convert').then((module) => {
    simplifyText.value = module.toSimplified;
  });
  void loadFlights({ searchServer: mode.value === 'all' && Boolean(initialQ) });
  window.addEventListener(APP_RESUME_EVENT, onResume);
  document.addEventListener('visibilitychange', onVisibilityChange);
});
onBeforeUnmount(() => {
  clearDebounce();
  window.removeEventListener(APP_RESUME_EVENT, onResume);
  document.removeEventListener('visibilitychange', onVisibilityChange);
});
</script>

<template>
  <div class="page flights-page">
    <PageBack :title="t('機場航班動態')" history>
      <button class="chip" type="button" :disabled="loading" @click="loadFlights({ searchServer: Boolean(serverFilteredQuery) })">
        {{ t('重新整理') }}
      </button>
    </PageBack>

    <section class="card flights-page__controls">
      <div class="chips flights-page__days">
        <button
          type="button"
          class="chip"
          :class="{ 'chip--on': date === today }"
          :aria-pressed="date === today"
          @click="selectDay(today)"
        >
          {{ t('今天') }}
        </button>
        <button
          type="button"
          class="chip"
          :class="{ 'chip--on': date === tomorrow }"
          :aria-pressed="date === tomorrow"
          @click="selectDay(tomorrow)"
        >
          {{ t('明天') }}
        </button>
        <label class="chip flights-page__date-chip" :class="{ 'chip--on': customDateSelected }">
          {{ customDateSelected ? date.slice(5).replace('-', '/') : t('其他日子') }}
          <input v-model="date" type="date" :min="minDate" :max="maxDate" :aria-label="t('航班日期')" @change="selectDay(date)" />
        </label>
      </div>

      <p v-if="!isToday" class="hint flights-page__date-note">
        {{ t('非當日僅提供香港機場（HKG）航班，澳門機場（MFM）僅提供今日實時。') }}
      </p>

      <div class="segment segment--block flights-page__dir" role="group" :aria-label="t('航班方向')">
        <button
          type="button"
          :aria-pressed="mode === 'arrival'"
          @click="selectDirection('arrival')"
        >
          {{ t('抵達') }}
        </button>
        <button
          type="button"
          :aria-pressed="mode === 'departure'"
          @click="selectDirection('departure')"
        >
          {{ t('出發') }}
        </button>
        <button
          type="button"
          :aria-pressed="mode === 'all'"
          @click="selectDirection('all')"
        >
          {{ t('全部') }}
        </button>
      </div>

      <form class="flights-page__search" @submit.prevent="onSearchSubmit">
        <input
          v-model="filterText"
          class="flights-page__input"
          :class="{ 'flights-page__input--has-clear': filterText.length > 0 }"
          type="text"
          maxlength="32"
          autocapitalize="characters"
          autocomplete="off"
          enterkeyhint="search"
          :placeholder="t('搜尋航班號、機場或城市（港澳）')"
          :aria-label="t('搜尋航班')"
          @input="onFilterInput"
        />
        <button
          v-if="filterText.length > 0"
          type="button"
          class="flights-page__clear"
          :aria-label="t('清除搜尋')"
          @click="clearSearch"
        >
          <AppIcon name="close" :size="16" />
        </button>
      </form>
    </section>

    <p v-if="error" class="notice error">{{ error }}</p>

    <section v-if="loaded || loading" class="card flights-page__list">
      <div class="flights-page__meta">
        <span class="flights-page__meta-text">
          <span>{{ metaCountLabel }}</span>
          <span v-if="updatedText" class="flights-page__meta-updated">{{ t(`更新於 ${updatedText}`) }}</span>
        </span>
        <button
          v-if="isWindowActive"
          type="button"
          class="flights-page__window-toggle"
          @click="toggleWindowMode"
        >
          {{ windowMode === 'window' ? t(`看全日 ${filteredFlights.length}`) : t('目前時段') }}
        </button>
      </div>

      <p v-if="unavailableNotice && loaded" class="flights-page__stale" role="status">
        {{ unavailableNotice }}
      </p>

      <p v-if="stale && loaded" class="flights-page__stale" role="status">
        {{ updatedText ? t(`機場接口暫時繁忙，以下為 ${updatedText} 快取資料`) : t('機場接口暫時繁忙，以下為稍早快取資料') }}
      </p>

      <div v-if="loading && !items.length" class="flights-page__skeletons" role="status" :aria-label="t('正在載入港澳機場航班資料')">
        <div v-for="n in 3" :key="n" class="flights-page__skel-row">
          <div class="flights-page__skel-top">
            <span class="skeleton" style="width: 34%; height: 22px" />
            <span class="skeleton" style="width: 24%; height: 22px" />
          </div>
          <span class="skeleton" style="width: 72%; height: 20px" />
          <div class="flights-page__skel-chips">
            <span class="skeleton" style="width: 28%; height: 26px" />
            <span class="skeleton" style="width: 30%; height: 26px" />
          </div>
        </div>
      </div>

      <div v-else-if="showWindowEmpty" class="flights-page__empty">
        <p class="flights-page__empty-text">{{ t('目前時段（前 2 至後 4 小時）暫無航班') }}</p>
        <div class="flights-page__empty-actions">
          <button type="button" class="chip chip--on" @click="windowMode = 'all'">
            {{ t(`查看全日 ${filteredFlights.length} 筆`) }}
          </button>
        </div>
      </div>

      <div v-else-if="loaded && !isBusy && displayedFlights.length === 0" class="flights-page__empty">
        <p class="flights-page__empty-text">{{ emptyMessage }}</p>
        <p class="hint flights-page__empty-hint">
          {{
            isToday
              ? t('目前顯示香港及澳門機場今日實時航班，可試查其他方向或相鄰日子。')
              : t('目前顯示香港機場航班（澳門機場僅提供今日實時），可試查其他方向或相鄰日子。')
          }}
        </p>
        <div class="flights-page__empty-actions">
          <button
            v-if="filterText.trim() && mode !== 'all'"
            type="button"
            class="chip chip--on"
            @click="selectDirection(oppositeDirection)"
          >
            {{ t(`改查${oppositeDirection === 'arrival' ? '抵達' : '出發'}`) }}
          </button>
          <button
            v-if="filterText.trim() && mode !== 'all'"
            type="button"
            class="chip"
            @click="searchBothDirections"
          >
            {{ t('抵達＋出發一起查') }}
          </button>
          <button
            v-for="adj in adjacentDates"
            :key="adj.date"
            type="button"
            class="chip"
            @click="selectDay(adj.date)"
          >
            {{ adj.date === today ? t(`${adj.label}（含澳門）`) : t(adj.label) }}
          </button>
          <button
            v-if="!isToday && !adjacentDates.some((adj) => adj.date === today)"
            type="button"
            class="chip"
            @click="selectDay(today)"
          >
            {{ t('查今天（含澳門）') }}
          </button>
          <button
            v-if="filterText.trim()"
            type="button"
            class="chip"
            @click="clearSearch"
          >
            {{ t('清除搜尋') }}
          </button>
        </div>
      </div>

      <div v-else class="flights-page__rows" :class="{ 'flights-page__rows--dim': showDimmedRows }">
        <FlightResultRow
          v-for="(item, idx) in visibleFlights"
          :key="`${item.airport}-${item.direction}-${item.date}-${item.flightNo}-${idx}`"
          :item="item"
          :query-date="date"
          :show-direction="mode === 'all'"
        />
        <button
          v-if="remainingCount > 0"
          type="button"
          class="button secondary flights-page__more"
          @click="visibleCount += PAGE_SIZE"
        >
          {{ t(`顯示更多（尚餘 ${remainingCount} 筆）`) }}
        </button>
      </div>
    </section>

    <p class="hint flights-page__footnote">
      {{ t('資料來源：香港國際機場（HKG）及澳門民航局（MFM，僅今日實時）開放數據，僅供參考。') }}
    </p>
  </div>
</template>

<style scoped>
.flights-page__controls {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
}
.flights-page__days {
  gap: var(--space-xs);
}
.flights-page__date-note {
  margin: -4px 0 0;
  font-size: 12px;
  color: var(--color-text-muted);
}
.flights-page__date-chip {
  position: relative;
  overflow: hidden;
}
.flights-page__date-chip input {
  position: absolute;
  inset: 0;
  opacity: 0;
  font-size: 16px;
  cursor: pointer;
}
.flights-page__search {
  position: relative;
  display: flex;
  align-items: center;
}
.flights-page__input {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  padding: 0 var(--space-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-input);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-body);
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}
.flights-page__input:focus,
.flights-page__input:focus-visible {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px rgba(31, 95, 214, 0.14);
}
.flights-page__input--has-clear {
  padding-right: 40px;
}
.flights-page__input::placeholder {
  color: var(--color-text-muted);
  font-size: var(--font-label);
}
.flights-page__clear {
  position: absolute;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
}
.flights-page__list {
  padding-top: var(--space-sm);
  padding-bottom: var(--space-sm);
}
.flights-page__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  padding: var(--space-xs) 0 var(--space-sm);
  border-bottom: 1px solid var(--color-divider);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  font-weight: 600;
}
.flights-page__meta-text {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px var(--space-sm);
  min-width: 0;
}
.flights-page__meta-updated {
  color: var(--color-text-muted);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.flights-page__stale {
  margin: var(--space-sm) 0 0;
  padding: 6px var(--space-md);
  border-radius: 10px;
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
}
.flights-page__window-toggle {
  flex: none;
  padding: 3px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface);
  color: var(--color-primary);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.flights-page__rows {
  transition: opacity 0.14s ease;
}
.flights-page__rows--dim {
  opacity: 0.55;
}
.flights-page__skeletons {
  display: flex;
  flex-direction: column;
}
.flights-page__skel-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  padding: var(--space-md) 0;
}
.flights-page__skel-row + .flights-page__skel-row {
  border-top: 1px solid var(--color-divider);
}
.flights-page__skel-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
}
.flights-page__skel-chips {
  display: flex;
  gap: 6px;
}
.flights-page__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-sm);
  margin: var(--space-lg) 0;
  text-align: center;
}
.flights-page__empty-text {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-label);
  font-weight: 600;
  line-height: 1.5;
}
.flights-page__empty-hint {
  margin: 0;
  line-height: 1.5;
}
.flights-page__empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-xs);
  margin-top: var(--space-xs);
}
.flights-page__more {
  margin: var(--space-md) 0 var(--space-xs);
}
.flights-page__footnote {
  margin: var(--space-md) var(--space-xs) 0;
  text-align: center;
}
</style>
