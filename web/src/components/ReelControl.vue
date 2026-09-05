<template>
  <div class="reel" :class="[`reel--${size}`, { 'reel--disabled': disabled, 'reel--spinning': dragging }]">
    <!-- Manual entry: click the aperture to type or paste a value. -->
    <input
      v-if="typing"
      ref="entry"
      v-model="draft"
      class="reel__entry"
      type="number"
      inputmode="numeric"
      :min="values[0]"
      :max="values[values.length - 1]"
      :aria-label="ariaLabel"
      @keydown.enter.prevent="commitDraft"
      @keydown.esc.prevent="cancelDraft"
      @blur="commitDraft"
    />

    <div
      v-else
      ref="windowEl"
      class="reel__window"
      :class="{ 'reel__window--readonly': readonly }"
      :role="readonly ? 'status' : 'slider'"
      :tabindex="readonly || disabled ? -1 : 0"
      :aria-label="ariaLabel"
      :aria-valuemin="values[0]"
      :aria-valuemax="values[values.length - 1]"
      :aria-valuenow="modelValue"
      :aria-valuetext="labels ? labels[activeIndex] : undefined"
      :aria-disabled="disabled"
      @pointerdown="onPointerDown"
      @wheel.prevent="onWheel"
      @keydown="onKeyDown"
    >
      <span v-if="unit" class="reel__unit" aria-hidden="true">{{ unit }}</span>

      <div class="reel__strip" :style="stripStyle">
        <span
          v-for="cell in visibleCells"
          :key="cell.index"
          class="reel__cell"
          :class="{ 'reel__cell--active': cell.index === activeIndex }"
          :style="cellStyle(cell.index)"
        >
          {{ cell.label }}
        </span>
      </div>

      <!-- Housing: fades into the drum at both ends, brass detents mark the slot. -->
      <span class="reel__fade reel__fade--left" aria-hidden="true" />
      <span class="reel__fade reel__fade--right" aria-hidden="true" />
      <span class="reel__detent reel__detent--top" aria-hidden="true" />
      <span class="reel__detent reel__detent--bottom" aria-hidden="true" />
      <span class="reel__glass" aria-hidden="true" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

const props = withDefaults(
  defineProps<{
    modelValue: number;
    values: number[];
    ariaLabel: string;
    /** Click the aperture to type/paste a value instead of spinning. */
    editable?: boolean;
    /** Unit engraved on the drum, fixed just right of the live slot. */
    unit?: string;
    /** What each slot reads, when the drum carries names rather than numbers.
        The values stay numeric — they are the slot indices the caller works in. */
    labels?: string[];
    /** Display only: the drum still rolls to new values, but cannot be turned by hand. */
    readonly?: boolean;
    disabled?: boolean;
    size?: 'lg' | 'sm' | 'xs' | 'label';
  }>(),
  { editable: false, disabled: false, readonly: false, size: 'lg', unit: undefined }
);

const emit = defineEmits<{
  'update:modelValue': [number];
  /** Fires once the reel settles — the moment worth telling the server about. */
  change: [number];
}>();

/** Slot width in px; must match the CSS below. */
const ITEM_WIDTH = { lg: 74, sm: 58, xs: 40, label: 170 } as const;
/** Cells rendered either side of centre; the rest never reach the DOM. */
const RENDER_RADIUS = 5;
const DRAG_SLOP_PX = 4;
const WHEEL_SETTLE_MS = 260;

const itemWidth = computed(() => ITEM_WIDTH[props.size]);

const indexOfValue = (value: number) => {
  const exact = props.values.indexOf(value);
  if (exact !== -1) return exact;
  // Nearest slot, so an out-of-list value from the server still lands somewhere sane.
  let best = 0;
  let bestDelta = Number.POSITIVE_INFINITY;
  props.values.forEach((candidate, i) => {
    const delta = Math.abs(candidate - value);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = i;
    }
  });
  return best;
};

/** Continuous position along the strip; whole numbers sit in the aperture. */
const position = ref(indexOfValue(props.modelValue));
const dragging = ref(false);
const typing = ref(false);
const draft = ref('');
const entry = ref<HTMLInputElement | null>(null);
const windowEl = ref<HTMLElement | null>(null);

const activeIndex = computed(() => clampIndex(Math.round(position.value)));

/** First slot kept in the DOM; cells are laid out relative to it, not to slot 0. */
const renderFrom = computed(() => Math.max(0, activeIndex.value - RENDER_RADIUS));

const visibleCells = computed(() => {
  const to = Math.min(props.values.length - 1, activeIndex.value + RENDER_RADIUS);
  const cells = [];
  for (let index = renderFrom.value; index <= to; index += 1) {
    cells.push({
      index,
      value: props.values[index],
      label: props.labels?.[index] ?? String(props.values[index])
    });
  }
  return cells;
});

/* The strip's own box hugs the cells it actually renders. A box of zero size whose
   children sit thousands of pixels away is what makes mobile WebKit drop the whole
   drum mid-spin. `left` carries the whole-slot offset, so `transform` stays a pure
   function of `position` and keeps animating as the render window slides along. */
