<template>
  <section class="console plate">
    <header class="console__head">
      <div class="nameplate">
        <p class="eyebrow">{{ t('metronome.eyebrow') }}</p>
        <h2 class="nameplate__id">{{ formatRoomId(roomState?.roomId) }}</h2>
      </div>

      <SyncStatusBadge
        :status="connectionStatus"
        :drift-ms="driftMs"
        :sync-accuracy-ms="syncAccuracyMs"
        :max-drift-ms="maxDriftMs"
      />
    </header>

    <template v-if="roomState">
      <!-- The movement: beats of the bar as brass lamps. -->
      <div class="movement riveted">
        <div class="movement__lamps" role="img" :aria-label="beatAriaLabel">
          <span
            v-for="beat in accentPattern.length"
            :key="beat"
            class="lamp"
            :class="[
              `lamp--a${accentPattern[beat - 1]}`,
              { 'lamp--lit': currentBeat === beat }
            ]"
          />
        </div>
      </div>

      <div class="readouts">
        <div class="dial riveted">
          <p class="eyebrow">{{ t('metronome.tempoLabel') }}</p>
          <ReelControl
            v-model="bpmModel"
            :values="tempoValues"
            :aria-label="t('metronome.tempoLabel')"
            :unit="t('metronome.bpmLabel')"
            :disabled="isBusy"
            editable
          />
        </div>

        <div class="dial riveted">
          <p class="eyebrow">{{ t('metronome.timeSignatureLabel') }}</p>
          <div class="signature">
            <ReelControl
              v-model="numeratorModel"
              :values="NUMERATORS"
              :aria-label="t('metronome.beatsPerBar')"
              :disabled="isBusy"
              size="sm"
            />
            <span class="signature__bar" aria-hidden="true" />
            <ReelControl
              v-model="denominatorModel"
              :values="DENOMINATORS"
              :aria-label="t('metronome.beatUnit')"
              :disabled="isBusy"
              size="sm"
            />
          </div>
        </div>

        <KnobButton
          class="readouts__apply"
          tone="primary"
          tip-end
          :label="t('metronome.applyChanges')"
          :disabled="isBusy || !hasPendingChanges"
          @press="applyChanges"
        >
          <Icon icon="mdi:check-bold" height="21" />
        </KnobButton>
      </div>

      <div class="levers">
        <button class="lever" :disabled="isBusy || isRunning" @click="$emit('start')">
          {{ t('metronome.start') }}
        </button>
        <button class="lever ghost" :disabled="isBusy || !isRunning" @click="$emit('stop')">
          {{ t('metronome.stop') }}
        </button>
      </div>

      <footer class="console__footer">
      <KnobButton
        tip-start
        :inactive="!audioReady"
        :label="audioReady ? t('metronome.soundEnabled') : t('metronome.enableSound')"
        @press="$emit('toggle-audio', !audioReady)"
      >
        <Icon :icon="audioReady ? 'mdi:volume-high' : 'mdi:volume-off'" height="20" />
      </KnobButton>

      <div class="secondary-actions">
        <KnobButton :label="t('metronome.shareRoom')" @press="$emit('share')">
          <Icon icon="mdi:share-variant" height="20" />
        </KnobButton>
        <KnobButton :label="t('metronome.changeInstrument')" @press="$emit('change-instrument')">
          <Icon :icon="instrumentIcon" height="20" />
        </KnobButton>
        <KnobButton
          tone="danger"
          tip-end
          :label="t('metronome.leaveRoom')"
          @press="$emit('leave')"
        >
          <Icon icon="mdi:logout" height="20" />
        </KnobButton>
      </div>
      </footer>
    </template>

    <p v-else class="empty">{{ t('metronome.emptyState') }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ConnectionStatus, RoomState } from '@/types';
import { Icon } from '@iconify/vue';
import SyncStatusBadge from './SyncStatusBadge.vue';
import ReelControl from './ReelControl.vue';
import KnobButton from './KnobButton.vue';
import { accentPatternFor, parseSignature } from '@/services/meter';
import { useLocalization } from '@/localization';

const props = defineProps<{
  roomState: RoomState | null;
  connectionStatus: ConnectionStatus;
  driftMs: number | null;
  syncAccuracyMs?: number | null;
  maxDriftMs?: number;
  isBusy: boolean;
  currentBeat?: number | null;
  audioReady: boolean;
  /** Icon of the instrument currently chosen — the swap button shows what you are. */
  instrumentIcon?: string;
}>();

