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
            class="lamp jewel-lamp"
            :class="[
              `lamp--a${accentPattern[beat - 1]}`,
              {
                'jewel-lamp--lit': currentBeat === beat,
                'jewel-lamp--accent': accentPattern[beat - 1] === 2
              }
            ]"
          />
        </div>
      </div>

      <div class="readouts">
        <div class="dial riveted">
          <p class="eyebrow">{{ t('metronome.tempoLabel') }}</p>
          <ReelControl
            v-model="bpmModel"
            :values="TEMPO_VALUES"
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
          :label="approveLabel"
          :disabled="isBusy || !canApply"
          @press="handleApprove"
        >
          <Icon icon="mdi:check-bold" height="20" />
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
      <!-- How the beat reaches you: through the speaker, through the case, or both. -->
      <div class="output-actions">
        <KnobButton
          tip-start
          :inactive="!audioReady"
          :label="audioReady ? t('metronome.soundEnabled') : t('metronome.enableSound')"
          @press="$emit('toggle-audio', !audioReady)"
        >
          <Icon :icon="audioReady ? 'mdi:volume-high' : 'mdi:volume-off'" height="20" />
        </KnobButton>

        <KnobButton
          tip-start
          :inactive="!vibrationReady"
          :label="vibrationReady ? t('metronome.vibrationEnabled') : t('metronome.enableVibration')"
          @press="$emit('toggle-vibration', !vibrationReady)"
        >
          <Icon :icon="vibrationReady ? 'mdi:vibrate' : 'mdi:vibrate-off'" height="20" />
        </KnobButton>

        <!-- Streams this machine's input to the room; only one source at a time. -->
        <KnobButton
          tip-start
          tone="danger"
          :inactive="!isBroadcasting"
          :disabled="otherBroadcasting"
          :label="broadcastLabel"
          @press="$emit('toggle-broadcast', !isBroadcasting)"
        >
          <Icon :icon="isBroadcasting ? 'mdi:broadcast' : 'mdi:microphone-plus'" height="20" />
        </KnobButton>

        <p v-if="otherBroadcasting || streamLatencyMs !== null || streamPath" class="stream-state">
          <span v-if="otherBroadcasting">
            {{ broadcasterName ? t('stream.from', { name: broadcasterName }) : t('stream.busyUnknown') }}
          </span>
          <span v-if="streamLatencyMs !== null" class="stream-state__latency">
            {{ t('stream.latency', { ms: streamLatencyMs }) }}
          </span>
          <!-- Whether the audio stayed on the local network, which is the whole question
               when the delay against the PA in the room is what matters. -->
          <span v-if="streamPath" class="stream-state__path">
            {{ streamPath === 'host' ? t('stream.pathLocal') : t('stream.pathRouted') }}
          </span>
        </p>
      </div>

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

  <PresetBank
    v-if="roomState"
    :presets="presetSlots"
    :armed-index="armedIndex"
    :engaged-index="activePresetSlot"
    :spin-signals="spinSignals"
    @select="handlePresetPress"
    @edit="beginPresetEdit"
    @clear="handlePresetClear"
  />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ConnectionStatus, Preset, RoomState } from '@/types';
import type { MediaPath } from '@/services/audioStream';
import { Icon } from '@iconify/vue';
import SyncStatusBadge from './SyncStatusBadge.vue';
import ReelControl from './ReelControl.vue';
import KnobButton from './KnobButton.vue';
import PresetBank from './PresetBank.vue';
import { accentPatternFor, parseSignature } from '@/services/meter';
import { useLocalization } from '@/localization';
import { DENOMINATORS, NUMERATORS, TEMPO_VALUES } from '@/constants/meter';

const props = defineProps<{
  roomState: RoomState | null;
  connectionStatus: ConnectionStatus;
  driftMs: number | null;
  syncAccuracyMs?: number | null;
  maxDriftMs?: number;
  isBusy: boolean;
  currentBeat?: number | null;
  audioReady: boolean;
  /** Whether the beat is being buzzed out as well as clicked. */
  vibrationReady: boolean;
  /** This device is the one streaming its input into the room. */
  isBroadcasting: boolean;
  /** Somebody else holds the room's broadcast slot, so this device cannot claim it. */
  otherBroadcasting: boolean;
  /** Their display name, when the roster knows it. */
  broadcasterName?: string | null;
  /** Measured delay on the incoming feed, once there is one to measure. */
  streamLatencyMs?: number | null;
  /** Which ICE candidate type is carrying the audio; 'host' means it stayed on the LAN. */
  streamPath?: MediaPath | null;
  /** Icon of the instrument currently chosen — the swap button shows what you are. */
  instrumentIcon?: string;
  /** Room-scoped presets from the server, in no particular order. */
  presets?: Preset[];
}>();

const emit = defineEmits<{
  start: [];
  stop: [];
  'tempo-change': [number];
  'toggle-audio': [boolean];
  'toggle-vibration': [boolean];
  'toggle-broadcast': [boolean];
  share: [];
  'change-instrument': [];
  leave: [];
  'time-signature-change': [string];
  'save-preset': [Preset];
  'clear-preset': [number];
  'activate-preset': [number | null];
}>();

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

