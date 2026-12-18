<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  clampLocalDateTime,
  formatLocalDateTime,
  formatTriggerDisplay,
  hkDateStr,
  parseLocalDateTime,
  quickDateOptions,
  snapToFiveMinutes,
} from '../datetime-sheet';
import { activeLocale, t } from '../i18n';
import AppIcon from './AppIcon.vue';

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

const props = withDefaults(
  defineProps<{
    modelValue: string;
    label?: string;
    min?: string;
    max?: string;
    required?: boolean;
    placeholder?: string;
    id?: string;
  }>(),
  { label: '', min: undefined, max: undefined, required: false, placeholder: '請選擇時間', id: undefined },
);
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const open = ref(false);
const draftDate = ref('');
const draftHour = ref('09');
const draftMinute = ref('30');
const clampedNotice = ref(false);
let skipNextNoticeClear = false;

const minDate = computed(() => (props.min && props.min.length >= 10 ? props.min.slice(0, 10) : undefined));
const maxDate = computed(() => (props.max && props.max.length >= 10 ? props.max.slice(0, 10) : undefined));
const quickDays = computed(() => quickDateOptions(Date.now(), props.min, props.max));
const displayText = computed(() => formatTriggerDisplay(props.modelValue, activeLocale()));

function openSheet() {
  clampedNotice.value = false;
  const fallback = props.min && parseLocalDateTime(props.min) ? props.min : formatLocalDateTime(hkDateStr(Date.now(), 1), '09', '30');
  const initial = parseLocalDateTime(props.modelValue) ? props.modelValue : fallback;
  const snapped = snapToFiveMinutes(initial, props.min, props.max);
  const parsed = parseLocalDateTime(snapped) ?? parseLocalDateTime(fallback)!;
  draftDate.value = parsed.date;
  draftHour.value = parsed.hour;
  draftMinute.value = parsed.minute;
  open.value = true;
}

function closeSheet() {
  open.value = false;
  clampedNotice.value = false;
}

function confirmSelection() {
  const raw = formatLocalDateTime(draftDate.value, draftHour.value, draftMinute.value);
  const clamped = clampLocalDateTime(raw, props.min, props.max);
  if (clamped !== raw) {
    const p = parseLocalDateTime(clamped);
    if (p) {
      skipNextNoticeClear = true;
      draftDate.value = p.date;
      draftHour.value = p.hour;
      draftMinute.value = p.minute;
    }
    clampedNotice.value = true;
    emit('update:modelValue', clamped);
    return;
  }
  emit('update:modelValue', clamped);
  open.value = false;
}

watch([draftDate, draftHour, draftMinute], () => {
  if (skipNextNoticeClear) {
    skipNextNoticeClear = false;
    return;
  }
  if (clampedNotice.value) clampedNotice.value = false;
});

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) closeSheet();
}

