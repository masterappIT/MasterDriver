<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { t } from '../i18n';
import { mediaUrl } from '../native';
import AppIcon from './AppIcon.vue';

const props = withDefaults(
  defineProps<{
    photos: string[];
    startIndex?: number;
    open: boolean;
    alt?: string;
  }>(),
  { startIndex: 0, alt: '車輛照片' },
);
const emit = defineEmits<{ close: [] }>();

const index = ref(0);

watch(
  () => [props.open, props.startIndex, props.photos.length] as const,
  ([isOpen, start, len]) => {
    if (!isOpen || len === 0) return;
    index.value = ((start % len) + len) % len;
  },
  { immediate: true },
);

const currentSrc = computed(() => {
  const raw = props.photos[index.value];
  return raw ? mediaUrl(raw) : '';
});

function move(delta: number) {
  const len = props.photos.length;
  if (len <= 1) return;
  index.value = (index.value + delta + len) % len;
}

function onKey(event: KeyboardEvent) {
  if (!props.open) return;
  if (event.key === 'Escape') emit('close');
  else if (event.key === 'ArrowLeft') move(-1);
  else if (event.key === 'ArrowRight') move(1);
}

watch(
  () => props.open,
  (isOpen) => {
    if (typeof window === 'undefined') return;
    if (isOpen) window.addEventListener('keydown', onKey);
    else window.removeEventListener('keydown', onKey);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey);
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && photos.length"
      class="lightbox"
      role="dialog"
      aria-modal="true"
      :aria-label="t(alt)"
      @click.self="emit('close')"
    >
      <div class="lightbox__bar">
        <span class="lightbox__count">{{ t(alt) }} {{ index + 1 }} / {{ photos.length }}</span>
        <button class="lightbox__close pressable" type="button" :aria-label="t('關閉')" @click="emit('close')">
          <AppIcon name="close" :size="22" />
        </button>
      </div>

      <div class="lightbox__stage" @click.self="emit('close')">
        <img v-if="currentSrc" :src="currentSrc" :alt="t(alt)" class="lightbox__img" />
      </div>

      <div v-if="photos.length > 1" class="lightbox__nav">
        <button class="lightbox__btn pressable" type="button" :aria-label="t('上一張')" @click="move(-1)">
          <AppIcon name="back" :size="20" />
          <span>{{ t('上一張') }}</span>
        </button>
        <button class="lightbox__btn pressable" type="button" :aria-label="t('下一張')" @click="move(1)">
          <span>{{ t('下一張') }}</span>
          <AppIcon name="chevron" :size="20" />
        </button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.lightbox {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: calc(var(--space-lg) + env(safe-area-inset-top, 0px)) var(--space-lg) calc(var(--space-xl) + var(--safe-bottom));
  background: rgba(10, 15, 26, 0.92);
  overscroll-behavior: contain;
}
.lightbox__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  color: #ffffff;
}
.lightbox__count {
  font-size: var(--font-label);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.lightbox__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.16);
  color: #ffffff;
  cursor: pointer;
}
.lightbox__stage {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-md) 0;
}
.lightbox__img {
  max-width: 100%;
  max-height: 72vh;
  object-fit: contain;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.04);
}
.lightbox__nav {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-md);
}
.lightbox__btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  min-height: 40px;
  padding: 0 var(--space-lg);
  border: none;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.16);
  color: #ffffff;
  font: inherit;
  font-size: var(--font-label);
  font-weight: 600;
  cursor: pointer;
}
</style>