const emit = defineEmits<{
  start: [];
  stop: [];
  'tempo-change': [number];
  'toggle-audio': [boolean];
  share: [];
  'change-instrument': [];
  leave: [];
  'time-signature-change': [string];
}>();

const TEMPO_MIN = 40;
const TEMPO_MAX = 240;
const TEMPO_STEP = 1;

/** Beats per bar, and the note value that gets the beat. */
const NUMERATORS = Array.from({ length: 12 }, (_, i) => i + 1);
const DENOMINATORS = [1, 2, 4, 8, 16];
const tempoValues = Array.from({ length: TEMPO_MAX - TEMPO_MIN + 1 }, (_, i) => TEMPO_MIN + i);

const bpmModel = ref(props.roomState?.tempoBpm ?? 120);
const numeratorModel = ref(parseSignature(props.roomState?.timeSignature)[0]);
const denominatorModel = ref(parseSignature(props.roomState?.timeSignature)[1]);
const { t } = useLocalization();

/** Both reels stage their value locally; nothing reaches the server until the knob turns. */
const pendingSignature = computed(() => `${numeratorModel.value}/${denominatorModel.value}`);

const hasPendingChanges = computed(
  () =>
    bpmModel.value !== props.roomState?.tempoBpm ||
    pendingSignature.value !== props.roomState?.timeSignature
);

function applyChanges() {
  if (bpmModel.value !== props.roomState?.tempoBpm) {
    emit('tempo-change', bpmModel.value);
  }
  if (pendingSignature.value !== props.roomState?.timeSignature) {
    emit('time-signature-change', pendingSignature.value);
  }
}

const isRunning = computed(() => props.roomState?.status === 1);
const instrumentIcon = computed(() => props.instrumentIcon || 'mdi:music-note');

/** Beats in the bar, from the signature numerator — drives the lamp row. */
const accentPattern = computed(() =>
  accentPatternFor(parseSignature(props.roomState?.timeSignature)[0])
);


const beatAriaLabel = computed(() =>
  props.currentBeat
    ? t('metronome.beatLabel', { count: props.currentBeat })
    : t('metronome.stateStopped')
);

watch(
  () => props.roomState?.tempoBpm,
  (next) => {
    if (typeof next === 'number') {
      bpmModel.value = next;
    }
  }
);

watch(
  () => props.roomState?.timeSignature,
  (next) => {
    if (typeof next === 'string' && next.length > 0) {
      const [num, den] = parseSignature(next);
      numeratorModel.value = num;
      denominatorModel.value = den;
    }
  }
);

function formatRoomId(id?: string | null): string {
  if (!id) {
    return t('metronome.noRoom');
  }
  if (id.length <= 8) {
    return id;
  }
  return `${id.slice(0, 4)}…${id.slice(-4)}`;
}

</script>

<style scoped>
.console {
  padding: var(--sp-5);
  display: flex;
  flex-direction: column;
  gap: var(--sp-5);
}

/* --- Nameplate header ---------------------------------------------------- */
.console__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--sp-4);
  flex-wrap: wrap;
  padding-bottom: var(--sp-4);
  border-bottom: 1px solid var(--panel-border-soft);
}

.nameplate {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.nameplate__id {
  font-size: 1.6rem;
  letter-spacing: 0.06em;
  color: var(--accent-strong);
  line-height: 1.1;
}

/* --- The movement: hero beat gauge --------------------------------------- */
.movement {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-4);
  padding: var(--sp-5) var(--sp-4);
  border-radius: var(--r-plate);
  background: var(--gauge-face);
  border: 1px solid var(--panel-border-soft);
  box-shadow: inset 0 3px 12px rgba(0, 0, 0, 0.6), inset 0 -1px 0 rgba(247, 227, 176, 0.1);
}

.movement__lamps {
  display: flex;
  gap: var(--sp-3);
  flex-wrap: wrap;
  justify-content: center;
}

.lamp {
  --lamp-glass: var(--lamp-glass-off);
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: 1px solid var(--knob-edge);
  background-image:
    radial-gradient(circle closest-side at 37% 27%, rgba(255, 255, 255, 0.5), transparent 33%),
    var(--lamp-glass),
    repeating-conic-gradient(
      from 0deg,
      var(--knob-ridge-hi) 0deg 5deg,
      var(--knob-ridge-lo) 5deg 10deg
    );
  box-shadow:
    inset 0 -1px 3px rgba(0, 0, 0, 0.55),
    inset 0 1px 1px rgba(255, 240, 205, 0.25),
    0 2px 5px rgba(0, 0, 0, 0.5);
  transition: box-shadow 110ms linear, transform 110ms linear;
}

