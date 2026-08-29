<template>
  <section class="panel plate">
    <header class="panel__header">
      <p class="eyebrow">{{ t('presets.eyebrow') }}</p>
      <p class="panel__hint">{{ t('presets.holdHint') }}</p>
    </header>

    <div ref="bankEl" class="bank">
      <div
        v-for="(preset, index) in presets"
        :key="index"
        class="slot"
        :class="{ 'slot--armed': armedIndex === index, 'slot--holdable': !!preset }"
        @click.capture="onClickCapture"
      >
        <!-- Hold the knob, then slide onto one of these and let go. -->
        <div
          v-if="openIndex === index"
          :ref="(el) => (menuEl = el as HTMLElement | null)"
          class="menu riveted"
          role="menu"
          :style="{ '--menu-shift': `${menuShift}px` }"
        >
          <div
            :ref="(el) => (editEl = el as HTMLElement | null)"
            class="menu__option"
            :class="{ 'menu__option--hot': hovered === 'edit' }"
          >
            <KnobButton
              size="sm"
              tone="primary"
              tip-hidden
              :label="t('presets.edit')"
              @press="choose('edit')"
            >
              <Icon icon="mdi:pencil" height="18" />
            </KnobButton>
          </div>
          <div
            :ref="(el) => (clearEl = el as HTMLElement | null)"
            class="menu__option"
            :class="{ 'menu__option--hot': hovered === 'clear' && !!preset }"
          >
            <KnobButton
              size="sm"
              tone="danger"
              tip-hidden
              :label="t('presets.clear')"
              :disabled="!preset"
              @press="choose('clear')"
            >
              <Icon icon="mdi:backspace-outline" height="18" />
            </KnobButton>
          </div>
        </div>

        <div
          class="slot__knob"
          @pointerdown="onPointerDown($event, index)"
          @contextmenu="onContextMenu($event, index)"
        >
          <KnobButton
            size="sm"
            :label="labelFor(index)"
            :inactive="!preset && armedIndex !== index"
            :spin-signal="spinSignals[index]"
            :tip-hidden="openIndex === index"
            @press="$emit('select', index)"
          >
            <span class="slot__number">{{ index + 1 }}</span>
          </KnobButton>
        </div>

        <span
          class="jewel-lamp slot__lamp"
          :class="{ 'jewel-lamp--lit': engagedIndex === index }"
          aria-hidden="true"
        />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue';
import { Icon } from '@iconify/vue';
import KnobButton from './KnobButton.vue';
import { useLocalization } from '@/localization';
import type { Preset } from '@/types';

const props = defineProps<{
  presets: (Preset | null)[];
  /** Slot whose values are on the reels, waiting to be committed back into it. */
  armedIndex: number | null;
  /** Slot whose values are currently driving the room. */
  engagedIndex: number | null;
  /** Per-slot counters; bumping one turns that knob without a click. */
  spinSignals: number[];
}>();

const emit = defineEmits<{
  select: [number];
  edit: [number];
  clear: [number];
}>();

const { t } = useLocalization();

/* --- Hold to choose -------------------------------------------------------
   Hold a filled knob: after HOLD_MS a two-option menu rises above it, edit on
   the left and clear on the right. Slide onto one and release to pick it;
   release anywhere else and nothing happens. Right-click opens the same menu
   for mouse users, and then the options are ordinary buttons. Empty slots have
   nothing to edit or clear, so they never open a menu — a plain press fills
   them straight from the reels.

   The drag is tracked on window rather than through setPointerCapture: capture
   retargets pointerup to the capturing element, which moves the click off the
   knob's own button and swallows the ordinary press.
   -------------------------------------------------------------------------- */
type Choice = 'edit' | 'clear';

const HOLD_MS = 420;
/** Move further than this before the hold lands and it was a drag, not a press. */
const MOVE_SLOP_PX = 8;
/** Touch targets are forgiving: the finger covers the option it is aiming at. */
const HIT_PAD_PX = 8;

