<template>
  <section class="tuner plate">
    <header class="tuner__head">
      <div class="nameplate">
        <p class="eyebrow">{{ t('tuner.eyebrow') }}</p>
        <h2 class="nameplate__title">{{ headline }}</h2>
      </div>
    </header>

    <div class="tuner__movement riveted">
      <TunerGauge :cents="displayCents" :tolerance="TOLERANCE_CENTS" :aria-label="gaugeLabel" />

      <div class="readout">
        <p class="readout__note" :class="{ 'readout__note--true': isInTune }">
          <span class="readout__letter">{{ targetLabel.letter }}</span>
          <span v-if="targetLabel.accidental" class="readout__accidental">{{ targetLabel.accidental }}</span>
          <span class="readout__octave">{{ targetLabel.octave }}</span>
        </p>
        <p class="readout__cents">{{ centsText }}</p>
        <p class="readout__hz">{{ hzText }}</p>
      </div>

      <!-- Input level, so a quiet or clipping source is visible rather than guessed at. -->
      <div class="meter" :aria-label="t('tuner.level')" role="img">
        <span class="meter__fill" :style="{ width: `${meterWidth}%` }" />
      </div>
    </div>

    <!-- The strings of the chosen tuning. Tap one to lock onto it, tap it again for auto. -->
    <div v-if="!chromatic" class="strings" :class="`strings--of-${strings.length}`">
      <button
        v-for="string in strings"
        :key="string.index"
        type="button"
        class="string"
        :class="{
          'string--target': targetIndex === string.index,
          'string--manual': manualIndex === string.index,
          'string--tuned': tuned.includes(string.index)
        }"
        :aria-pressed="manualIndex === string.index"
        :aria-label="t('tuner.selectString', { note: string.note, hz: string.frequency.toFixed(2) })"
        @click="pickString(string.index)"
      >
        <span class="string__lamp" aria-hidden="true" />
        <span class="string__note">
          {{ string.label.letter }}<span class="string__accidental">{{ string.label.accidental }}</span>
        </span>
        <span class="string__octave">{{ string.label.octave }}</span>
      </button>
    </div>
    <p v-else class="tuner__chromatic-hint">{{ t('tuner.chromaticHint') }}</p>

    <div class="tuner__selects">
      <div class="dial riveted">
        <p class="eyebrow">{{ t('tuner.instrument') }}</p>
        <ReelControl
          v-model="instrumentIndex"
          size="label"
          :values="instrumentValues"
          :labels="instrumentLabels"
          :aria-label="t('tuner.instrument')"
          :disabled="chromatic"
        />
      </div>

      <div class="dial riveted">
        <p class="eyebrow">{{ t('tuner.tuning') }}</p>
        <ReelControl
          v-model="tuningIndex"
          size="label"
          :values="tuningValues"
          :labels="tuningLabels"
          :aria-label="t('tuner.tuning')"
          :disabled="chromatic"
        />
      </div>

      <div class="dial riveted">
        <p class="eyebrow">{{ t('tuner.reference') }}</p>
        <ReelControl
          v-model="a4"
          size="sm"
          :values="A4_VALUES"
          :unit="t('tuner.referenceUnit')"
          :aria-label="t('tuner.reference')"
        />
      </div>
    </div>

    <p v-if="errorKey" class="subtle-error">{{ t(errorKey) }}</p>
    <p v-else-if="metronomeRunning && listening" class="tuner__hint">{{ t('tuner.metronomeHint') }}</p>

    <footer class="tuner__footer">
      <div class="tuner__knobs">
        <KnobButton
          tip-start
          tone="primary"
          :inactive="!listening"
          :label="listening ? t('tuner.stopListening') : t('tuner.startListening')"
          @press="toggleListening"
        >
          <Icon :icon="listening ? 'mdi:microphone' : 'mdi:microphone-off'" height="20" />
        </KnobButton>

        <KnobButton
          tip-start
          :inactive="manualIndex === null"
          :disabled="chromatic"
          :label="manualIndex === null ? t('tuner.autoDetect') : t('tuner.backToAuto')"
          @press="manualIndex = null"
        >
          <Icon :icon="manualIndex === null ? 'mdi:auto-fix' : 'mdi:target'" height="20" />
        </KnobButton>

        <KnobButton
          tip-start
          :inactive="!chromatic"
          :label="chromatic ? t('tuner.chromaticOn') : t('tuner.chromaticOff')"
          @press="toggleChromatic"
        >
          <Icon icon="mdi:music-accidental-sharp" height="20" />
        </KnobButton>
      </div>

      <KnobButton
        tip-end
        :disabled="targetFrequency === null"
        :label="t('tuner.playReference')"
        @press="soundReference"
      >
        <Icon icon="mdi:bugle" height="20" />
      </KnobButton>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import KnobButton from './KnobButton.vue';