.lamp--a1 {
  width: 28px;
  height: 28px;
}

.lamp--a0 {
  width: 23px;
  height: 23px;
}

/* Powered: the jewel lights and throws a bloom onto the panel. */
.lamp--lit {
  --lamp-glass: var(--lamp-glass-on);
  box-shadow:
    inset 0 -1px 3px rgba(0, 0, 0, 0.4),
    inset 0 1px 2px rgba(255, 250, 225, 0.45),
    0 0 16px 3px var(--lamp-bloom),
    0 2px 5px rgba(0, 0, 0, 0.5);
  transform: scale(1.08);
}

.lamp--a2.lamp--lit {
  --lamp-glass: var(--lamp-glass-accent);
  box-shadow:
    inset 0 -1px 3px rgba(0, 0, 0, 0.4),
    inset 0 1px 2px rgba(255, 250, 225, 0.5),
    0 0 20px 4px var(--lamp-bloom-accent),
    0 2px 5px rgba(0, 0, 0, 0.5);
  transform: scale(1.14);
}

/* --- Readouts ------------------------------------------------------------ */
.readouts {
  display: grid;
  grid-template-columns: 1.4fr 1fr auto;
  gap: var(--sp-4);
  align-items: start; /* stops the short card stretching into a void */
}

/* One commit for both cards, so it sits beside them rather than inside either. */
.readouts__apply {
  align-self: center;
}

.dial {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  padding: var(--sp-4);
  border-radius: var(--r-plate);
  background: var(--surface-glow);
  border: 1px solid var(--surface-button-border-muted);
  box-shadow: inset 0 1px 0 rgba(247, 227, 176, 0.08);
}

/* The two reels read as one fraction, split by a brass rule. */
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





/* The commit knob: brass and bright when there is something to apply. */


/* --- Levers -------------------------------------------------------------- */
.levers {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--sp-3);
}

.lever {
  padding: 0.85rem 1rem;
  font-size: 0.95rem;
  letter-spacing: 0.18em;
}

.ghost {
  background: var(--ghost-bg);
  color: var(--accent-strong);
  border: 1px solid var(--ghost-border);
  box-shadow: var(--ghost-shadow);
  text-shadow: none;
}

.ghost:not(:disabled):hover {
  filter: brightness(1.15);
  box-shadow: var(--ghost-shadow);
}

.ghost:disabled {
  background: var(--surface-button-disabled);
  border-color: var(--surface-button-border-muted);
  color: var(--surface-button-disabled-text);
  box-shadow: none;
}

/* --- Secondary actions: equal widths, flush edges ------------------------ */
/* Sound state on the left, room actions on the right: one balanced row. */
.console__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-4);
  flex-wrap: wrap;
  padding-top: var(--sp-4);
  border-top: 1px solid var(--panel-border-soft);
}

.secondary-actions {
  display: flex;
  gap: var(--sp-4);
}

.secondary {
  position: relative;
  background: var(--secondary-bg);
  border: 1px solid var(--secondary-border);
  color: var(--accent-strong);
  box-shadow: var(--surface-button-shadow);
  text-shadow: none;
}

/* Tiny swap glyph so the instrument icon reads as "change", not just "you". */
.secondary__swap {
  position: absolute;
  right: 3px;
  bottom: 3px;
  display: grid;
  place-items: center;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  color: var(--button-text);
  background: var(--button-gradient);
  border: 1px solid var(--accent-dark);
}

.secondary:not(:disabled):hover {
  filter: brightness(1.15);
  box-shadow: var(--surface-button-shadow);
}

.secondary:disabled {
  background: var(--surface-button-disabled);
  border-color: var(--surface-button-border-muted);
  color: var(--surface-button-disabled-text);
  box-shadow: none;
}

.secondary--danger {
  background: var(--danger-button-bg);
  border-color: var(--danger-button-border);
  color: var(--danger);
}

.empty {
  color: var(--text-muted);
  margin: 0;
}

/* --- Responsive ---------------------------------------------------------- */
@media (max-width: 640px) {
  .console {
    padding: var(--sp-4);
    gap: var(--sp-4);
  }

  .console__head {
    align-items: flex-start;
  }

  .readouts {
    grid-template-columns: 1fr;
    justify-items: stretch;
  }

  .readouts__apply {
    justify-self: center;
  }

}
</style>
