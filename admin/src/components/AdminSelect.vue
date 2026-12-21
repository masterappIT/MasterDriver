<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

export interface SelectOption {
  value: string;
  label: string;
}

const props = withDefaults(
  defineProps<{
    modelValue: string;
    options: SelectOption[];
    placeholder?: string;
    ariaLabel?: string;
    disabled?: boolean;
    block?: boolean;
  }>(),
  {
    placeholder: '請選擇',
    ariaLabel: undefined,
    disabled: false,
    block: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  change: [value: string];
}>();

const open = ref(false);
const activeIndex = ref(-1);
const triggerRef = ref<HTMLButtonElement | null>(null);
const menuRef = ref<HTMLUListElement | null>(null);
const menuStyle = ref<Record<string, string>>({});

const selected = computed(() => props.options.find((item) => item.value === props.modelValue) ?? null);
const displayLabel = computed(() => selected.value?.label ?? props.placeholder);

function positionMenu() {
  const trigger = triggerRef.value;
  if (!trigger) return;
  const rect = trigger.getBoundingClientRect();
  const margin = 8;
  const gap = 6;
  const maxMenuHeight = 280;
  const spaceBelow = window.innerHeight - rect.bottom - margin;
  const spaceAbove = rect.top - margin;
  const openUpward = spaceBelow < Math.min(200, maxMenuHeight) && spaceAbove > spaceBelow;
  const availableHeight = Math.max(120, Math.min(maxMenuHeight, (openUpward ? spaceAbove : spaceBelow) - gap));

  const minWidth = Math.max(rect.width, 140);
  const maxLeft = Math.max(margin, window.innerWidth - minWidth - margin);
  const left = Math.min(Math.max(margin, rect.left), maxLeft);

  menuStyle.value = {
    position: 'fixed',
    left: `${left}px`,
    minWidth: `${rect.width}px`,
    maxWidth: `min(360px, calc(100vw - ${margin * 2}px))`,
    maxHeight: `${availableHeight}px`,
    ...(openUpward
      ? { bottom: `${window.innerHeight - rect.top + gap}px`, top: 'auto' }
      : { top: `${rect.bottom + gap}px`, bottom: 'auto' }),
  };
}

function toggle() {
  if (props.disabled) return;
  if (open.value) {
    close();
  } else {
    positionMenu();
    open.value = true;
    activeIndex.value = Math.max(
      0,
      props.options.findIndex((item) => item.value === props.modelValue),
    );
    void nextTick(() => {
      positionMenu();
      scrollActiveIntoView();
    });
  }
}

function close(returnFocus = false) {
  open.value = false;
  activeIndex.value = -1;
  if (returnFocus) triggerRef.value?.focus({ preventScroll: true });
}

function pick(option: SelectOption) {
  const changed = option.value !== props.modelValue;
  emit('update:modelValue', option.value);
  close(true);
  if (changed) emit('change', option.value);
}

function scrollActiveIntoView() {
  const menu = menuRef.value;
  if (!menu || activeIndex.value < 0) return;
  const el = menu.children[activeIndex.value] as HTMLElement | undefined;
  if (!el) return;
  const menuRect = menu.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  if (elRect.top < menuRect.top) {
    menu.scrollTop -= menuRect.top - elRect.top;
  } else if (elRect.bottom > menuRect.bottom) {
    menu.scrollTop += elRect.bottom - menuRect.bottom;
  }
}

function onTriggerKeydown(event: KeyboardEvent) {
  if (props.disabled) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!open.value) {
      toggle();
      return;
    }
    const dir = event.key === 'ArrowDown' ? 1 : -1;
    const len = props.options.length;
    if (!len) return;
    activeIndex.value = (activeIndex.value + dir + len) % len;
    scrollActiveIntoView();
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (open.value && activeIndex.value >= 0 && props.options[activeIndex.value]) {
      pick(props.options[activeIndex.value]);
    } else {
      toggle();
    }
  } else if (event.key === 'Escape' && open.value) {
    event.preventDefault();
    event.stopPropagation();
    close(true);
  }
}

