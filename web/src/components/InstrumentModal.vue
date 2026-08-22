<template>
  <div class="modal-backdrop">
    <div class="modal plate" role="dialog" aria-modal="true">
      <header class="modal__head">
        <p class="eyebrow">{{ t('instrumentModal.eyebrow') }}</p>
        <h2>{{ t('instrumentModal.title') }}</h2>
        <p class="hint">{{ t('instrumentModal.hint') }}</p>
      </header>

      <div class="tiles">
        <button
          v-for="instrument in instruments"
          :key="instrument.id"
          type="button"
          class="tile"
          @click="$emit('select', instrument)"
        >
          <div class="icon-chip" :style="{ background: instrument.color, color: instrument.textColor || '#f7e7c2' }">
            <Icon :icon="instrument.icon" height="28" />
          </div>
          <strong>{{ t(instrumentNameKey(instrument.id)) }}</strong>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Icon } from '@iconify/vue';
import type { InstrumentOption } from '@/constants/instruments';
import { useLocalization, instrumentNameKey } from '@/localization';

defineProps<{
  instruments: InstrumentOption[];
}>();

defineEmits<{
  select: [InstrumentOption];
}>();

const { t } = useLocalization();
</script>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: var(--modal-backdrop);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--sp-4);
  z-index: 1000;
}

.modal {
  max-width: 620px;
  width: 100%;
  padding: var(--sp-5);
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
  max-height: 90vh;
  overflow-y: auto;
}

.modal__head {
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--panel-border-soft);
}

.modal__head h2 {
  margin: 2px 0 0.35rem;
  font-size: 1.45rem;
}

.hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.92rem;
}

.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: var(--sp-3);
}

/* Equal-height tiles: icon chip, then label pinned to a shared baseline. */
.tile {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-start;
  gap: var(--sp-2);
  min-height: 116px;
  padding: var(--sp-3);
  border: 1px solid var(--tile-border);
  border-radius: var(--r-plate);
  background: var(--tile-bg);
  box-shadow: var(--tile-shadow);
  color: var(--text-primary);
  text-align: left;
  text-transform: none;
  letter-spacing: normal;
  text-shadow: none;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease, transform 0.15s ease;
}

.tile:hover {
  border-color: var(--accent);
  background: var(--tile-hover);
  transform: translateY(-2px);
  box-shadow: var(--tile-shadow);
  filter: none;
}

.tile:active {
  transform: translateY(0);
}

.tile strong {
  font-family: var(--font-display);
  font-size: 0.92rem;
  font-weight: 600;
  line-height: 1.25;
  color: var(--text-primary);
  margin-top: auto;
}

.icon-chip {
  width: 46px;
  height: 46px;
  border-radius: var(--r-hardware);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--chip-shadow);
  border: 1px solid var(--chip-border);
}

@media (max-width: 520px) {
  .modal {
    padding: var(--sp-4);
  }

  .tiles {
    grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
  }
}
</style>
