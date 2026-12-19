<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { errorText } from '../api';
import FlightResultRow from '../components/FlightResultRow.vue';
import PageBack from '../components/PageBack.vue';
import {
  formatFlightUpdated,
  hkDateOffset,
  matchesFlightFilter,
  queryHkgFlights,
  type FlightDirection,
  type FlightItem,
  type FlightQueryDirection,
} from '../flights';
import { t } from '../i18n';
import { APP_RESUME_EVENT } from '../native';

const PAGE_SIZE = 40;
const route = useRoute();

const today = hkDateOffset(0);
const tomorrow = hkDateOffset(1);
const minDate = hkDateOffset(-30);
const maxDate = hkDateOffset(14);

const initialDate =
  typeof route.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(route.query.date)
    ? route.query.date
    : today;
const initialQ = typeof route.query.q === 'string' ? route.query.q.trim() : '';
const initialDirParam = typeof route.query.direction === 'string' ? route.query.direction : '';
const initialMode: FlightQueryDirection =
  initialDirParam === 'arrival' || initialDirParam === 'departure'
    ? initialDirParam
    : initialQ
      ? 'all'
      : 'arrival';

const date = ref(initialDate);
const filterText = ref(initialQ);
const mode = ref<FlightQueryDirection>(initialMode);
const loading = ref(false);
const error = ref('');
const items = ref<FlightItem[]>([]);
const lastUpdatedAt = ref<string | null>(null);
const loaded = ref(false);
const visibleCount = ref(PAGE_SIZE);
/** Whether the currently loaded dataset came from a server-filtered `q` query instead of a full board. */
const serverFilteredQuery = ref('');

const customDateSelected = computed(() => date.value !== today && date.value !== tomorrow);
const updatedText = computed(() => formatFlightUpdated(lastUpdatedAt.value));

const filteredFlights = computed(() => {
  const q = filterText.value.trim();
  if (!q) return items.value;
  return items.value.filter((item) => matchesFlightFilter(item, q));
});

const visibleFlights = computed(() => filteredFlights.value.slice(0, visibleCount.value));
const remainingCount = computed(() => Math.max(0, filteredFlights.value.length - visibleFlights.value.length));

async function loadFlights(options?: { searchServer?: boolean }) {
  const q = filterText.value.trim();
  const useServerFilter = Boolean(options?.searchServer && q) || (mode.value === 'all' && Boolean(q));
  loading.value = true;
  error.value = '';
  try {
    const res = await queryHkgFlights({
      date: date.value,
      direction: useServerFilter ? 'all' : mode.value === 'all' ? 'arrival' : mode.value,
      q: useServerFilter ? q : undefined,
    });
    items.value = res.flights;
    lastUpdatedAt.value = res.lastUpdatedAt;
    serverFilteredQuery.value = useServerFilter ? q : '';
    visibleCount.value = PAGE_SIZE;
    loaded.value = true;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    loading.value = false;
  }
}

function selectDirection(dir: FlightDirection) {
  if (mode.value === dir && !serverFilteredQuery.value && loaded.value) return;
  mode.value = dir;
  void loadFlights({ searchServer: false });
}

function selectDay(day: string) {
  date.value = day;
  void loadFlights({ searchServer: mode.value === 'all' && Boolean(filterText.value.trim()) });
}

function onSearchSubmit() {
  const q = filterText.value.trim();
  if (mode.value === 'all' || serverFilteredQuery.value) {
    if (!q) {
      mode.value = 'arrival';
      void loadFlights({ searchServer: false });
    } else {
      void loadFlights({ searchServer: true });
    }
  } else {
    visibleCount.value = PAGE_SIZE;
  }
}

function onFilterInput() {
  visibleCount.value = PAGE_SIZE;
  // If previously narrowed by a server-side dual-direction search and user clears the input, load the full board.
  if (!filterText.value.trim() && serverFilteredQuery.value) {
    mode.value = 'arrival';
    void loadFlights({ searchServer: false });
  }
}

