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
      <div class="movement" :data-running="isRunning">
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
        <p class="movement__state">
          <span class="movement__dot" />
          {{ isRunning ? t('metronome.stateRunning') : t('metronome.stateStopped') }}
        </p>
      </div>

      <div class="readouts">
        <div class="dial">
          <p class="eyebrow">{{ t('metronome.tempoLabel') }}</p>
          <ReelControl
            v-model="bpmModel"
            :values="tempoValues"
            :aria-label="t('metronome.tempoLabel')"
            :disabled="isBusy"
            editable
          />
          <div class="dial__crank">
            <span class="dial__unit">{{ t('metronome.bpmLabel') }}</span>
            <button
              type="button"
              class="knob knob--apply tip tip--end"
              :data-tip="t('metronome.applyTempo')"
              :aria-label="t('metronome.applyTempo')"
              :disabled="isBusy || bpmModel === roomState.tempoBpm"
              @click="$emit('tempo-change', bpmModel)"
            >
              <Icon icon="mdi:check-bold" height="19" />
            </button>
          </div>
        </div>

        <div class="dial">
          <p class="eyebrow">{{ t('metronome.timeSignatureLabel') }}</p>
          <div class="signature">
            <ReelControl
              v-model="numeratorModel"
              :values="NUMERATORS"
              :aria-label="t('metronome.beatsPerBar')"
              :disabled="isBusy"
              size="sm"
              @change="commitSignature"
            />
            <span class="signature__bar" aria-hidden="true" />
            <ReelControl
              v-model="denominatorModel"
              :values="DENOMINATORS"
              :aria-label="t('metronome.beatUnit')"
              :disabled="isBusy"
              size="sm"
              @change="commitSignature"
            />
          </div>
        </div>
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
      <label
        class="sound tip tip--start"
        :data-tip="audioReady ? t('metronome.soundEnabled') : t('metronome.enableSound')"
      >
        <input
          type="checkbox"
          :checked="audioReady"
          :aria-label="audioReady ? t('metronome.soundEnabled') : t('metronome.enableSound')"
          @change="emitSoundToggle"
        />
        <span class="sound__track">
          <span class="sound__thumb">
            <Icon :icon="audioReady ? 'mdi:volume-high' : 'mdi:volume-off'" height="13" />
          </span>
        </span>
      </label>

      <div class="secondary-actions">
        <button
          class="secondary icon-button tip"
          type="button"
          :data-tip="t('metronome.shareRoom')"
          :aria-label="t('metronome.shareRoom')"
          @click="$emit('share')"
        >
          <Icon icon="mdi:share-variant" height="20" />
        </button>
        <button
          class="secondary icon-button tip"
          type="button"
          :data-tip="t('metronome.changeInstrument')"
          :aria-label="t('metronome.changeInstrument')"
          @click="$emit('change-instrument')"
        >
          <Icon :icon="instrumentIcon" height="20" />
          <span class="secondary__swap" aria-hidden="true">
            <Icon icon="mdi:swap-horizontal" height="11" />
          </span>
        </button>
        <button
          class="secondary secondary--danger icon-button tip tip--end"
          type="button"
          :data-tip="t('metronome.leaveRoom')"
          :aria-label="t('metronome.leaveRoom')"
          @click="$emit('leave')"
        >
          <Icon icon="mdi:logout" height="20" />
        </button>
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