const stripStyle = computed(() => ({
  left: `calc(50% + ${renderFrom.value * itemWidth.value}px)`,
  width: `${visibleCells.value.length * itemWidth.value}px`,
  transform: `translateX(${-(position.value * itemWidth.value + itemWidth.value / 2)}px)`,
  transition: dragging.value ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
}));

function cellStyle(index: number) {
  const distance = Math.abs(index - position.value);
  return {
    left: `${(index - renderFrom.value) * itemWidth.value}px`,
    width: `${itemWidth.value}px`,
    // Digits recede into the drum as they leave the aperture.
    opacity: String(Math.max(0.12, 1 - distance * 0.42)),
    transform: `scale(${Math.max(0.62, 1 - distance * 0.2)})`
  };
}

function clampIndex(index: number) {
  return Math.min(props.values.length - 1, Math.max(0, index));
}

function applyIndex(index: number, settle: boolean) {
  const next = clampIndex(index);
  const value = props.values[next];
  if (value !== props.modelValue) {
    emit('update:modelValue', value);
  }
  if (settle) {
    position.value = next;
    emit('change', value);
  }
}

/* --- Dragging ----------------------------------------------------------- */
let startX = 0;
let startPosition = 0;
let moved = 0;

function onPointerDown(event: PointerEvent) {
  if (props.disabled || props.readonly) return;
  const target = event.currentTarget as HTMLElement;
  target.setPointerCapture(event.pointerId);
  dragging.value = true;
  startX = event.clientX;
  startPosition = position.value;
  moved = 0;
  target.addEventListener('pointermove', onPointerMove);
  target.addEventListener('pointerup', onPointerUp);
  target.addEventListener('pointercancel', onPointerUp);
}

function onPointerMove(event: PointerEvent) {
  const dx = event.clientX - startX;
  moved = Math.max(moved, Math.abs(dx));
  position.value = Math.min(
    props.values.length - 1,
    Math.max(0, startPosition - dx / itemWidth.value)
  );
  applyIndex(Math.round(position.value), false);
}

function onPointerUp(event: PointerEvent) {
  const target = event.currentTarget as HTMLElement;
  target.removeEventListener('pointermove', onPointerMove);
  target.removeEventListener('pointerup', onPointerUp);
  target.removeEventListener('pointercancel', onPointerUp);
  dragging.value = false;

  if (moved < DRAG_SLOP_PX) {
    // A tap, not a spin: either open manual entry or jump to the tapped slot.
    const slot = slotFromClientX(event.clientX);
    if (props.editable && slot === activeIndex.value) {
      openEntry();
      return;
    }
    applyIndex(slot, true);
    return;
  }

  applyIndex(Math.round(position.value), true);
}

function slotFromClientX(clientX: number) {
  const el = windowEl.value;
  if (!el) return activeIndex.value;
  const rect = el.getBoundingClientRect();
  const fromCentre = clientX - (rect.left + rect.width / 2);
  return clampIndex(Math.round(position.value + fromCentre / itemWidth.value));
}

/* --- Wheel & keyboard ---------------------------------------------------- */
let wheelTimer: number | null = null;

function onWheel(event: WheelEvent) {
  if (props.disabled || props.readonly) return;
  const step = (event.deltaY || event.deltaX) > 0 ? 1 : -1;
  position.value = clampIndex(Math.round(position.value) + step);
  applyIndex(position.value, false);
  if (wheelTimer !== null) window.clearTimeout(wheelTimer);
  wheelTimer = window.setTimeout(() => {
    wheelTimer = null;
    applyIndex(Math.round(position.value), true);
  }, WHEEL_SETTLE_MS);
}

function onKeyDown(event: KeyboardEvent) {
  if (props.disabled || props.readonly) return;
  const jumps: Record<string, number> = {
    ArrowLeft: -1,
    ArrowDown: -1,
    ArrowRight: 1,
    ArrowUp: 1,
    PageDown: -10,
    PageUp: 10
  };
  if (event.key in jumps) {
    event.preventDefault();
    applyIndex(Math.round(position.value) + jumps[event.key], true);
    return;
  }
  if (event.key === 'Home') {
    event.preventDefault();
    applyIndex(0, true);
    return;
  }
  if (event.key === 'End') {
    event.preventDefault();
    applyIndex(props.values.length - 1, true);
    return;
  }
  if (props.editable && (event.key === 'Enter' || /^[0-9]$/.test(event.key))) {
    event.preventDefault();
    openEntry(/^[0-9]$/.test(event.key) ? event.key : undefined);
  }
}

/* --- Manual entry -------------------------------------------------------- */
async function openEntry(seed?: string) {
  if (!props.editable || props.disabled) return;
  draft.value = seed ?? String(props.modelValue);
  typing.value = true;
  await nextTick();
  entry.value?.focus();
  if (!seed) entry.value?.select();
}

function commitDraft() {
  if (!typing.value) return;
  const parsed = Number.parseInt(draft.value, 10);
  typing.value = false;
  if (!Number.isFinite(parsed)) return;
  const min = props.values[0];
  const max = props.values[props.values.length - 1];
  applyIndex(indexOfValue(Math.min(max, Math.max(min, parsed))), true);
}