const openIndex = ref<number | null>(null);
const hovered = ref<Choice | null>(null);
const bankEl = ref<HTMLElement | null>(null);
const menuEl = ref<HTMLElement | null>(null);
/** Nudge that keeps the menu of an edge slot inside the bank. */
const menuShift = ref(0);
const editEl = ref<HTMLElement | null>(null);
const clearEl = ref<HTMLElement | null>(null);

let holdTimer: number | null = null;
let gestureIndex: number | null = null;
let downX = 0;
let downY = 0;
/** True while the menu is being steered by the pointer that opened it. */
let picking = false;
/** A hold consumed the gesture, so the click it leaves behind must not reach the knob. */
let swallowClick = false;

function cancelHold() {
  if (holdTimer !== null) {
    window.clearTimeout(holdTimer);
    holdTimer = null;
  }
}

function endGesture() {
  cancelHold();
  gestureIndex = null;
  window.removeEventListener('pointermove', onPointerMove, true);
  window.removeEventListener('pointerup', onPointerUp, true);
  window.removeEventListener('pointercancel', onPointerCancel, true);
}

function closeMenu() {
  openIndex.value = null;
  hovered.value = null;
  picking = false;
  document.removeEventListener('pointerdown', onOutsidePointerDown as EventListener, true);
}

async function openMenu(index: number) {
  openIndex.value = index;
  hovered.value = null;
  menuShift.value = 0;
  document.addEventListener('pointerdown', onOutsidePointerDown as EventListener, true);

  // The menu is wider than the knob it hangs off, so the ones at either end of the
  // bank would otherwise hang past the panel — and off the screen on a phone.
  await nextTick();
  if (!menuEl.value || !bankEl.value) return;
  const menu = menuEl.value.getBoundingClientRect();
  const bank = bankEl.value.getBoundingClientRect();
  if (menu.left < bank.left) {
    menuShift.value = bank.left - menu.left;
  } else if (menu.right > bank.right) {
    menuShift.value = bank.right - menu.right;
  }
}

/**
 * Any press outside dismisses the menu — but not one on the menu itself, which would
 * pull the option out of the DOM before its own click could land.
 */
function onOutsidePointerDown(event: PointerEvent) {
  if (picking) return;
  if (menuEl.value?.contains(event.target as Node)) return;
  closeMenu();
}

function optionUnder(x: number, y: number): Choice | null {
  const targets: [Choice, HTMLElement | null][] = [
    ['edit', editEl.value],
    ['clear', clearEl.value]
  ];
  for (const [choice, el] of targets) {
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (
      x >= rect.left - HIT_PAD_PX &&
      x <= rect.right + HIT_PAD_PX &&
      y >= rect.top - HIT_PAD_PX &&
      y <= rect.bottom + HIT_PAD_PX
    ) {
      return choice;
    }
  }
  return null;
}

function commit(choice: Choice, index: number) {
  // Nothing to wipe out of a slot that is already empty.
  if (choice === 'clear' && !props.presets[index]) return;
  emit(choice, index);
}

function choose(choice: Choice) {
  const index = openIndex.value;
  closeMenu();
  if (index !== null) commit(choice, index);
}

function onPointerDown(event: PointerEvent, index: number) {
  // Right-click has its own path; only the primary button arms a hold.
  if (event.button !== 0) return;
  // Nothing to edit or clear in an empty slot, so it stays a plain press.
  if (!props.presets[index]) return;
  if (openIndex.value !== null) closeMenu();

  swallowClick = false;
  gestureIndex = index;
  downX = event.clientX;
  downY = event.clientY;
  window.addEventListener('pointermove', onPointerMove, true);
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('pointercancel', onPointerCancel, true);

  holdTimer = window.setTimeout(() => {
    holdTimer = null;
    swallowClick = true;
    picking = true;
    openMenu(index);
  }, HOLD_MS);
}

function onContextMenu(event: MouseEvent, index: number) {
  if (!props.presets[index]) return;
  event.preventDefault();
  openMenu(index);
}