/** Reels settle independently, so only tell the server once a reel comes to rest. */
function commitSignature() {
  const next = `${numeratorModel.value}/${denominatorModel.value}`;
  if (next !== props.roomState?.timeSignature) {
    emit('time-signature-change', next);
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

function emitSoundToggle(event: Event) {
  const target = event.target as HTMLInputElement;
  emit('toggle-audio', target.checked);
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
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--lamp-off);
  border: 1px solid var(--chip-border);
  box-shadow: var(--chip-shadow);
  transition: background 90ms linear, box-shadow 90ms linear, transform 90ms linear;
}

.lamp--lit {
  background: var(--lamp-on);
  box-shadow: 0 0 14px 2px rgba(216, 171, 72, 0.55), inset 0 -2px 4px rgba(0, 0, 0, 0.3);
  transform: scale(1.12);
}

.lamp--a1 {
  width: 28px;
  height: 28px;
}

.lamp--a0 {
  width: 22px;
  height: 22px;
}

.lamp--a2.lamp--lit {
  background: var(--lamp-accent);
  box-shadow: 0 0 18px 3px rgba(180, 112, 61, 0.7), inset 0 -2px 4px rgba(0, 0, 0, 0.3);
  transform: scale(1.2);
}

.lamp--a2:not(.lamp--lit),
.lamp--a1:not(.lamp--lit) {
  border-color: var(--panel-border-strong);
}


.movement__state {
  margin: 0;
  font-family: var(--font-stamp);
  font-size: 0.7rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
}

.movement__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-muted);
  opacity: 0.6;
}

.movement[data-running='true'] .movement__state {
  color: var(--success);
}

.movement[data-running='true'] .movement__dot {
  background: var(--success);
  opacity: 1;
  box-shadow: 0 0 8px var(--success);
}

/* --- Readouts ------------------------------------------------------------ */
.readouts {
  display: grid;
  grid-template-columns: 1.4fr 1fr;
  gap: var(--sp-4);
  align-items: start; /* stops the short card stretching into a void */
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

.dial__unit {
  font-family: var(--font-stamp);
  font-size: 0.72rem;
  letter-spacing: 0.16em;
  color: var(--text-muted);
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

.dial__crank {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}

.knob {
  flex: 0 0 auto;
  width: 38px;
  height: 38px;
  padding: 0;
  border-radius: 50%;
  font-size: 1.15rem;
  line-height: 1;
  letter-spacing: 0;
  background: radial-gradient(circle at 38% 30%, var(--m-brass-300), var(--m-brass-500) 55%, var(--m-brass-700));
  color: var(--button-text);
  border: 1px solid var(--accent-dark);
  box-shadow: inset 0 1px 0 rgba(255, 240, 200, 0.5), 0 3px 8px rgba(0, 0, 0, 0.5);
}

.knob:disabled {
  background: var(--surface-button-disabled);
  color: var(--surface-button-disabled-text);
  box-shadow: none;
}

/* The commit knob: brass and bright when there is something to apply. */
.knob--apply {
  background: var(--button-gradient);
  border-color: var(--accent-dark);
  color: var(--button-text);
}

.knob--apply:disabled {
  background: var(--surface-button-disabled);
  color: var(--surface-button-disabled-text);
  border-color: var(--surface-button-border-muted);
  box-shadow: none;
}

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

/* --- Sound switch -------------------------------------------------------- */
.sound {
  display: inline-flex;
  align-items: center;
  cursor: pointer;
  user-select: none;
}

.sound input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
}

.sound__track {
  position: relative;
  width: 58px;
  height: 30px;
  border-radius: 999px;
  background: var(--switch-track);
  border: 1px solid var(--control-border);
  box-shadow: inset 0 2px 5px rgba(0, 0, 0, 0.7);
  transition: background 0.2s ease, border-color 0.2s ease;
  flex: 0 0 auto;
}

.sound__thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: var(--button-text);
  background: var(--switch-thumb);
  border: 1px solid var(--accent-dark);
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.6);
  transition: transform 0.2s ease;
}

.sound input:checked + .sound__track {
  background: var(--success-bg);
  border-color: var(--success-border);
}

.sound input:checked + .sound__track .sound__thumb {
  transform: translateX(28px);
}

.sound input:focus-visible + .sound__track {
  outline: 2px solid var(--accent-strong);
  outline-offset: 2px;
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
  gap: var(--sp-3);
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
  }

}
</style>