import ReelControl from './ReelControl.vue';
import TunerGauge from './TunerGauge.vue';
import { ReferenceTone, TunerEngine, type TunerReading } from '@/services/tuner';
import {
  DEFAULT_A4,
  centsBetween,
  midiToNote,
  noteFrequency,
  parseNoteLabel
} from '@/services/pitch';
import { A4_VALUES, TUNER_INSTRUMENTS } from '@/constants/tunings';
import { useLocalization, type TranslationKey } from '@/localization';

const props = defineProps<{
  /** Whether the tuner is the mode on screen. The microphone is only open while it is. */
  active: boolean;
  /** The room's metronome is clicking, which the microphone will also hear. */
  metronomeRunning?: boolean;
}>();

/** Within this the string is called tuned — the band hardware tuners settle on. */
const TOLERANCE_CENTS = 5;
/** How long a string has to hold the band before its lamp lights. */
const TUNED_HOLD_MS = 600;

const SETTINGS_KEY = 'clickband-tuner';

const { t } = useLocalization();

const instrumentIndex = ref(0);
const tuningIndex = ref(0);
const a4 = ref(DEFAULT_A4);
const chromatic = ref(false);
restoreSettings();

const manualIndex = ref<number | null>(null);
const tuned = ref<number[]>([]);
const listening = ref(false);
const errorKey = ref<TranslationKey | null>(null);

const frequency = ref<number | null>(null);
const level = ref(0);

/** Set while the mic is stopped only because the tuner went off screen. */
let resumeOnReturn = false;
let tunedTimer: number | null = null;

const referenceTone = new ReferenceTone();
const engine = new TunerEngine({
  onReading: (reading: TunerReading | null) => {
    frequency.value = reading?.frequency ?? null;
    level.value = reading?.level ?? 0;
  },
  onError: (error) => console.error('[clickband] Tuner input error', error)
});

/* --- What is being tuned ------------------------------------------------- */

const instrument = computed(() => TUNER_INSTRUMENTS[instrumentIndex.value] ?? TUNER_INSTRUMENTS[0]);
const tuning = computed(() => instrument.value.tunings[tuningIndex.value] ?? instrument.value.tunings[0]);

const instrumentValues = computed(() => TUNER_INSTRUMENTS.map((_, index) => index));
const instrumentLabels = computed(() => TUNER_INSTRUMENTS.map((option) => t(option.labelKey)));
const tuningValues = computed(() => instrument.value.tunings.map((_, index) => index));
const tuningLabels = computed(() =>
  instrument.value.tunings.map((option) => (option.labelKey ? t(option.labelKey) : option.label))
);

const strings = computed(() =>
  tuning.value.strings.map((note, index) => ({
    index,
    note,
    label: parseNoteLabel(note),
    frequency: noteFrequency(note, a4.value)
  }))
);

/**
 * Which string the reading is being measured against.
 *
 * Auto picks the nearest string in cents, which is what makes the tuner hands-free: pluck any
 * string and it works out which one you meant. Locking a string instead is what you want when
 * a string is so far out that the nearest one is the wrong answer.
 */