function searchBothDirections() {
  const q = filterText.value.trim();
  if (!q) return;
  mode.value = 'all';
  void loadFlights({ searchServer: true });
}

function onResume() {
  if (loaded.value) void loadFlights({ searchServer: Boolean(serverFilteredQuery.value) });
}

onMounted(() => {
  void loadFlights({ searchServer: mode.value === 'all' && Boolean(initialQ) });
  window.addEventListener(APP_RESUME_EVENT, onResume);
});
onBeforeUnmount(() => {
  window.removeEventListener(APP_RESUME_EVENT, onResume);
});
</script>

<template>
  <div class="page flights-page">
    <PageBack :title="t('香港機場航班')" history>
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

      <div class="segment segment--block flights-page__dir" role="group" :aria-label="t('航班方向')">
        <button
          type="button"
          :aria-pressed="mode === 'arrival'"
          @click="selectDirection('arrival')"
        >
          {{ t('抵港') }}
        </button>
        <button
          type="button"
          :aria-pressed="mode === 'departure'"
          @click="selectDirection('departure')"
        >
          {{ t('離港') }}
        </button>
      </div>

      <form class="flights-page__search" @submit.prevent="onSearchSubmit">
        <input
          v-model="filterText"
          class="flights-page__input"
          type="text"
          maxlength="32"
          autocapitalize="characters"
          autocomplete="off"
          enterkeyhint="search"
          :placeholder="t('搜尋航班號、機場代碼或城市')"
          :aria-label="t('搜尋航班')"
          @input="onFilterInput"
        />
        <button
          v-if="filterText.trim() && mode !== 'all'"
          type="button"
          class="chip flights-page__both"
          :disabled="loading"
          @click="searchBothDirections"
        >
          {{ t('雙向') }}
        </button>
      </form>
    </section>

    <p v-if="error" class="notice error">{{ error }}</p>

    <section v-if="loaded || loading" class="card flights-page__list">
      <div class="flights-page__meta">
        <span>
          <template v-if="mode === 'all'">{{ t(`抵港／離港搜尋 · ${filteredFlights.length} 筆`) }}</template>
          <template v-else>{{ t(`${mode === 'arrival' ? '抵港' : '離港'} · ${filteredFlights.length} 筆`) }}</template>
        </span>
        <span v-if="updatedText">{{ t(`更新於 ${updatedText}`) }}</span>
      </div>

      <p v-if="loading && !items.length" class="flights-page__empty">{{ t('正在載入香港國際機場航班資料') }}</p>
      <p v-else-if="loaded && filteredFlights.length === 0" class="flights-page__empty">
        {{ t('找不到符合的航班。目前僅支援香港國際機場（HKG）起降航班，請確認日期與航班號。') }}
      </p>
      <template v-else>
        <FlightResultRow
          v-for="(item, idx) in visibleFlights"
          :key="`${item.direction}-${item.date}-${item.flightNo}-${idx}`"
          :item="item"
          :query-date="date"
        />
        <button
          v-if="remainingCount > 0"
          type="button"
          class="button secondary flights-page__more"
          @click="visibleCount += PAGE_SIZE"
        >
          {{ t(`顯示更多（尚餘 ${remainingCount} 筆）`) }}
        </button>
      </template>
    </section>

    <p class="hint flights-page__footnote">{{ t('資料來源：香港國際機場實時航班資訊（HKG），僅供參考。') }}</p>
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
  display: flex;
  align-items: center;
  gap: var(--space-sm);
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
}
.flights-page__input::placeholder {
  color: var(--color-text-muted);
  font-size: var(--font-label);
}
.flights-page__both {
  flex: none;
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
.flights-page__empty {
  margin: var(--space-lg) 0;
  color: var(--color-text-secondary);
  font-size: var(--font-label);
  line-height: 1.6;
  text-align: center;
}
.flights-page__more {
  margin: var(--space-md) 0 var(--space-xs);
}
.flights-page__footnote {
  margin: var(--space-md) var(--space-xs) 0;
  text-align: center;
}
</style>
