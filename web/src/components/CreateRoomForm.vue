<template>
  <section class="panel plate">
    <header class="panel__header">
      <div>
        <p class="eyebrow">{{ t('createRoom.eyebrow') }}</p>
        <h2>{{ t('createRoom.title') }}</h2>
      </div>
    </header>

    <form class="form-grid" @submit.prevent="emitSubmit">
      <div class="field-row">
        <div class="dial riveted">
          <p class="eyebrow">{{ t('createRoom.tempoLabel') }}</p>
          <ReelControl
            v-model="tempo"
            :values="TEMPO_VALUES"
            :aria-label="t('createRoom.tempoLabel')"
            :unit="t('metronome.bpmLabel')"
            :disabled="loading"
            editable
          />
        </div>

        <div class="dial riveted">
          <p class="eyebrow">{{ t('createRoom.timeSignatureLabel') }}</p>
          <!-- The two reels read as one fraction, split by a brass rule. -->
          <div class="signature">
            <ReelControl
              v-model="numerator"
              :values="NUMERATORS"
              :aria-label="t('metronome.beatsPerBar')"
              :disabled="loading"
              size="sm"
            />
            <span class="signature__bar" aria-hidden="true" />
            <ReelControl
              v-model="denominator"
              :values="DENOMINATORS"
              :aria-label="t('metronome.beatUnit')"
              :disabled="loading"
              size="sm"
            />
          </div>
        </div>
      </div>

      <button type="submit" :disabled="loading">{{ t('createRoom.submit') }}</button>
    </form>

  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import ReelControl from './ReelControl.vue';
import { useLocalization } from '@/localization';
import { DENOMINATORS, NUMERATORS, TEMPO_VALUES } from '@/constants/meter';

defineProps<{
  loading: boolean;
}>();

const emit = defineEmits<{
  submit: [{ tempoBpm: number; timeSignature: string }];
}>();

const tempo = ref(120);
const numerator = ref(4);
const denominator = ref(4);
const timeSignature = computed(() => `${numerator.value}/${denominator.value}`);
const { t } = useLocalization();

function emitSubmit() {
  emit('submit', {
    tempoBpm: tempo.value,
    timeSignature: timeSignature.value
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
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--panel-border-soft);
}

.panel__header h2 {
  font-size: 1.45rem;
  margin-top: 2px;
}

.form-grid {
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}

/* Two short fields belong side by side, not stacked full-bleed. */
.field-row {
  display: grid;
  grid-template-columns: 1.4fr 1fr;
  gap: var(--sp-3);
  align-items: start; /* stops the short card stretching into a void */
}

/* Same housing the in-room reels sit in, so the two screens read as one machine. */
.dial {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  padding: var(--sp-4);
  border-radius: var(--r-plate);
  background: var(--surface-glow);
  border: 1px solid var(--surface-button-border-muted);
  box-shadow: inset 0 1px 0 rgba(247, 227, 176, 0.08);
  min-width: 0;
}

.signature {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}

.signature__bar {
  height: 2px;
  border-radius: 1px;
  background: linear-gradient(90deg, transparent, var(--accent) 15%, var(--accent) 85%, transparent);
  opacity: 0.75;
}

@media (max-width: 520px) {
  .panel {
    padding: var(--sp-4);
  }

  .field-row {
    grid-template-columns: 1fr;
  }
}
</style>