const targetIndex = computed<number | null>(() => {
  if (chromatic.value) return null;
  if (manualIndex.value !== null) return manualIndex.value;
  if (frequency.value === null) return null;

  let best: number | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const string of strings.value) {
    const distance = Math.abs(centsBetween(frequency.value, string.frequency));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = string.index;
    }
  }
  return best;
});

/** The note the needle is measured against: a string, or the nearest semitone in chromatic mode. */
const target = computed<{ note: string; frequency: number } | null>(() => {
  if (!chromatic.value) {
    const index = targetIndex.value;
    if (index === null) return null;
    const string = strings.value[index];
    return string ? { note: string.note, frequency: string.frequency } : null;
  }
  if (frequency.value === null) return null;
  const note = midiToNote(Math.round(69 + 12 * Math.log2(frequency.value / a4.value)));
  return { note, frequency: noteFrequency(note, a4.value) };
});

const targetFrequency = computed(() => target.value?.frequency ?? null);
/** What the big readout shows; an em dash stands in until something is heard. */
const targetLabel = computed<{ letter: string; accidental: string; octave: string }>(() => {
  if (!target.value) return { letter: '—', accidental: '', octave: '' };
  const parsed = parseNoteLabel(target.value.note);
  return { letter: parsed.letter, accidental: parsed.accidental, octave: String(parsed.octave) };
});

const displayCents = computed(() => {
  if (frequency.value === null || targetFrequency.value === null) return null;
  return centsBetween(frequency.value, targetFrequency.value);
});

const isInTune = computed(() => displayCents.value !== null && Math.abs(displayCents.value) <= TOLERANCE_CENTS);

/* --- Readouts ------------------------------------------------------------ */

const centsText = computed(() => {
  if (displayCents.value === null) return '—';
  const rounded = Math.round(displayCents.value);
  return `${rounded > 0 ? '+' : ''}${rounded} ¢`;
});

const hzText = computed(() =>
  frequency.value === null ? t('tuner.waiting') : t('tuner.hz', { value: frequency.value.toFixed(2) })
);

const headline = computed(() =>
  chromatic.value
    ? t('tuner.chromaticTitle')
    : `${t(instrument.value.labelKey)} · ${tuning.value.labelKey ? t(tuning.value.labelKey) : tuning.value.label}`
);

const gaugeLabel = computed(() =>
  target.value === null || displayCents.value === null
    ? t('tuner.eyebrow')
    : t('tuner.gaugeLabel', { note: target.value.note, cents: Math.round(displayCents.value) })
);

/** Rough dBFS mapped onto the bar, so a normal playing level sits around two thirds. */
const meterWidth = computed(() => {
  if (level.value <= 0) return 0;
  const db = 20 * Math.log10(level.value);
  return Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
});

/* --- Interaction --------------------------------------------------------- */

function pickString(index: number) {
  manualIndex.value = manualIndex.value === index ? null : index;
  if (manualIndex.value !== null && listening.value) {
    referenceTone.stop();
  }
}

function toggleChromatic() {
  chromatic.value = !chromatic.value;
  manualIndex.value = null;
  tuned.value = [];
  persistSettings();
}

async function toggleListening() {
  if (listening.value) {
    engine.stop();
    listening.value = false;
    resumeOnReturn = false;
    frequency.value = null;
    level.value = 0;
    return;
  }

  errorKey.value = null;
  if (!TunerEngine.isSupported()) {
    errorKey.value = 'tuner.unsupported';
    return;
  }

  const result = await engine.start();
  if (result === 'started') {
    listening.value = true;
    return;
  }
  errorKey.value = result === 'denied' ? 'tuner.micDenied' : 'tuner.unsupported';
}

function soundReference() {
  if (targetFrequency.value === null) return;
  referenceTone.play(targetFrequency.value);
}

