<script setup lang="ts">
import { computed } from 'vue';

/**
 * 接單池's radar: a sweep turning over rings, saying the pool keeps looking for orders.
 * CSS only (one rotating layer), so it stays light inside WeChat; it stands still for
 * people who ask their phone for less motion.
 */
const props = withDefaults(defineProps<{ size?: number }>(), { size: 192 });

const dotSize = computed(() => (props.size >= 120 ? 12 : props.size >= 48 ? 8 : 4));
const glowWidth = computed(() => (props.size >= 120 ? 5 : props.size >= 48 ? 3 : 2));
const isLarge = computed(() => props.size >= 96);
</script>

<template>
  <div
    class="pool-radar"
    :class="{ 'pool-radar--large': isLarge }"
    :style="{
      width: `${size}px`,
      height: `${size}px`,
      '--dot': `${dotSize}px`,
      '--glow': `${glowWidth}px`,
    }"
    aria-hidden="true"
  >
    <template v-if="isLarge">
      <span class="pool-radar__axis pool-radar__axis--h"></span>
      <span class="pool-radar__axis pool-radar__axis--v"></span>
    </template>
    <span class="pool-radar__sweep"></span>
    <span class="pool-radar__ring pool-radar__ring--inner"></span>
    <span class="pool-radar__ring pool-radar__ring--middle"></span>
    <span class="pool-radar__ring pool-radar__ring--outer"></span>
    <span class="pool-radar__dot"></span>
  </div>
</template>

<style scoped>
.pool-radar {
  position: relative;
  flex-shrink: 0;
  border-radius: 50%;
  background: radial-gradient(
    closest-side,
    rgba(255, 255, 255, 0.78) 0%,
    rgba(229, 237, 251, 0.52) 68%,
    rgba(14, 159, 154, 0.09) 100%
  );
  overflow: hidden;
}
.pool-radar--large {
  box-shadow:
    0 12px 32px rgba(31, 95, 214, 0.08),
    inset 0 1px 0 rgba(255, 255, 255, 0.7);
}
.pool-radar__axis {
  position: absolute;
  background: rgba(31, 95, 214, 0.12);
  pointer-events: none;
}
.pool-radar__axis--h {
  left: 1.5px;
  right: 1.5px;
  top: calc(50% - 0.5px);
  height: 1px;
}
.pool-radar__axis--v {
  top: 1.5px;
  bottom: 1.5px;
  left: calc(50% - 0.5px);
  width: 1px;
}
.pool-radar__ring {
  position: absolute;
  border: 1.5px solid rgba(31, 95, 214, 0.16);
  border-radius: 50%;
  pointer-events: none;
}
.pool-radar__ring--outer {
  inset: 0;
  z-index: 2;
  border-color: rgba(31, 95, 214, 0.22);
}
.pool-radar__ring--middle {
  inset: 16.6667%;
}
.pool-radar__ring--inner {
  inset: 33.3333%;
}
/* The sweep: a teal wedge fading softly behind a crisp needle, turning once every 2.4 seconds. */
.pool-radar__sweep {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  transform-origin: 50% 50%;
  background: conic-gradient(
    from 0deg,
    rgba(14, 159, 154, 0) 0deg,
    rgba(14, 159, 154, 0) 265deg,
    rgba(14, 159, 154, 0.08) 310deg,
    rgba(14, 159, 154, 0.28) 358.5deg,
    rgba(14, 159, 154, 0) 360deg
  );
  animation: pool-radar-turn 2.4s linear infinite;
  will-change: transform;
}
.pool-radar__sweep::after {
  content: '';
  position: absolute;
  left: calc(50% - 0.75px);
  top: 1.5px;
  width: 1.5px;
  height: calc(50% - 1.5px);
  border-radius: 1px;
  background: linear-gradient(to top, rgba(14, 159, 154, 0.18), var(--color-teal));
}
.pool-radar__dot {
  position: absolute;
  z-index: 3;
  top: calc(50% - var(--dot) / 2);
  left: calc(50% - var(--dot) / 2);
  width: var(--dot);
  height: var(--dot);
  border-radius: 50%;
  background: var(--color-primary);
  box-shadow:
    0 0 0 1.5px rgba(255, 255, 255, 0.9),
    0 0 0 calc(1.5px + var(--glow)) rgba(31, 95, 214, 0.16);
}
@keyframes pool-radar-turn {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .pool-radar__sweep {
    animation: none;
  }
}
</style>
