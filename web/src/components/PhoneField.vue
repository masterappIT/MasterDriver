<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import {
  PASSENGER_COUNTRY_CODES,
  PASSENGER_COUNTRY_OPTIONS,
  passengerPhonePlaceholder,
} from '@masterdriver/shared/phone';
import { activeLocale, t } from '../i18n';

/**
 * A passenger's phone: international country code selector (with Hong Kong, mainland China and
 * Macau pinned at the top, plus an "Other +code" option), then the number. Validated with
 * isValidPassengerPhone.
 */
const OTHER = '__other__';
const country = defineModel<string>('country', { required: true });
const phone = defineModel<string>('phone', { required: true });
withDefaults(defineProps<{ id?: string; autocomplete?: string }>(), { autocomplete: 'off' });

const customMode = ref(Boolean(country.value && !PASSENGER_COUNTRY_CODES.includes(country.value)));
let fromCustomInput = false;

watch(country, (val) => {
  if (fromCustomInput || !val || val === '+') return;
  customMode.value = !PASSENGER_COUNTRY_CODES.includes(val);
});

const selectedOption = computed({
  get: () => (customMode.value ? OTHER : country.value),
  set: (value: string) => {
    if (value === OTHER) {
      customMode.value = true;
      if (PASSENGER_COUNTRY_CODES.includes(country.value)) country.value = '+';
      return;
    }
    customMode.value = false;
    country.value = value;
  },
});

const customCode = computed({
  get: () => country.value,
  set: (value: string) => {
    fromCustomInput = true;
    const digits = value.replace(/[^0-9]/g, '').slice(0, 3);
    country.value = digits ? `+${digits}` : '+';
    void nextTick(() => {
      fromCustomInput = false;
    });
  },
});

function optionLabel(code: string, zhHant: string, zhHans: string, en: string) {
  const locale = activeLocale();
  const region = locale === 'en' ? en : locale === 'zh-Hans' ? zhHans : zhHant;
  return `${code} ${region}`;
}
</script>

<template>
  <div class="phone-field">
    <select v-model="selectedOption" class="phone-field__country" :aria-label="t('區號')">
      <option v-for="item in PASSENGER_COUNTRY_OPTIONS" :key="item.code" :value="item.code">
        {{ optionLabel(item.code, item.zhHant, item.zhHans, item.en) }}
      </option>
      <option :value="OTHER">{{ activeLocale() === 'en' ? 'Other +code' : t('其他區號') }}</option>
    </select>
    <input
      v-if="customMode"
      v-model="customCode"
      class="line-input phone-field__custom-code"
      type="tel"
      inputmode="tel"
      maxlength="4"
      placeholder="+code"
      :aria-label="t('區號')"
      required
    />
    <input
      :id="id"
      v-model="phone"
      class="line-input"
      type="tel"
      inputmode="tel"
      :autocomplete="autocomplete"
      maxlength="20"
      :placeholder="t(passengerPhonePlaceholder(country))"
      required
    />
  </div>
</template>

<style scoped>
.phone-field {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
}
.phone-field__country {
  flex-shrink: 0;
  max-width: 124px;
  min-height: 34px;
  padding: 0 var(--space-sm);
  border: none;
  border-radius: var(--radius-pill);
  background: var(--color-tint);
  color: var(--color-primary-dark);
  font: inherit;
  font-size: var(--font-label);
  font-weight: 700;
}
.phone-field__custom-code {
  flex: 0 0 68px;
  text-align: center;
  font-size: 16px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.phone-field .line-input {
  font-size: 20px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
</style>