/* --- Tuned lamps ---------------------------------------------------------
   A string counts as tuned once it has held the band for a moment, not the instant the needle
   crosses it — otherwise every string flashes tuned on the way past.
   -------------------------------------------------------------------------- */
watch([isInTune, targetIndex], ([inTune, index]) => {
  if (tunedTimer !== null) {
    window.clearTimeout(tunedTimer);
    tunedTimer = null;
  }
  if (!inTune || index === null || tuned.value.includes(index)) return;
  tunedTimer = window.setTimeout(() => {
    tunedTimer = null;
    if (isInTune.value && targetIndex.value === index && !tuned.value.includes(index)) {
      tuned.value = [...tuned.value, index];
    }
  }, TUNED_HOLD_MS);
});

/** A different instrument, tuning or concert pitch means every string is unproven again. */
watch([instrumentIndex, tuningIndex, a4], () => {
  tuned.value = [];
  manualIndex.value = null;
  persistSettings();
});

watch(instrumentIndex, () => {
  tuningIndex.value = 0;
});

/**
 * The microphone is only open while the tuner is the mode on screen: leaving the mode puts the
 * browser's recording indicator out, and coming back picks up where it left off.
 */
watch(
  () => props.active,
  async (active) => {
    if (!active) {
      if (listening.value) {
        resumeOnReturn = true;
        engine.stop();
        listening.value = false;
        frequency.value = null;
        level.value = 0;
      }
      referenceTone.stop();
      return;
    }
    if (resumeOnReturn) {
      resumeOnReturn = false;
      await toggleListening();
    }
  }
);

onBeforeUnmount(() => {
  if (tunedTimer !== null) window.clearTimeout(tunedTimer);
  engine.dispose();
  referenceTone.dispose();
});

/* --- Persistence --------------------------------------------------------- */

function persistSettings() {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({
      instrument: instrument.value.id,
      tuning: tuning.value.id,
      a4: a4.value,
      chromatic: chromatic.value
    })
  );
}

function restoreSettings() {
  if (typeof window === 'undefined') return;
  const raw = window.localStorage.getItem(SETTINGS_KEY);
  if (!raw) return;
  try {
    const stored = JSON.parse(raw) as { instrument?: string; tuning?: string; a4?: number; chromatic?: boolean };
    const foundInstrument = TUNER_INSTRUMENTS.findIndex((option) => option.id === stored.instrument);
    if (foundInstrument !== -1) {
      instrumentIndex.value = foundInstrument;
      const foundTuning = TUNER_INSTRUMENTS[foundInstrument].tunings.findIndex(
        (option) => option.id === stored.tuning
      );
      if (foundTuning !== -1) tuningIndex.value = foundTuning;
    }
    if (typeof stored.a4 === 'number' && A4_VALUES.includes(stored.a4)) a4.value = stored.a4;
    chromatic.value = stored.chromatic === true;
  } catch {
    // A corrupt blob is not worth a broken tuner; the defaults are fine.
  }
}
</script>

<style scoped>
.tuner {
  padding: var(--sp-5);
  display: flex;
  flex-direction: column;
  gap: var(--sp-5);
}

/* --- Head ---------------------------------------------------------------- */
.tuner__head {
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

.nameplate__title {
  font-size: 1.25rem;
  letter-spacing: 0.04em;
  color: var(--accent-strong);
  line-height: 1.15;
}

/* --- Movement: gauge, note, level ---------------------------------------- */
.tuner__movement {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-4);
  padding: var(--sp-5) var(--sp-4) var(--sp-4);
  border-radius: var(--r-plate);
  background: var(--gauge-face);
  border: 1px solid var(--panel-border-soft);
  box-shadow: inset 0 3px 12px rgba(0, 0, 0, 0.6), inset 0 -1px 0 rgba(247, 227, 176, 0.1);
}

.readout {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  text-align: center;
}

.readout__note {
  margin: 0;
  display: flex;
  align-items: baseline;
  gap: 1px;
  font-family: var(--font-display);
  font-weight: 700;
  line-height: 1;
  color: var(--text-muted);
  transition: color 160ms ease, text-shadow 160ms ease;
}

