<script setup lang="ts">
import markColor from '../assets/brand/masterdriver-mark.svg';
import markLight from '../assets/brand/masterdriver-mark-light.svg';
import { t } from '../i18n';

/**
 * Unified Option D frameless brand mark (海藍雙色 M 雲 ＋ 金節點 ＋ 金航線):
 * - Default (light surfaces): harbour-blue-to-teal M-cloud with golden hexagon node & golden route arc, no outer box.
 * - `light` (dark/blue surfaces like BrandPanel): white M-cloud with golden hexagon node & golden route arc, no outer box.
 */
withDefaults(defineProps<{ light?: boolean; size?: number; name?: boolean }>(), { light: false, size: 32, name: true });
</script>

<template>
  <span class="brand-mark" :class="{ 'brand-mark--light': light }" :style="{ '--brand-size': `${size}px` }">
    <span class="brand-mark__tile"><img :src="light ? markLight : markColor" alt="" /></span>
    <span v-if="name" class="brand-mark__name">
      <b>{{ t('司機幫') }}</b>
      <small>MasterDriver</small>
    </span>
  </span>
</template>

<style scoped>
.brand-mark {
  display: inline-flex;
  align-items: center;
  gap: calc(var(--brand-size) * 0.3);
  color: var(--color-text);
}
.brand-mark__tile {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
/* Tight 728 × 616 (~1.18:1) frameless mark proportions. */
.brand-mark__tile img {
  display: block;
  width: calc(var(--brand-size) * 1.18);
  height: var(--brand-size);
}
/* Two lines beside the mark: the Chinese name, then MasterDriver in small spaced letters. */
.brand-mark__name {
  display: flex;
  flex-direction: column;
  justify-content: center;
  line-height: 1.1;
}
.brand-mark__name b {
  font-size: calc(var(--brand-size) * 0.52);
  font-weight: 800;
  letter-spacing: 0.04em;
  white-space: nowrap;
}
.brand-mark__name small {
  margin-top: calc(var(--brand-size) * 0.06);
  color: var(--color-text-secondary);
  font-size: calc(var(--brand-size) * 0.3);
  font-weight: 700;
  letter-spacing: 0.08em;
  white-space: nowrap;
}
.brand-mark--light .brand-mark__name small {
  color: inherit;
  opacity: 0.86;
}
.brand-mark--light {
  color: var(--color-on-primary);
}
.brand-mark--light .brand-mark__tile img {
  width: calc(var(--brand-size) * 1.32);
  height: auto;
}
</style>
