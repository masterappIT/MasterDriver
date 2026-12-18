<script setup lang="ts">
import type { PublicLocale } from '@masterdriver/shared/i18n-terms';
import { activeLocale, setPublicLanguage, t } from '../i18n';

/**
 * Compact 繁 / 简 / EN pill for public passenger pages (/p/, /b/, /c/).
 * Switching updates sessionStorage and syncs ?lang= in-place via history.replaceState so
 * <RouterView :key="route.fullPath"> does not unmount the page or wipe form inputs.
 */
const OPTIONS: { value: PublicLocale; label: string; aria: string }[] = [
  { value: 'zh-Hant', label: '繁', aria: '繁體中文' },
  { value: 'zh-Hans', label: '简', aria: '简体中文' },
  { value: 'en', label: 'EN', aria: 'English' },
];

function select(next: PublicLocale) {
  setPublicLanguage(next, true);
  if (typeof window !== 'undefined') {
    const url = new URL(window.location.href);
    if (url.searchParams.get('lang') !== next) {
      url.searchParams.set('lang', next);
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }
}
</script>

<template>
  <div class="public-lang" role="group" :aria-label="t('介面語言')">
    <button
      v-for="opt in OPTIONS"
      :key="opt.value"
      type="button"
      :class="{ on: activeLocale() === opt.value }"
      :aria-label="opt.aria"
      :aria-pressed="activeLocale() === opt.value"
      @click="select(opt.value)"
    >
      {{ opt.label }}
    </button>
  </div>
</template>

<style scoped>
.public-lang {
  display: inline-flex;
  flex-shrink: 0;
  padding: 3px;
  border-radius: var(--radius-pill);
  background: var(--color-tint);
}
.public-lang button {
  min-height: 30px;
  min-width: 34px;
  padding: 0 10px;
  border: none;
  border-radius: var(--radius-pill);
  background: none;
  color: var(--color-primary-dark);
  font: inherit;
  font-size: var(--font-caption);
  font-weight: 700;
  cursor: pointer;
}
.public-lang button.on {
  background: var(--color-primary);
  color: var(--color-on-primary);
}
</style>
