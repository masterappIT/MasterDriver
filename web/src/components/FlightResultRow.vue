<script setup lang="ts">
import { computed } from 'vue';
import { formatFlightDetails, formatFlightRoute, type FlightItem } from '../flights';
import { t } from '../i18n';

const props = defineProps<{ item: FlightItem; queryDate: string }>();

const route = computed(() => formatFlightRoute(props.item));
const details = computed(() => formatFlightDetails(props.item));
const crossDayLabel = computed(() => (props.item.date !== props.queryDate ? props.item.date.slice(5).replace('-', '/') : ''));
</script>

<template>
  <article class="flight-row">
    <div class="flight-row__top">
      <div class="flight-row__identity">
        <strong class="flight-row__no">{{ item.flightNo }}</strong>
        <span class="flight-row__dir">{{ t(item.direction === 'arrival' ? '抵港' : '離港') }}</span>
      </div>
      <span class="flight-row__status" :class="`flight-row__status--${item.statusTone}`">{{ t(item.status) }}</span>
    </div>

    <div class="flight-row__route-line">
      <strong class="flight-row__time">
        <span v-if="crossDayLabel" class="flight-row__day">{{ crossDayLabel }}</span>
        {{ item.time }}
      </strong>
      <span class="flight-row__route">{{ t(route) }}</span>
    </div>

    <p v-if="details" class="flight-row__details">{{ t(details) }}</p>
    <p v-if="item.codeshares.length" class="flight-row__codeshare">
      {{ t(`共享航班：${item.codeshares.join('、')}`) }}
    </p>
  </article>
</template>

<style scoped>
.flight-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  padding: var(--space-md) 0;
}
.flight-row + .flight-row {
  border-top: 1px solid var(--color-divider);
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
  gap: var(--space-xs);
  min-width: 0;
}
.flight-row__no {
  font-size: var(--font-body-large);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.flight-row__dir {
  flex: none;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background: var(--color-tint);
  color: var(--color-primary-dark);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.flight-row__status {
  flex: none;
  max-width: 58%;
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  font-size: var(--font-caption);
  font-weight: 600;
  text-align: right;
  overflow-wrap: anywhere;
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
.flight-row__route-line {
  display: flex;
  align-items: baseline;
  gap: var(--space-sm);
  min-width: 0;
}
.flight-row__time {
  flex: none;
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  font-variant-numeric: tabular-nums;
  color: var(--color-text);
}
.flight-row__day {
  padding: 1px 5px;
  border-radius: 6px;
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: 12px;
  font-weight: 700;
}
.flight-row__route {
  min-width: 0;
  color: var(--color-text);
  font-size: var(--font-label);
  overflow-wrap: anywhere;
}
.flight-row__details {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  font-weight: 600;
  overflow-wrap: anywhere;
}
.flight-row__codeshare {
  margin: 0;
  color: var(--color-text-muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}
</style>
