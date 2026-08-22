<template>
  <section class="panel plate">
    <header class="panel__header">
      <p class="eyebrow">{{ t('participants.eyebrow') }}</p>
      <span class="crew-count">{{ participants.length }}</span>
    </header>

    <ul v-if="participants.length" class="participant-list">
      <li v-for="participant in participants" :key="participant.clientId">
        <div class="avatar knob-surface knob-surface--plain" :style="getAvatarStyle(participant)">
          <Icon :icon="getInstrument(participant)?.icon || defaultIcon" height="22" />
        </div>
        <div class="who">
          <p class="name">{{ displayNameFor(participant) }}</p>
          <p class="time">{{ t('participants.joined', { time: formatRelative(participant.joinedAt) }) }}</p>
        </div>
      </li>
    </ul>
    <p v-else class="empty">{{ t('participants.empty') }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Icon } from '@iconify/vue';
import { formatDistanceToNow } from 'date-fns';
import { enUS, uk as ukLocale } from 'date-fns/locale';
import { INSTRUMENTS, type InstrumentOption } from '@/constants/instruments';
import type { Participant } from '@/types';
import { useLocalization, instrumentNameKey } from '@/localization';

defineProps<{
  participants: Participant[];
}>();

const defaultIcon = 'mdi:music-note';
const instrumentLookup = computed(() =>
  Object.fromEntries(INSTRUMENTS.map((instrument) => [instrument.id, instrument]))
);
const { t, locale } = useLocalization();
const relativeLocale = computed(() => (locale.value === 'uk' ? ukLocale : enUS));

function formatRelative(value: string): string {
  return formatDistanceToNow(new Date(value), { addSuffix: true, locale: relativeLocale.value });
}

function getInstrument(participant: Participant): InstrumentOption | undefined {
  const id =
    participant.instrumentId ??
    participant.capabilities?.instrument ??
    participant.capabilities?.Instrument;
  if (!id) {
    return undefined;
  }
  return instrumentLookup.value[id];
}

/** Names come from the instrument id, so each viewer reads them in their own language. */
function displayNameFor(participant: Participant): string {
  const instrument = getInstrument(participant);
  return instrument ? t(instrumentNameKey(instrument.id)) : participant.displayName;
}

/** Brass collar, instrument-coloured cap: the knob face is tinted per player. */
function getAvatarStyle(participant: Participant) {
  const instrument = getInstrument(participant);
  if (!instrument) {
    return {};
  }
  return {
    '--knob-face': instrument.color,
    '--knob-face-hi': `color-mix(in srgb, ${instrument.color} 45%, #fff3d6)`,
    '--knob-face-lo': `color-mix(in srgb, ${instrument.color} 72%, #000)`,
    color: instrument.textColor || 'var(--avatar-fallback-text)'
  };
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
  justify-content: space-between;
  align-items: center;
  gap: var(--sp-4);
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--panel-border-soft);
}

/* Crew count as a stamped brass counter, not a stray heading. */
.crew-count {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 1.1rem;
  line-height: 1;
  color: var(--accent-strong);
  padding: 0.3rem 0.6rem;
  min-width: 34px;
  text-align: center;
  border-radius: var(--r-well);
  background: var(--control-bg);
  border: 1px solid var(--surface-button-border-muted);
  box-shadow: var(--input-shadow);
}

.participant-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
}

.participant-list li {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3) 0;
  border-bottom: 1px dashed var(--surface-button-border-muted);
}

.participant-list li:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.participant-list li:first-child {
  padding-top: 0;
}

/* Brass-bezelled crew badge. */
.avatar {
  width: 44px;
  height: 44px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border: 1px solid var(--knob-edge);
}

.who {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.name {
  margin: 0;
  font-family: var(--font-display);
  font-weight: 600;
  font-size: 0.98rem;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.time {
  margin: 0;
  font-family: var(--font-stamp);
  font-size: 0.62rem;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.empty {
  margin: 0;
  color: var(--text-muted);
  font-style: italic;
}

@media (max-width: 640px) {
  .panel {
    padding: var(--sp-4);
  }
}
</style>