function cancelDraft() {
  typing.value = false;
}

watch(
  () => props.modelValue,
  (next) => {
    if (dragging.value) return;
    position.value = indexOfValue(next);
  }
);

onBeforeUnmount(() => {
  if (wheelTimer !== null) window.clearTimeout(wheelTimer);
});
</script>

<style scoped>
.reel {
  position: relative;
  width: 100%;
}

.reel__window {
  position: relative;
  overflow: hidden;
  width: 100%;
  height: 66px;
  cursor: grab;
  touch-action: pan-y;
  border-radius: var(--r-well);
  background: var(--gauge-face);
  border: 1px solid var(--control-border);
  box-shadow:
    inset 0 3px 8px rgba(0, 0, 0, 0.75),
    inset 0 -2px 4px rgba(0, 0, 0, 0.5),
    0 1px 0 rgba(247, 227, 176, 0.12);
}

.reel--sm .reel__window {
  height: 50px;
}

.reel--xs .reel__window {
  height: 36px;
}

/* Named slots: a stamped brass plate rather than a counter drum. */
.reel--label .reel__window {
  height: 42px;
}

.reel__window:active {
  cursor: grabbing;
}

.reel__window--readonly {
  cursor: default;
}

.reel__window:focus-visible {
  outline: 2px solid var(--accent-strong);
  outline-offset: 2px;
}

.reel--disabled .reel__window {
  cursor: not-allowed;
  opacity: 0.5;
}

/* Engraved into the drum: it never moves, and the digits pass over it. */
.reel__unit {
  position: absolute;
  top: 50%;
  left: calc(50% + 23px);
  /* Nudged down off the optical centre so it sits on the digits' baseline. */
  transform: translateY(calc(-50% + 6px));
  font-family: var(--font-stamp);
  font-size: 0.54rem;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  white-space: nowrap;
  color: var(--reel-engraved);
  text-shadow: 0 1px 0 var(--reel-engraved-hi);
  pointer-events: none;
  user-select: none;
}

.reel--sm .reel__unit {
  left: calc(50% + 17px);
  font-size: 0.48rem;
  transform: translateY(calc(-50% + 4px));
}

.reel__strip {
  position: absolute;
  top: 0;
  left: 50%;
  height: 100%;
}

.reel__cell {
  position: absolute;
  top: 0;
  height: 100%;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 1.55rem;
  color: var(--text-muted);
  user-select: none;
  transition: opacity 180ms ease, color 180ms ease;
}

/* While the drum is being turned by hand, JS restyles every cell each frame;
   leaving the fades on restarts eleven transitions per pointermove, which is
   enough to blank the drum on mobile WebKit. */
.reel--spinning .reel__cell {
  transition: none;
}

.reel--sm .reel__cell {
  font-size: 1.25rem;
}

.reel--xs .reel__cell {
  font-size: 0.95rem;
}

.reel--label .reel__cell {
  display: block;
  padding: 0 0.7rem;
  line-height: 42px;
  text-align: center;
  font-family: var(--font-stamp);
  font-weight: 400;
  font-size: 0.7rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.reel__cell--active {
  color: var(--accent-strong);
  text-shadow: 0 2px 0 rgba(0, 0, 0, 0.55), 0 0 14px rgba(216, 171, 72, 0.35);
}

/* Digits disappear into the drum housing rather than being cut off. */
.reel__fade {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 34%;
  pointer-events: none;
}

.reel__fade--left {
  left: 0;
  background: linear-gradient(90deg, var(--reel-housing) 8%, transparent 100%);
}

.reel__fade--right {
  right: 0;
  background: linear-gradient(270deg, var(--reel-housing) 8%, transparent 100%);
}

/* Brass detents marking the live slot. */
.reel--xs .reel__detent {
  border-left-width: 4px;
  border-right-width: 4px;
}

.reel--xs .reel__detent--top {
  border-top-width: 5px;
}

.reel--xs .reel__detent--bottom {
  border-bottom-width: 5px;
}

.reel__detent {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  width: 0;
  height: 0;
  pointer-events: none;
  border-left: 5px solid transparent;
  border-right: 5px solid transparent;
}

.reel__detent--top {
  top: 0;
  border-top: 6px solid var(--accent);
}

.reel__detent--bottom {
  bottom: 0;
  border-bottom: 6px solid var(--accent);
}

.reel__glass {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.09) 0%,
    rgba(255, 255, 255, 0.02) 38%,
    transparent 55%
  );
}

.reel__entry {
  width: 100%;
  height: 66px;
  text-align: center;
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 1.55rem;
  color: var(--accent-strong);
  background: var(--gauge-face);
  border: 1px solid var(--accent);
  border-radius: var(--r-well);
  box-shadow: inset 0 3px 8px rgba(0, 0, 0, 0.75);
  -moz-appearance: textfield;
}

.reel--sm .reel__entry {
  height: 50px;
  font-size: 1.25rem;
}

.reel--xs .reel__entry {
  height: 36px;
  font-size: 0.95rem;
}

.reel__entry::-webkit-outer-spin-button,
.reel__entry::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
</style>
