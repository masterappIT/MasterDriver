<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { errorText } from '../api';
import {
  adjacentFlightDates,
  formatFlightDateLabel,
  formatFlightUpdated,
  hkDateOffset,
  queryFlights,
  type FlightQueryResult,
} from '../flights';
import { t } from '../i18n';
import { APP_RESUME_EVENT } from '../native';
import AppIcon from './AppIcon.vue';
import FlightResultRow from './FlightResultRow.vue';

export interface TripFlightShortcut {
  flightNo: string;
  date: string;
  dayLabel: string;
}

const props = defineProps<{ tripFlights: TripFlightShortcut[] }>();

const nowMs = ref(Date.now());
const today = computed(() => hkDateOffset(0, nowMs.value));
const tomorrow = computed(() => hkDateOffset(1, nowMs.value));
const minDate = computed(() => hkDateOffset(-30, nowMs.value));
const maxDate = computed(() => hkDateOffset(14, nowMs.value));

const query = ref('');
const date = ref(today.value);
const loading = ref(false);
const error = ref('');
const result = ref<FlightQueryResult | null>(null);
const lastSearched = ref<{ q: string; date: string } | null>(null);
let requestSeq = 0;

const customDateSelected = computed(() => date.value !== today.value && date.value !== tomorrow.value);
const updatedText = computed(() => formatFlightUpdated(result.value?.lastUpdatedAt ?? null));
const emptyAdjacentDates = computed(() =>
  result.value ? adjacentFlightDates(result.value.date, today.value, minDate.value, maxDate.value) : [],
);
const emptyDateLabel = computed(() => (result.value ? formatFlightDateLabel(result.value.date, today.value) : ''));

const unavailableNotice = computed(() => {
  const missing = result.value?.unavailableAirports ?? [];
  if (!missing.length) return '';
  if (missing.includes('MFM') && !missing.includes('HKG')) {
    return t('澳門機場接口暫時繁忙，目前僅顯示香港機場航班');
  }
  if (missing.includes('HKG') && !missing.includes('MFM')) {
    return t('香港機場接口暫時繁忙，目前僅顯示澳門機場航班');
  }
  return '';
});

const sourceLabel = computed(() => {
  const current = result.value;
  if (!current) return '';
  const covered = current.airports ?? (current.airport === 'ALL' ? ['HKG', 'MFM'] : [current.airport]);
  const hasHkg = covered.includes('HKG');
  const hasMfm = covered.includes('MFM');
  if (hasHkg && hasMfm) return t('香港及澳門機場實時資料');
  if (hasMfm) return t('澳門民航局開放數據');
  if (current.date !== today.value) return t('香港機場實時資料（澳門僅今日實時）');
  return t('香港國際機場實時資料');
});

const fullBoardLink = computed(() => {
  const q = lastSearched.value?.q ?? query.value.trim();
  const d = lastSearched.value?.date ?? date.value;
  return {
    path: '/app/flights',
    query: {
      ...(q ? { q } : {}),
      ...(d ? { date: d } : {}),
    },
  };
});

function refreshClock() {
  const prevToday = today.value;
  nowMs.value = Date.now();
  // Follow the real Hong Kong day if the driver kept the app open past midnight.
  if (date.value === prevToday && !lastSearched.value) {
    date.value = today.value;
  }
}

async function runQuery(override?: { q?: string; date?: string }) {
  const q = (override?.q ?? query.value).trim();
  const d = override?.date ?? date.value;
  if (!q) {
    error.value = t('請輸入航班號或出發地／目的地');
    return;
  }
  const seq = ++requestSeq;
  query.value = q;
  date.value = d;
  loading.value = true;
  error.value = '';
  try {
    const res = await queryFlights({ date: d, direction: 'all', q, limit: 5 });
    if (seq !== requestSeq) return;
    result.value = res;
    lastSearched.value = { q, date: d };
  } catch (e) {
    if (seq !== requestSeq) return;
    result.value = null;
    error.value = errorText(e);
  } finally {
    if (seq === requestSeq) {
      loading.value = false;
    }
  }
}

function selectDay(day: string) {
  if (!day) return;
  date.value = day;
  if (lastSearched.value && query.value.trim()) {
    void runQuery();
  }
}