function onDocumentPointerDown(event: PointerEvent) {
  const target = event.target as Node | null;
  if (!target) return;
  if (triggerRef.value?.contains(target) || menuRef.value?.contains(target)) return;
  close();
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (!open.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close(true);
  }
}

function onScroll(event: Event) {
  if (!open.value) return;
  const target = event.target as Node | null;
  if (target && menuRef.value?.contains(target)) return;
  positionMenu();
}

function onResize() {
  if (open.value) positionMenu();
}

watch(open, (isOpen) => {
  if (isOpen) {
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    document.addEventListener('keydown', onDocumentKeydown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
  } else {
    document.removeEventListener('pointerdown', onDocumentPointerDown, true);
    document.removeEventListener('keydown', onDocumentKeydown, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onResize);
  }
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown, true);
  document.removeEventListener('keydown', onDocumentKeydown, true);
  window.removeEventListener('scroll', onScroll, true);
  window.removeEventListener('resize', onResize);
});
</script>

<template>
  <button
    ref="triggerRef"
    type="button"
    class="admin-select"
    :class="{ 'is-open': open, 'is-block': block, 'is-placeholder': !selected }"
    :disabled="disabled"
    :aria-label="ariaLabel"
    :aria-expanded="open ? 'true' : 'false'"
    aria-haspopup="listbox"
    @click="toggle"
    @keydown="onTriggerKeydown"
  >
    <span class="admin-select__label">{{ displayLabel }}</span>
    <svg class="admin-select__chevron" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  </button>

  <Teleport to="body">
    <ul
      v-if="open"
      ref="menuRef"
      class="admin-select__menu"
      role="listbox"
      :aria-label="ariaLabel"
      :style="menuStyle"
    >
      <li
        v-for="(option, index) in options"
        :key="option.value"
        role="option"
        class="admin-select__option"
        :class="{ 'is-selected': option.value === modelValue, 'is-active': index === activeIndex }"
        :aria-selected="option.value === modelValue ? 'true' : 'false'"
        @mouseenter="activeIndex = index"
        @mousedown.prevent="pick(option)"
      >
        <span class="admin-select__option-text">{{ option.label }}</span>
        <svg v-if="option.value === modelValue" class="admin-select__check" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </li>
    </ul>
  </Teleport>
</template>

<style scoped>
.admin-select {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 112px;
  height: 40px;
  padding: 0 11px 0 12px;
  border: 1px solid #ccd8e7;
  border-radius: 10px;
  color: #29415f;
  background: #f8fafd;
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  text-align: left;
  vertical-align: middle;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
}

.admin-select.is-block {
  display: flex;
  width: 100%;
  min-width: 0;
  background: #fff;
  font-size: 14px;
}

.admin-select.is-placeholder {
  color: #7890aa;
}

.admin-select:hover:not(:disabled) {
  border-color: #9bbce8;
  background: #fff;
}

.admin-select:focus-visible,
.admin-select.is-open {
  outline: none;
  border-color: #4a8df0;
  background: #fff;
  box-shadow: 0 0 0 3px rgba(74, 141, 240, 0.16);
}

.admin-select:disabled {
  opacity: 0.6;
  background: #f1f5fa;
  cursor: not-allowed;
}

.admin-select__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.admin-select__chevron {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: #647892;
  transition: transform 0.18s ease, color 0.16s ease;
}

.admin-select.is-open .admin-select__chevron {
  transform: rotate(180deg);
  color: #1769e0;
}
</style>

<style>
.admin-select__menu {
  position: fixed;
  z-index: 140;
  margin: 0;
  padding: 6px;
  overflow-x: hidden;
  overflow-y: auto;
  list-style: none;
  border: 1px solid #d7e2f0;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 14px 36px rgba(18, 36, 59, 0.16), 0 2px 8px rgba(18, 36, 59, 0.06);
  overscroll-behavior: contain;
}

.admin-select__option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 8px;
  color: #29415f;
  font-size: 13px;
  line-height: 1.35;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.admin-select__option.is-active,
.admin-select__option:hover {
  background: #f2f7ff;
  color: #12243b;
}

.admin-select__option.is-selected {
  background: #edf5ff;
  color: #1769e0;
  font-weight: 600;
}

.admin-select__option-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.admin-select__check {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: #1769e0;
}
</style>