watch(open, (isOpen) => {
  if (typeof window === 'undefined') return;
  if (isOpen) window.addEventListener('keydown', onKey);
  else window.removeEventListener('keydown', onKey);
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div class="dt-field">
    <span v-if="label" class="dt-field__label">{{ t(label) }}</span>
    <button
      :id="id"
      type="button"
      class="dt-trigger pressable"
      :aria-expanded="open"
      :aria-label="label ? `${t(label)} ${displayText || t(placeholder)}` : displayText || t(placeholder)"
      @click="openSheet"
    >
      <span class="dt-trigger__lead">
        <AppIcon name="event" :size="18" class="dt-trigger__icon" />
        <span :class="displayText ? 'dt-trigger__value' : 'dt-trigger__placeholder'">
          {{ displayText || t(placeholder) }}
        </span>
      </span>
      <AppIcon name="chevron" :size="18" class="dt-trigger__arrow" />
    </button>

    <Teleport to="body">
      <div v-if="open" class="dt-overlay" role="dialog" aria-modal="true" :aria-label="t('選擇上車時間')" @click.self="closeSheet">
        <div class="dt-sheet">
          <div class="dt-sheet__handle" aria-hidden="true" />
          <div class="dt-sheet__head">
            <strong>{{ t('選擇上車時間') }}</strong>
            <button type="button" class="dt-sheet__close pressable" :aria-label="t('關閉')" @click="closeSheet">
              <AppIcon name="close" :size="20" />
            </button>
          </div>

          <div class="dt-sheet__body">
            <div class="dt-group">
              <span class="dt-group__label">{{ t('日期') }}</span>
              <div class="dt-quick-days">
                <button
                  v-for="day in quickDays"
                  :key="day.date"
                  type="button"
                  class="dt-pill pressable"
                  :class="{ 'dt-pill--on': draftDate === day.date }"
                  :disabled="day.disabled"
                  @click="draftDate = day.date"
                >
                  <span>{{ t(day.label) }}</span>
                  <small>{{ day.shortDate }}</small>
                </button>
              </div>
              <label class="dt-other-date">
                <span>{{ t('其他日期') }}</span>
                <input v-model="draftDate" type="date" :min="minDate" :max="maxDate" />
              </label>
            </div>

            <div class="dt-group">
              <span class="dt-group__label">{{ t('小時') }}</span>
              <div class="dt-grid-hours">
                <button
                  v-for="h in HOURS"
                  :key="h"
                  type="button"
                  class="dt-pill dt-pill--num pressable"
                  :class="{ 'dt-pill--on': draftHour === h }"
                  @click="draftHour = h"
                >
                  {{ h }}
                </button>
              </div>
            </div>

            <div class="dt-group">
              <span class="dt-group__label">{{ t('分鐘') }}</span>
              <div class="dt-grid-mins">
                <button
                  v-for="m in MINUTES"
                  :key="m"
                  type="button"
                  class="dt-pill dt-pill--num pressable"
                  :class="{ 'dt-pill--on': draftMinute === m }"
                  @click="draftMinute = m"
                >
                  :{{ m }}
                </button>
              </div>
            </div>

            <p v-if="clampedNotice" class="dt-notice">{{ t('已選時間超出可預約範圍，已自動調整') }}</p>
          </div>

          <div class="dt-sheet__foot">
            <button type="button" class="button block large" @click="confirmSelection">
              {{ t('確定') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.dt-field {
  margin-bottom: var(--space-lg);
}
.dt-field__label {
  display: block;
  margin-bottom: var(--space-xs);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  font-weight: 600;
}
.dt-trigger {
  width: 100%;
  min-height: 48px;
  padding: var(--space-sm) var(--space-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-input);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  text-align: left;
  cursor: pointer;
}
.dt-trigger__lead {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  min-width: 0;
}
.dt-trigger__icon {
  color: var(--color-primary);
}
.dt-trigger__value {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--color-text);
}
.dt-trigger__placeholder {
  color: var(--color-text-muted);
}
.dt-trigger__arrow {
  color: var(--color-text-muted);
}
.dt-overlay {
  position: fixed;
  inset: 0;
  z-index: 75;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(15, 23, 42, 0.52);
  overscroll-behavior: contain;
}
.dt-sheet {
  width: 100%;
  max-width: var(--max-width);
  max-height: 86vh;
  display: flex;
  flex-direction: column;
  border-radius: 24px 24px 0 0;
  background: var(--color-surface);
  box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.18);
  padding: var(--space-sm) var(--space-lg) calc(var(--space-lg) + var(--safe-bottom));
}
.dt-sheet__handle {
  width: 40px;
  height: 4px;
  margin: 0 auto var(--space-sm);
  border-radius: var(--radius-pill);
  background: var(--color-border);
}
.dt-sheet__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-md);
}
.dt-sheet__head strong {
  font-size: var(--font-body-large);
}
.dt-sheet__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: none;
  border-radius: 50%;
  background: var(--color-tint);
  color: var(--color-primary-dark);
  cursor: pointer;
}
.dt-sheet__body {
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  padding-bottom: var(--space-md);
}
.dt-group__label {
  display: block;
  margin-bottom: var(--space-xs);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  font-weight: 700;
}
.dt-quick-days {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: var(--space-xs);
  margin-bottom: var(--space-sm);
}
.dt-other-date {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  padding: var(--space-xs) var(--space-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-input);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  font-weight: 600;
}
.dt-other-date input {
  border: none;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-label);
  font-weight: 600;
  outline: none;
}
.dt-grid-hours {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: var(--space-xs);
}
.dt-grid-mins {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: var(--space-xs);
}
.dt-pill {
  min-height: 38px;
  padding: 4px 6px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-caption);
  font-weight: 700;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  line-height: 1.2;
  cursor: pointer;
}
.dt-pill small {
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.dt-pill--num {
  font-variant-numeric: tabular-nums;
}
.dt-pill--on {
  border-color: var(--color-primary);
  background: var(--color-tint);
  color: var(--color-primary-dark);
}
.dt-pill--on small {
  color: var(--color-primary-dark);
}
.dt-pill:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.dt-notice {
  margin: 0;
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-input);
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: var(--font-caption);
  font-weight: 600;
}
.dt-sheet__foot {
  padding-top: var(--space-sm);
  border-top: 1px solid var(--color-divider);
}
</style>