/* --- Presets --------------------------------------------------------------
   Three states per slot: empty (knob dead), filled (knob live, lamp dark), and
   engaged (lamp lit, its values driving the room). Arming an empty slot puts
   the approve knob into "save into preset" mode instead of "send to room".
   -------------------------------------------------------------------------- */
const PRESET_COUNT = 10;

/** Server list projected onto fixed slots, so slot N is always knob N. */
const presetSlots = computed<(Preset | null)[]>(() => {
  const slots: (Preset | null)[] = Array(PRESET_COUNT).fill(null);
  for (const preset of props.presets ?? []) {
    if (preset.slot >= 0 && preset.slot < PRESET_COUNT) {
      slots[preset.slot] = preset;
    }
  }
  return slots;
});

const armedIndex = ref<number | null>(null);
const spinSignals = ref<number[]>(Array(PRESET_COUNT).fill(0));

/** Which preset drives the room — shared by everyone, so it lives in room state. */
const activePresetSlot = computed(() => props.roomState?.activePresetSlot ?? null);

/** Reel values captured when arming, restored once the preset is stored. */
let armStash: Preset | null = null;

const canApply = computed(() => armedIndex.value !== null || hasPendingChanges.value);

/** While a slot is armed the knob stores into it rather than sending to the room. */
const approveLabel = computed(() =>
  armedIndex.value === null
    ? t('metronome.applyChanges')
    : t('presets.storeInto', { index: armedIndex.value + 1 })
);

function currentValues(slot: number): Preset {
  return {
    slot,
    tempoBpm: bpmModel.value,
    numerator: numeratorModel.value,
    denominator: denominatorModel.value
  };
}

/** Stage values on the reels without touching the room. */
function stageValues(preset: Preset) {
  bpmModel.value = preset.tempoBpm;
  numeratorModel.value = preset.numerator;
  denominatorModel.value = preset.denominator;
}

function spinSlot(index: number) {
  spinSignals.value[index] += 1;
}

/** Puts whatever was on the reels back and leaves nothing armed. */
function cancelEdit() {
  if (armStash) stageValues(armStash);
  armStash = null;
  armedIndex.value = null;
}

/**
 * Hands a slot to the reels and lights the approve knob: nothing is stored until
 * approve is pressed. A filled slot loads its values so you tune from what is in
 * it; an empty one leaves the reels alone for you to dial in.
 */
function beginPresetEdit(index: number) {
  if (armedIndex.value === index) return;
  if (armedIndex.value !== null) cancelEdit();

  armStash = currentValues(index);
  armedIndex.value = index;

  const preset = presetSlots.value[index];
  if (preset) stageValues(preset);
}

function handlePresetClear(index: number) {
  if (armedIndex.value === index) cancelEdit();
  emit('clear-preset', index);
  spinSlot(index);
}

function handlePresetPress(index: number) {
  // Pressing the slot you are editing backs out of the edit.
  if (armedIndex.value === index) {
    cancelEdit();
    return;
  }

  // Any press elsewhere drops a pending edit first.
  if (armedIndex.value !== null) cancelEdit();

  const preset = presetSlots.value[index];

  if (!preset) {
    // An empty slot has nothing to engage, so a press hands it to the reels instead.
    // It stays empty until approve is pressed.
    beginPresetEdit(index);
    return;
  }

  // Engaging and releasing are room-wide, so the server decides and tells everyone.
  emit('activate-preset', activePresetSlot.value === index ? null : index);
}

/** Every client turns the knobs that changed, not just the one who pressed. */
watch(activePresetSlot, (next, previous) => {
  if (previous !== null && previous !== undefined) spinSlot(previous);
  if (next !== null && next !== undefined) spinSlot(next);
});

/** Approve while armed stores into the preset and leaves the room alone. */
function storeArmedPreset() {
  const index = armedIndex.value;
  if (index === null) return;
  emit('save-preset', currentValues(index));
  spinSlot(index);
  // What you just stored stays on the reels — snapping back to the pre-arm values
  // silently rewinds the next preset you go to set.
  armStash = null;
  armedIndex.value = null;
}

function handleApprove() {
  if (armedIndex.value !== null) {
    storeArmedPreset();
    return;
  }
  applyChanges();
}

const broadcastLabel = computed(() => {
  if (!props.otherBroadcasting) {
    return props.isBroadcasting ? t('stream.stop') : t('stream.start');
  }
  // Say why the knob is dead, named if we can, anonymously if the roster has not caught up.
  return props.broadcasterName
    ? t('stream.busy', { name: props.broadcasterName })
    : t('stream.busyUnknown');
});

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

/* Jewel pilot lamp: smooth dark bezel, faceted red glass, bright highlight.
   The knurl on the real part is on the side of the base and barely shows from
   above — at this size it only turns into noise, so it is left out. */
.lamp {
  width: 34px;
  height: 34px;
}

.lamp--a1 {
  width: 30px;
  height: 30px;
}

.lamp--a0 {
  width: 25px;
  height: 25px;
}

/* Beat lamps also swell slightly as they fire. */
.lamp.jewel-lamp--lit {
  transform: scale(1.08);
}

.lamp--a2.jewel-lamp--lit {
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

.stream-state {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-family: var(--font-stamp);
  font-size: 0.6rem;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.stream-state__latency {
  color: var(--accent);
}

.stream-state__path {
  color: var(--text-muted);
}

.output-actions,
.secondary-actions {
  display: flex;
  align-items: center;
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
