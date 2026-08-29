<template>
  <button
    type="button"
    class="knob-amp"
    :class="[
      `knob-amp--${tone}`,
      `knob-amp--${size}`,
      {
        tip: !tipHidden,
        'knob-amp--spin': spinning,
        'knob-amp--inactive': inactive,
        'tip--end': tipEnd,
        'tip--start': tipStart
      }
    ]"
    :data-tip="tipHidden ? null : label"
    :aria-label="label"
    :disabled="disabled"
    @click="press"
  >
    <!-- The turning part. Separate from the cap so the icon stays upright. -->
    <span
      class="knob-amp__face knob-surface"
      :class="{ 'knob-surface--dead': inactive || disabled }"
      aria-hidden="true"
      @animationend="spinning = false"
    />
    <span class="knob-amp__cap"><slot /></span>
  </button>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';

const props = withDefaults(
  defineProps<{
    label: string;
    disabled?: boolean;
    tone?: 'brass' | 'primary' | 'danger';
    size?: 'md' | 'sm';
    /** Powered-down look while staying pressable — for on/off knobs. */
    inactive?: boolean;
    tipEnd?: boolean;
    tipStart?: boolean;
    /** Mute the tooltip while something else is covering the knob. */
    tipHidden?: boolean;
    /** Bump this to spin the knob from outside, without a click. */
    spinSignal?: number;
  }>(),
  {
    disabled: false,
    tone: 'brass',
    size: 'md',
    inactive: false,
    tipEnd: false,
    tipStart: false,
    tipHidden: false,
    spinSignal: 0
  }
);

const emit = defineEmits<{ press: [] }>();

const spinning = ref(false);

/** Re-trigger cleanly if the knob turns again mid-spin. */
function turn() {
  spinning.value = false;
  requestAnimationFrame(() => {
    spinning.value = true;
  });
}

function press() {
  if (props.disabled) return;
  turn();
  emit('press');
}

watch(
  () => props.spinSignal,
  (next, previous) => {
    if (next !== previous) turn();
  }
);
</script>

<style scoped>
.knob-amp {
  position: relative;
  width: 56px;
  height: 56px;
  flex: 0 0 auto;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--knob-edge);
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  letter-spacing: normal;
  text-transform: none;
  text-shadow: none;
  color: var(--knob-icon);
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.5), 0 1px 0 rgba(247, 227, 176, 0.14);
  transition: transform 0.1s ease, box-shadow 0.15s ease, filter 0.15s ease;
}

.knob-amp--sm {
  width: 44px;
  height: 44px;
}

.knob-amp__face {
  position: absolute;
  inset: 0;
}

.knob-amp__cap {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  pointer-events: none;
}

.knob-amp:not(:disabled):hover {
  transform: translateY(-1px);
  filter: brightness(1.08);
  box-shadow: 0 6px 14px rgba(0, 0, 0, 0.55), 0 1px 0 rgba(247, 227, 176, 0.18);
}

.knob-amp:not(:disabled):active {
  transform: translateY(1px);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.5);
}

/* One full turn of the collar; the cap above it never rotates. */
.knob-amp--spin .knob-amp__face {
  animation: knob-turn 560ms cubic-bezier(0.34, 0.02, 0.2, 1);
}

@keyframes knob-turn {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.knob-amp:disabled {
  cursor: not-allowed;
  color: var(--surface-button-disabled-text);
  border-color: var(--surface-button-border-muted);
  box-shadow: none;
}

.knob-amp--inactive {
  color: var(--knob-dead-icon);
  border-color: var(--surface-button-border-muted);
  box-shadow: 0 3px 8px rgba(0, 0, 0, 0.45);
}

.knob-amp:focus-visible {
  outline: 2px solid var(--accent-strong);
  outline-offset: 3px;
}
</style>
