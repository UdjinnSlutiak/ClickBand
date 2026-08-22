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
        <label>
          <span class="eyebrow">{{ t('createRoom.tempoLabel') }}</span>
          <input v-model.number="tempo" type="number" min="40" max="240" required />
        </label>

        <label>
          <span class="eyebrow">{{ t('createRoom.timeSignatureLabel') }}</span>
          <select v-model="timeSignature">
            <option v-for="signature in timeSignatures" :key="signature" :value="signature">
              {{ signature }}
            </option>
          </select>
        </label>
      </div>

      <button type="submit" :disabled="loading">{{ t('createRoom.submit') }}</button>
    </form>

  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useLocalization } from '@/localization';
import { TIME_SIGNATURES } from '@/constants/timeSignatures';

defineProps<{
  loading: boolean;
}>();

const emit = defineEmits<{
  submit: [{ tempoBpm: number; timeSignature: string }];
}>();

const tempo = ref(120);
const timeSignature = ref(TIME_SIGNATURES[0]);
const timeSignatures = TIME_SIGNATURES;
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
  grid-template-columns: 1fr 1fr;
  gap: var(--sp-3);
}

label {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  color: var(--text-primary);
  min-width: 0;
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
