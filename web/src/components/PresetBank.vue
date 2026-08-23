<template>
  <section class="panel plate">
    <header class="panel__header">
      <p class="eyebrow">{{ t('presets.eyebrow') }}</p>
    </header>

    <div class="bank">
      <div v-for="(preset, index) in presets" :key="index" class="slot">
        <KnobButton
          size="sm"
          :label="labelFor(index)"
          :inactive="!preset && armedIndex !== index"
          :spin-signal="spinSignals[index]"
          @press="$emit('select', index)"
        >
          <span class="slot__number">{{ index + 1 }}</span>
        </KnobButton>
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
import KnobButton from './KnobButton.vue';
import { useLocalization } from '@/localization';
import type { Preset } from '@/types';

const props = defineProps<{
  presets: (Preset | null)[];
  /** Empty slot waiting for a tempo/signature to be committed into it. */
  armedIndex: number | null;
  /** Slot whose values are currently driving the room. */
  engagedIndex: number | null;
  /** Per-slot counters; bumping one turns that knob without a click. */
  spinSignals: number[];
}>();

defineEmits<{ select: [number] }>();

const { t } = useLocalization();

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

.bank {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--sp-3) var(--sp-2);
}

.slot {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-2);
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
