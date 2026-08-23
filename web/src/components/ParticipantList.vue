<template>
  <section class="panel plate">
    <header class="panel__header">
      <p class="eyebrow">{{ t('participants.eyebrow') }}</p>
      <ReelControl
        class="crew-count"
        readonly
        size="xs"
        :model-value="participants.length"
        :values="COUNT_VALUES"
        :aria-label="t('participants.eyebrow')"
      />
    </header>

    <ul v-if="participants.length" class="participant-list">
      <li v-for="participant in participants" :key="participant.clientId">
        <div class="avatar knob-surface knob-surface--plain" :style="getAvatarStyle(participant)">
          <Icon :icon="getInstrument(participant)?.icon || defaultIcon" height="20" />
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
import ReelControl from './ReelControl.vue';
import { formatDistanceToNow } from 'date-fns';
import { enUS, uk as ukLocale } from 'date-fns/locale';
import { INSTRUMENTS, instrumentKnobStyle, type InstrumentOption } from '@/constants/instruments';
import type { Participant } from '@/types';
import { useLocalization, instrumentNameKey } from '@/localization';

defineProps<{
  participants: Participant[];
}>();

const defaultIcon = 'mdi:music-note';
/** Counter drum runs 0…99; it rolls itself when the roster changes. */
const COUNT_VALUES = Array.from({ length: 100 }, (_, i) => i);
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

function getAvatarStyle(participant: Participant) {
  return instrumentKnobStyle(getInstrument(participant));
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

/* Counter drum: same housing as the console reels, but it turns on its own. */
.crew-count {
  width: 50px;
  flex: 0 0 auto;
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
  width: 46px;
  height: 46px;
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