function clearResult() {
  requestSeq += 1;
  loading.value = false;
  query.value = '';
  error.value = '';
  result.value = null;
  lastSearched.value = null;
}

function clearInputOnly() {
  query.value = '';
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') refreshClock();
}

onMounted(() => {
  window.addEventListener(APP_RESUME_EVENT, refreshClock);
  document.addEventListener('visibilitychange', onVisibilityChange);
});
onBeforeUnmount(() => {
  window.removeEventListener(APP_RESUME_EVENT, refreshClock);
  document.removeEventListener('visibilitychange', onVisibilityChange);
});
</script>

<template>
  <section class="card home-flight">
    <div class="home-flight__head">
      <div class="home-flight__title">
        <AppIcon name="flight" :size="18" class="home-flight__icon" />
        <h2>{{ t('機場航班查詢') }}</h2>
      </div>
      <RouterLink :to="fullBoardLink" class="home-flight__all">{{ t('當日全部') }}</RouterLink>
    </div>

    <div v-if="props.tripFlights.length" class="chips home-flight__trips">
      <button
        v-for="item in props.tripFlights"
        :key="`${item.date}-${item.flightNo}`"
        type="button"
        class="chip home-flight__trip-chip"
        :class="{ 'chip--on': lastSearched?.q === item.flightNo && lastSearched?.date === item.date }"
        @click="runQuery({ q: item.flightNo, date: item.date })"
      >
        {{ item.flightNo }} · {{ t(item.dayLabel) }}
      </button>
    </div>

    <form class="home-flight__form" @submit.prevent="runQuery()">
      <div class="home-flight__input-wrap">
        <input
          v-model="query"
          class="home-flight__input"
          :class="{ 'home-flight__input--has-clear': query.length > 0 }"
          type="text"
          maxlength="24"
          autocapitalize="characters"
          autocomplete="off"
          enterkeyhint="search"
          :placeholder="t('輸入航班號，例 CX123、NX632')"
          :aria-label="t('航班號')"
        />
        <button
          v-if="query.length > 0"
          type="button"
          class="home-flight__input-clear"
          :aria-label="t('清除搜尋')"
          @click="clearInputOnly"
        >
          <AppIcon name="close" :size="16" />
        </button>
      </div>
      <button class="button home-flight__submit" type="submit" :disabled="loading">
        {{ loading ? t('查詢中') : t('查詢') }}
      </button>
    </form>

    <div class="chips home-flight__days">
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
      <label class="chip home-flight__date-chip" :class="{ 'chip--on': customDateSelected }">
        {{ customDateSelected ? date.slice(5).replace('-', '/') : t('其他日子') }}
        <input v-model="date" type="date" :min="minDate" :max="maxDate" :aria-label="t('航班日期')" @change="selectDay(date)" />
      </label>
      <button v-if="result || error" type="button" class="chip" @click="clearResult">{{ t('清除') }}</button>
    </div>

    <p v-if="error" class="notice error home-flight__notice">{{ error }}</p>

    <div v-else-if="loading && !result" class="home-flight__results" role="status" :aria-label="t('查詢中')">
      <div v-for="n in 2" :key="n" class="home-flight__skel-row">
        <div class="home-flight__skel-top">
          <span class="skeleton" style="width: 34%; height: 20px" />
          <span class="skeleton" style="width: 24%; height: 20px" />
        </div>
        <span class="skeleton" style="width: 72%; height: 18px" />
        <div class="home-flight__skel-chips">
          <span class="skeleton" style="width: 28%; height: 24px" />
          <span class="skeleton" style="width: 28%; height: 24px" />
        </div>
      </div>
    </div>

    <div v-else-if="result" class="home-flight__results" :class="{ 'home-flight__results--dim': loading }">
      <p v-if="unavailableNotice" class="home-flight__stale" role="status">
        {{ unavailableNotice }}
      </p>
      <p v-if="result.stale" class="home-flight__stale" role="status">
        {{ updatedText ? t(`機場接口暫時繁忙，以下為 ${updatedText} 快取資料`) : t('機場接口暫時繁忙，以下為稍早快取資料') }}
      </p>
      <template v-if="result.flights.length">
        <FlightResultRow
          v-for="(item, idx) in result.flights"
          :key="`${item.airport}-${item.direction}-${item.date}-${item.flightNo}-${idx}`"
          :item="item"
          :query-date="result.date"
        />
        <RouterLink v-if="result.total > result.flights.length" :to="fullBoardLink" class="home-flight__more">
          {{ t(`查看全部 ${result.total} 筆結果`) }}
        </RouterLink>
      </template>
      <div v-else class="home-flight__empty">
        <p class="home-flight__empty-text">
          {{
            result.date === today
              ? t(`${emptyDateLabel}找不到「${result.query}」的港澳機場航班，可試查相鄰日子。`)
              : t(`${emptyDateLabel}找不到「${result.query}」的香港機場航班（澳門僅提供今日實時），可試查相鄰日子。`)
          }}
        </p>
        <div v-if="emptyAdjacentDates.length" class="home-flight__empty-actions">
          <button
            v-for="adj in emptyAdjacentDates"
            :key="adj.date"
            type="button"
            class="chip"
            @click="runQuery({ q: result.query, date: adj.date })"
          >
            {{ t(adj.label) }}
          </button>
        </div>
      </div>

      <div class="home-flight__meta">
        <span>
          {{ sourceLabel }}<template v-if="updatedText"> · {{ t(`更新於 ${updatedText}`) }}</template>
        </span>
        <button type="button" class="home-flight__refresh" :disabled="loading" @click="runQuery()">
          {{ t('重新整理') }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.home-flight {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
}
.home-flight__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
}
.home-flight__title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.home-flight__icon {
  color: var(--color-primary);
}
.home-flight__title h2 {
  margin: 0;
  font-size: var(--font-body);
  font-weight: 700;
}
.home-flight__all {
  flex: none;
  color: var(--color-primary);
  font-size: var(--font-caption);
  font-weight: 600;
  white-space: nowrap;
}
.home-flight__trips {
  gap: var(--space-xs);
}
.home-flight__trip-chip {
  font-variant-numeric: tabular-nums;
}
.home-flight__form {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
}
.home-flight__input-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
}
.home-flight__input {
  width: 100%;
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
.home-flight__input:focus,
.home-flight__input:focus-visible {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px rgba(31, 95, 214, 0.14);
}
.home-flight__input--has-clear {
  padding-right: 40px;
}
.home-flight__input::placeholder {
  color: var(--color-text-muted);
  font-size: var(--font-label);
}
.home-flight__input-clear {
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
.home-flight__submit {
  flex: none;
  min-width: 78px;
  min-height: 44px;
  padding: 0 var(--space-lg);
  width: auto;
  font-size: var(--font-label);
}
.home-flight__days {
  gap: var(--space-xs);
}
.home-flight__date-chip {
  position: relative;
  overflow: hidden;
}
.home-flight__date-chip input {
  position: absolute;
  inset: 0;
  opacity: 0;
  font-size: 16px;
  cursor: pointer;
}
.home-flight__notice {
  margin: var(--space-xs) 0 0;
}
.home-flight__results {
  margin-top: var(--space-xs);
  border-top: 1px solid var(--color-divider);
  transition: opacity 0.14s ease;
}
.home-flight__results--dim {
  opacity: 0.55;
}
.home-flight__stale {
  margin: var(--space-sm) 0 0;
  padding: 6px var(--space-md);
  border-radius: 10px;
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
}
.home-flight__skel-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  padding: var(--space-md) 0;
}
.home-flight__skel-row + .home-flight__skel-row {
  border-top: 1px solid var(--color-divider);
}
.home-flight__skel-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
}
.home-flight__skel-chips {
  display: flex;
  gap: 6px;
}
.home-flight__empty {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  margin: var(--space-md) 0 var(--space-xs);
}
.home-flight__empty-text {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-label);
  line-height: 1.5;
}
.home-flight__empty-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
}
.home-flight__more {
  display: block;
  padding: var(--space-sm) 0;
  border-top: 1px solid var(--color-divider);
  text-align: center;
  font-size: var(--font-label);
  font-weight: 600;
}
.home-flight__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  margin-top: var(--space-xs);
  padding-top: var(--space-sm);
  border-top: 1px solid var(--color-divider);
  color: var(--color-text-muted);
  font-size: 12px;
}
.home-flight__refresh {
  flex: none;
  padding: 0;
  border: none;
  background: none;
  color: var(--color-primary);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.home-flight__refresh:disabled {
  opacity: 0.5;
}
</style>
