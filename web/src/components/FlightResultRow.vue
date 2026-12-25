<script setup lang="ts">
import { computed } from 'vue';
import { copyText } from '../device';
import {
  effectiveFlightStatusTone,
  flightDetailChips,
  flightRouteParts,
  flightScheduleDelta,
  formatFlightShareText,
  type FlightItem,
} from '../flights';
import { t } from '../i18n';
import { hapticSuccess } from '../native';
import { toast } from '../toast';
import AppIcon from './AppIcon.vue';

const props = withDefaults(
  defineProps<{ item: FlightItem; queryDate: string; showDirection?: boolean }>(),
  { showDirection: true },
);

const routeParts = computed(() => flightRouteParts(props.item));
const detailChips = computed(() => flightDetailChips(props.item));
const statusTone = computed(() => effectiveFlightStatusTone(props.item));
const scheduleDelta = computed(() => flightScheduleDelta(props.item));
const crossDayLabel = computed(() => (props.item.date !== props.queryDate ? props.item.date.slice(5).replace('-', '/') : ''));
const isCancelled = computed(() => statusTone.value === 'cancelled');

async function copyStatus() {
  const ok = await copyText(t(formatFlightShareText(props.item, props.queryDate)));
  if (ok) {
    hapticSuccess();
    toast('已複製航班動態');
  } else {
    toast('複製失敗，請長按文字自行複製');
  }
}
</script>

<template>
  <article class="flight-row" :class="{ 'flight-row--cancelled': isCancelled }">
    <div class="flight-row__top">
      <div class="flight-row__identity">
        <strong class="flight-row__no">{{ item.flightNo }}</strong>
        <span v-if="props.showDirection" class="flight-row__dir" :class="`flight-row__dir--${item.direction}`">
          {{ t(item.airport === 'MFM' ? (item.direction === 'arrival' ? '抵澳' : '離澳') : item.direction === 'arrival' ? '抵港' : '離港') }}
        </span>
        <span
          v-else
          class="flight-row__airport"
          :class="item.airport === 'MFM' ? 'flight-row__airport--mfm' : 'flight-row__airport--hkg'"
        >
          {{ t(item.airport === 'MFM' ? '澳門' : '香港') }}
        </span>
      </div>
      <span class="flight-row__status" :class="`flight-row__status--${statusTone}`">
        <span class="flight-row__status-dot" aria-hidden="true" />
        <span>{{ t(item.status) }}</span>
      </span>
    </div>

    <div class="flight-row__main">
      <div class="flight-row__time-group">
        <strong class="flight-row__time" :class="{ 'flight-row__time--cancelled': isCancelled }">
          <span v-if="crossDayLabel" class="flight-row__day">{{ crossDayLabel }}</span>
          {{ item.time }}
        </strong>
        <span
          v-if="scheduleDelta && !isCancelled"
          class="flight-row__delta"
          :class="`flight-row__delta--${scheduleDelta.kind}`"
        >
          {{ t(scheduleDelta.label) }}
        </span>
      </div>
      <span class="flight-row__route">
        <span>{{ t(routeParts.from) }}</span>
        <AppIcon name="arrowRight" :size="14" class="flight-row__arrow" />
        <span>{{ t(routeParts.to) }}</span>
      </span>
    </div>

    <div v-if="detailChips.length" class="flight-row__chips">
      <span
        v-for="chip in detailChips"
        :key="chip.label"
        class="flight-row__chip"
        :class="`flight-row__chip--${chip.tone}`"
      >
        <span class="flight-row__chip-label">{{ t(chip.label) }}</span>
        <strong class="flight-row__chip-value">{{ chip.value }}</strong>
      </span>
    </div>

    <div class="flight-row__foot">
      <p v-if="item.codeshares.length" class="flight-row__codeshare">
        {{ t(`共享航班：${item.codeshares.join('、')}`) }}
      </p>
      <button type="button" class="flight-row__copy pressable" @click="copyStatus">
        <AppIcon name="copy" :size="13" />
        <span>{{ t('複製動態') }}</span>
      </button>
    </div>
  </article>
</template>

<style scoped>
.flight-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  padding: var(--space-md) 0;
}
.flight-row + .flight-row {
  border-top: 1px solid var(--color-divider);
}
.flight-row--cancelled {
  opacity: 0.72;
}
.flight-row__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
}
.flight-row__identity {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.flight-row__no {
  font-size: 18px;
  font-weight: 800;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.flight-row__dir {
  flex: none;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
.flight-row__dir--arrival {
  background: var(--color-teal-tint);
  color: var(--color-teal-ink);
}
.flight-row__dir--departure {
  background: var(--color-tint);
  color: var(--color-primary-dark);
}
.flight-row__airport {
  flex: none;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
.flight-row__airport--hkg {
  background: var(--color-tint);
  color: var(--color-primary-dark);
}
.flight-row__airport--mfm {
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
}
.flight-row__status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: 0 1 auto;
  max-width: 60%;
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  font-size: var(--font-caption);
  font-weight: 700;
  line-height: 1.3;
  text-align: right;
  overflow-wrap: anywhere;
}
.flight-row__status-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.flight-row__status--arrived {
  background: var(--color-teal-tint);
  color: var(--color-teal-ink);
}
.flight-row__status--scheduled {
  background: var(--color-tint);
  color: var(--color-primary-dark);
}
.flight-row__status--delayed {
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
}
.flight-row__status--cancelled {
  background: var(--color-error-tint);
  color: var(--color-error);
}
.flight-row__status--neutral {
  background: rgba(143, 157, 176, 0.16);
  color: var(--color-text-secondary);
}
.flight-row__main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px var(--space-sm);
  min-width: 0;
}
.flight-row__time-group {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.flight-row__time {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 20px;
  font-weight: 800;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  color: var(--color-text);
}
.flight-row__time--cancelled {
  color: var(--color-text-secondary);
  text-decoration: line-through;
}
.flight-row__day {
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: 12px;
  font-weight: 700;
  text-decoration: none;
}
.flight-row__delta {
  padding: 1px 6px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.35;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.flight-row__delta--late {
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
}
.flight-row__delta--early {
  background: var(--color-teal-tint);
  color: var(--color-teal-ink);
}
.flight-row__route {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-width: 0;
  color: var(--color-text);
  font-size: var(--font-label);
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.flight-row__arrow {
  color: var(--color-text-muted);
}
.flight-row__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.flight-row__chip {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: 10px;
  font-variant-numeric: tabular-nums;
}
.flight-row__chip-label {
  font-size: 12px;
  font-weight: 600;
}
.flight-row__chip-value {
  font-size: 14px;
  font-weight: 800;
}
.flight-row__chip--gold {
  background: var(--color-gold-tint);
  border-color: rgba(230, 162, 6, 0.28);
  color: var(--color-gold-ink);
}
.flight-row__chip--blue {
  background: var(--color-tint);
  border-color: rgba(31, 95, 214, 0.2);
  color: var(--color-primary-dark);
}
.flight-row__chip--neutral {
  background: rgba(237, 242, 247, 0.85);
  border-color: var(--color-divider);
  color: var(--color-text-secondary);
}
.flight-row__chip--neutral .flight-row__chip-value {
  color: var(--color-text);
}
.flight-row__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
}
.flight-row__codeshare {
  min-width: 0;
  margin: 0;
  color: var(--color-text-muted);
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.flight-row__copy {
  flex: none;
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 2px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
</style>
