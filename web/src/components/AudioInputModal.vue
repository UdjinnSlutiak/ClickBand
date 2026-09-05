<template>
  <div class="modal-backdrop" @click.self="$emit('cancel')">
    <div class="modal plate" role="dialog" aria-modal="true">
      <header class="modal__head">
        <p class="eyebrow">{{ t('inputModal.eyebrow') }}</p>
        <h2>{{ t('inputModal.title') }}</h2>
        <p class="hint">{{ t('inputModal.hint') }}</p>
      </header>

      <p v-if="!devices.length" class="hint">{{ t('inputModal.empty') }}</p>

      <div v-else class="inputs">
        <button
          v-for="device in devices"
          :key="device.deviceId"
          type="button"
          class="input-row"
          @click="$emit('select', device.deviceId)"
        >
          <span class="icon-chip knob-surface knob-surface--plain">
            <Icon :icon="iconFor(device)" height="20" />
          </span>
          <strong>{{ labelFor(device) }}</strong>
        </button>
      </div>

      <footer class="modal__foot">
        <button type="button" class="lever ghost" @click="$emit('cancel')">
          {{ t('inputModal.cancel') }}
        </button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Icon } from '@iconify/vue';
import { useLocalization } from '@/localization';

const props = defineProps<{
  devices: MediaDeviceInfo[];
}>();

defineEmits<{
  select: [string];
  cancel: [];
}>();

const { t } = useLocalization();

/**
 * The platform reports a mixer, an interface and a built-in mic all as `audioinput`; only the
 * label tells them apart. Guessing an icon from it is cosmetic — the name is what to read.
 */
const LINE_MARKERS = /line|aux|mix|interface|usb|spdif|digital|stereo mix|what u hear|cable/i;

function iconFor(device: MediaDeviceInfo): string {
  return LINE_MARKERS.test(device.label) ? 'mdi:audio-input-stereo-minijack' : 'mdi:microphone';
}

function labelFor(device: MediaDeviceInfo): string {
  if (device.label) return device.label;
  // Labels stay blank until the page has been granted access at least once.
  return props.devices.indexOf(device) === 0
    ? t('inputModal.defaultDevice')
    : t('inputModal.unnamedDevice');
}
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
  max-width: 520px;
  width: 100%;
  max-height: 80vh;
  overflow-y: auto;
  padding: var(--sp-5);
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}

.modal__head h2 {
  font-size: 1.35rem;
  margin-top: 2px;
}

.hint {
  color: var(--text-muted);
  font-size: 0.85rem;
  margin-top: var(--sp-2);
}

.inputs {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}

/* One row per device: the label is long and matters, so it gets the width. */
.input-row {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  width: 100%;
  padding: var(--sp-3);
  text-align: left;
  border-radius: var(--r-well);
  border: 1px solid var(--surface-button-border-muted);
  background: var(--surface-glow);
  color: var(--text-primary);
  text-transform: none;
  letter-spacing: normal;
}

.input-row:hover {
  border-color: var(--accent);
  filter: brightness(1.08);
}

.input-row strong {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.icon-chip {
  width: 38px;
  height: 38px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  color: var(--knob-icon);
}

.modal__foot {
  display: flex;
  justify-content: flex-end;
}
</style>