function onPointerMove(event: PointerEvent) {
  if (picking) {
    hovered.value = optionUnder(event.clientX, event.clientY);
    return;
  }
  if (holdTimer === null) return;
  if (
    Math.abs(event.clientX - downX) > MOVE_SLOP_PX ||
    Math.abs(event.clientY - downY) > MOVE_SLOP_PX
  ) {
    cancelHold();
  }
}

function onPointerUp(event: PointerEvent) {
  const index = gestureIndex;
  endGesture();
  if (!picking || index === null) return;

  const choice = optionUnder(event.clientX, event.clientY);
  if (!choice) {
    // Let go without sliding anywhere: leave the menu up so it can simply be tapped.
    picking = false;
    hovered.value = null;
    return;
  }

  closeMenu();
  commit(choice, index);
}

function onPointerCancel() {
  endGesture();
  if (picking) closeMenu();
}

function onClickCapture(event: MouseEvent) {
  if (!swallowClick) return;
  swallowClick = false;
  event.stopPropagation();
  event.preventDefault();
}

onBeforeUnmount(() => {
  endGesture();
  document.removeEventListener('pointerdown', onOutsidePointerDown as EventListener, true);
});

function labelFor(index: number): string {
  const preset = props.presets[index];
  if (!preset) {
    return t('presets.empty', { index: index + 1 });
  }
  return t('presets.filled', {
    index: index + 1,
    tempo: preset.tempoBpm,
    signature: `${preset.numerator}/${preset.denominator}`
  });
}
</script>

<style scoped>
.panel {
  padding: var(--sp-5);
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}

.panel__header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--sp-4);
  flex-wrap: wrap;
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--panel-border-soft);
}

.panel__hint {
  font-size: 0.72rem;
  color: var(--text-muted);
}

.bank {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--sp-3) var(--sp-2);
}

.slot {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-2);
  -webkit-touch-callout: none;
  user-select: none;
}

/* The hold turns into a drag, so the browser must not claim the gesture first.
   Only filled slots hold, so empty ones stay ordinary places to scroll from. */
.slot--holdable {
  touch-action: none;
}

.slot__knob {
  display: flex;
  border-radius: 50%;
}

.slot__number {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 0.9rem;
  line-height: 1;
  color: inherit;
}

.slot__lamp {
  width: 12px;
  height: 12px;
}

/* The slot whose values are sitting on the reels, waiting for approve. */
.slot--armed .slot__knob {
  box-shadow: 0 0 0 2px var(--accent-strong), 0 0 12px rgba(216, 171, 72, 0.4);
}

/* --- Hold menu ----------------------------------------------------------- */
/* A little bolted-on plate, square-cornered with a rivet at each corner. The
   padding is what keeps those rivets off the knobs sitting inside. */
.menu {
  position: absolute;
  left: 50%;
  bottom: calc(100% - 8px);
  z-index: 5;
  display: flex;
  gap: var(--sp-2);
  padding: 14px;
  --rivet-inset: 5px;
  border-radius: 0;
  background: var(--plate-face);
  border: 1px solid var(--panel-border-soft);
  box-shadow: var(--plate-edge), 0 10px 22px rgba(0, 0, 0, 0.55);
  transform: translateX(calc(-50% + var(--menu-shift, 0px)));
  animation: menu-rise 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

@keyframes menu-rise {
  from {
    opacity: 0;
    transform: translate(calc(-50% + var(--menu-shift, 0px)), 6px);
  }
  to {
    opacity: 1;
    transform: translate(calc(-50% + var(--menu-shift, 0px)), 0);
  }
}

/* A collar around the knob, so the highlight can ring it without restyling it. */
.menu__option {
  display: flex;
  border-radius: 50%;
  transition: transform 120ms ease, box-shadow 120ms ease;
}

/* Lit while the finger is over it, so you can see what releasing will pick. */
.menu__option--hot {
  transform: scale(1.1);
  box-shadow: 0 0 0 2px var(--accent-strong), 0 0 14px rgba(216, 171, 72, 0.45);
}

@media (max-width: 640px) {
  .panel {
    padding: var(--sp-4);
  }

  .bank {
    justify-content: center;
    gap: var(--sp-3);
  }
}
</style>
