<script setup lang="ts">
import { ORDER_STATUS } from '../format';

defineProps<{ status: string; confirmed?: boolean }>();
</script>

<template>
  <span
    class="status-badge"
    :class="[`status-badge--${status.toLowerCase()}`, { 'status-badge--confirmed': confirmed && status === 'ASSIGNED' }]"
  >
    {{ ORDER_STATUS[status] ?? status }}<template v-if="confirmed && status === 'ASSIGNED'">・乘客已確認</template>
  </span>
</template>

<style scoped>
.status-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: var(--radius-pill);
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: 0;
  vertical-align: middle;
  white-space: nowrap;
}

.status-badge::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex-shrink: 0;
  opacity: 0.78;
}

.status-badge--open {
  color: var(--status-open);
  background: var(--status-open-bg);
}

.status-badge--assigned {
  color: var(--status-assigned);
  background: var(--status-assigned-bg);
}

.status-badge--assigned.status-badge--confirmed {
  color: var(--status-confirmed);
  background: var(--status-confirmed-bg);
}

.status-badge--completed {
  color: var(--status-completed);
  background: var(--status-completed-bg);
}

.status-badge--cancelled {
  color: var(--status-cancelled);
  background: var(--status-cancelled-bg);
}
</style>
