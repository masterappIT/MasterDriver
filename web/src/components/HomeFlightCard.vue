<script setup lang="ts">
import { computed, ref } from 'vue';
import { errorText } from '../api';
import { formatFlightUpdated, hkDateOffset, queryHkgFlights, type FlightQueryResult } from '../flights';
import { t } from '../i18n';
import AppIcon from './AppIcon.vue';
import FlightResultRow from './FlightResultRow.vue';

export interface TripFlightShortcut {
  flightNo: string;
  date: string;
  dayLabel: string;
}

const props = defineProps<{ tripFlights: TripFlightShortcut[] }>();

const today = hkDateOffset(0);
const tomorrow = hkDateOffset(1);
const minDate = hkDateOffset(-30);
const maxDate = hkDateOffset(14);

const query = ref('');
const date = ref(today);
const loading = ref(false);
const error = ref('');
const result = ref<FlightQueryResult | null>(null);
const lastSearched = ref<{ q: string; date: string } | null>(null);

const customDateSelected = computed(() => date.value !== today && date.value !== tomorrow);
const updatedText = computed(() => formatFlightUpdated(result.value?.lastUpdatedAt ?? null));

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

async function runQuery(override?: { q?: string; date?: string }) {
  const q = (override?.q ?? query.value).trim();
  const d = override?.date ?? date.value;
  if (!q) {
    error.value = t('請輸入航班號或出發地／目的地');
    return;
  }
  query.value = q;
  date.value = d;
  loading.value = true;
  error.value = '';
  try {
    result.value = await queryHkgFlights({ date: d, direction: 'all', q, limit: 5 });
    lastSearched.value = { q, date: d };
  } catch (e) {
    result.value = null;
    error.value = errorText(e);
  } finally {
    loading.value = false;
  }
}

function selectDay(day: string) {
  date.value = day;
  if (lastSearched.value && query.value.trim()) {
    void runQuery();
  }
}

function clearResult() {
  query.value = '';
  error.value = '';
  result.value = null;
  lastSearched.value = null;
}
</script>

<template>
  <section class="card home-flight">
    <div class="home-flight__head">
      <div class="home-flight__title">
        <AppIcon name="flight" :size="18" class="home-flight__icon" />
        <h2>{{ t('香港機場航班查詢') }}</h2>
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
      <input
        v-model="query"
        class="home-flight__input"
        type="text"
        maxlength="24"
        autocapitalize="characters"
        autocomplete="off"
        enterkeyhint="search"
        :placeholder="t('輸入航班號，例 CX123')"
        :aria-label="t('航班號')"
      />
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

    <div v-else-if="result" class="home-flight__results">
      <template v-if="result.flights.length">
        <FlightResultRow
          v-for="(item, idx) in result.flights"
          :key="`${item.direction}-${item.date}-${item.flightNo}-${idx}`"
          :item="item"
          :query-date="result.date"
        />
        <RouterLink v-if="result.total > result.flights.length" :to="fullBoardLink" class="home-flight__more">
          {{ t(`查看全部 ${result.total} 筆結果`) }}
        </RouterLink>
      </template>
      <p v-else class="home-flight__empty">
        {{ t('找不到符合的航班。目前僅支援香港國際機場（HKG）起降航班，請確認日期與航班號。') }}
      </p>

      <div class="home-flight__meta">
        <span>
          {{ t('香港國際機場實時資料') }}<template v-if="updatedText"> · {{ t(`更新於 ${updatedText}`) }}</template>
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
.home-flight__input {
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
}
.home-flight__input::placeholder {
  color: var(--color-text-muted);
  font-size: var(--font-label);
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
}
.home-flight__empty {
  margin: var(--space-md) 0 var(--space-xs);
  color: var(--color-text-secondary);
  font-size: var(--font-label);
  line-height: 1.5;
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