.readout__note--true {
  color: var(--success);
  text-shadow: 0 0 18px rgba(127, 192, 169, 0.45);
}

.readout__letter {
  font-size: 3.4rem;
}

.readout__accidental {
  font-size: 1.8rem;
}

.readout__octave {
  font-size: 1.2rem;
  color: var(--text-muted);
}

.readout__cents,
.readout__hz {
  margin: 0;
  font-family: var(--font-stamp);
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.readout__cents {
  font-size: 0.9rem;
  color: var(--accent-strong);
}

.readout__hz {
  font-size: 0.62rem;
  color: var(--text-muted);
}

/* Input level: a machined slot with a brass column in it. */
.meter {
  width: min(260px, 100%);
  height: 6px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--switch-track);
  border: 1px solid var(--control-border);
  box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.7);
}

.meter__fill {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, var(--m-brass-700), var(--m-brass-400));
  transition: width 90ms linear;
}

/* --- String row ---------------------------------------------------------- */
.strings {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(58px, 1fr));
  gap: var(--sp-2);
}

/* Twelve courses never fit one comfortable row; two of six reads as the pairs they are. */
.strings--of-12 {
  grid-template-columns: repeat(6, 1fr);
}

.string {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 0.5rem 0.25rem;
  background: var(--tile-bg);
  border: 1px solid var(--tile-border);
  border-radius: var(--r-hardware);
  box-shadow: var(--tile-shadow);
  color: var(--text-primary);
  text-shadow: none;
  letter-spacing: normal;
  text-transform: none;
}

.string:not(:disabled):hover {
  background: var(--tile-hover);
  transform: none;
  box-shadow: var(--tile-shadow);
}

.string--target {
  border-color: var(--accent);
  box-shadow: var(--tile-shadow), 0 0 0 1px var(--accent) inset;
}

.string--manual {
  border-color: var(--accent-strong);
  box-shadow: var(--tile-shadow), 0 0 0 2px var(--accent-strong) inset;
}

.string__lamp {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--tuner-pip);
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.6);
  transition: background 180ms ease, box-shadow 180ms ease;
}

.string--tuned .string__lamp {
  background: var(--success);
  box-shadow: 0 0 9px 1px var(--success);
}

.string__note {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 1.1rem;
  line-height: 1;
  color: var(--accent-strong);
}

.string__accidental {
  font-size: 0.7rem;
}

.string__octave {
  font-family: var(--font-stamp);
  font-size: 0.55rem;
  color: var(--text-muted);
}

.tuner__chromatic-hint {
  margin: 0;
  font-family: var(--font-stamp);
  font-size: 0.62rem;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--text-muted);
  text-align: center;
}

/* --- Selection reels ----------------------------------------------------- */
.tuner__selects {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  gap: var(--sp-4);
  align-items: start;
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
  min-width: 0;
}

.subtle-error {
  margin: 0;
  color: var(--warning);
  background: var(--warning-bg);
  padding: 0.7rem 0.95rem;
  border-radius: var(--r-well);
  border: 1px solid var(--warning-border);
  border-left: 3px solid var(--warning);
  font-size: 0.92rem;
}

.tuner__hint {
  margin: 0;
  font-family: var(--font-stamp);
  font-size: 0.62rem;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--text-muted);
}

/* --- Footer -------------------------------------------------------------- */
.tuner__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-4);
  flex-wrap: wrap;
  padding-top: var(--sp-4);
  border-top: 1px solid var(--panel-border-soft);
}

.tuner__knobs {
  display: flex;
  align-items: center;
  gap: var(--sp-4);
}

@media (max-width: 640px) {
  .tuner {
    padding: var(--sp-4);
    gap: var(--sp-4);
  }

  .tuner__selects {
    grid-template-columns: 1fr;
  }

  .readout__letter {
    font-size: 2.8rem;
  }
}
</style>
