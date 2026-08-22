<template>
  <span
    class="sync-badge tip tip--end"
    :data-state="status"
    :data-drift="driftLevel"
    :data-tip="fullLabel"
    role="status"
    :aria-label="fullLabel"
  >
    <Icon
      class="sync-badge__icon"
      :class="{ 'sync-badge__icon--spin': spinning }"
      :icon="statusIcon"
      height="15"
      aria-hidden="true"
    />
    <small v-if="syncLabel"><span>{{ syncLabel }}</span></small>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Icon } from '@iconify/vue';
import type { ConnectionStatus } from '@/types';
import { useLocalization, type TranslationKey } from '@/localization';

const props = defineProps<{
  status: ConnectionStatus;
  /** Movement of the clock estimate since the previous resync. Null until a second sync has run. */
  driftMs?: number | null;
  /** Uncertainty of the current estimate (half the best round trip). */
  syncAccuracyMs?: number | null;
  maxDriftMs?: number;
}>();

const statusKeys: Record<ConnectionStatus, TranslationKey> = {
  idle: 'syncStatus.idle',
  connecting: 'syncStatus.connecting',
  connected: 'syncStatus.connected',
  reconnecting: 'syncStatus.reconnecting',
  disconnected: 'syncStatus.disconnected'
};

/** Colour alone cannot carry the state, so each one gets a distinct glyph too. */
const statusIcons: Record<ConnectionStatus, string> = {
  idle: 'mdi:timer-sand-empty',
  connecting: 'mdi:autorenew',
  connected: 'mdi:check-decagram',
  reconnecting: 'mdi:sync-alert',
  disconnected: 'mdi:lan-disconnect'
};

const { t } = useLocalization();

const statusLabel = computed(() => t(statusKeys[props.status]));
const statusIcon = computed(() => statusIcons[props.status]);
const spinning = computed(() => props.status === 'connecting' || props.status === 'reconnecting');

/**
 * Shows measured drift once there is something to compare against, and the accuracy of the
 * current estimate before that. Never the raw clock offset, which says nothing about sync.
 *
 * The badge renders the symbol form (delta for measured drift, plus/minus for the accuracy
 * bound); the words live in the tooltip and the accessible name.
 */
const reading = computed<{ short: string; worded: string } | null>(() => {
  if (typeof props.driftMs === 'number') {
    const value = props.driftMs.toFixed(1);
    return {
      short: t('syncStatus.driftShort', { value }),
      worded: t('syncStatus.drift', { value })
    };
  }
  if (typeof props.syncAccuracyMs === 'number') {
    const value = props.syncAccuracyMs.toFixed(1);
    return {
      short: t('syncStatus.accuracyShort', { value }),
      worded: t('syncStatus.accuracy', { value })
    };
  }
  return null;
});

const syncLabel = computed(() => reading.value?.short ?? '');

/** The words survive for hover and assistive tech even though the badge shows symbols. */
const fullLabel = computed(() =>
  reading.value ? `${statusLabel.value} — ${reading.value.worded}` : statusLabel.value
);

const driftLevel = computed(() => {
  if (typeof props.driftMs !== 'number' || typeof props.maxDriftMs !== 'number') {
    return 'unknown';
  }
  return props.driftMs > props.maxDriftMs ? 'high' : 'ok';
});
</script>

<style scoped>
/* A pressure gauge, not a pill: recessed brass bezel with a lit indicator. */
.sync-badge {
  height: 34px;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-family: var(--font-stamp);
  font-size: 0.66rem;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  padding: 0 0.7rem;
  border-radius: var(--r-hardware);
  background: var(--badge-default-bg);
  color: var(--accent-strong);
  border: 1px solid var(--badge-default-border);
  box-shadow: inset 0 1px 0 rgba(247, 227, 176, 0.12), inset 0 -2px 5px rgba(0, 0, 0, 0.4);
}

.sync-badge__icon {
  flex: 0 0 auto;
  filter: drop-shadow(0 0 5px currentColor);
}

.sync-badge__icon--spin {
  animation: sync-spin 1.4s linear infinite;
}

@keyframes sync-spin {
  to {
    transform: rotate(360deg);
  }
}

/* Fixed-height rule so the separator's length never depends on font metrics. */
.sync-badge small {
  display: inline-flex;
  align-items: center;
  height: 14px;
  font-size: 0.62rem;
  opacity: 0.75;
  padding-left: 0.45rem;
  border-left: 1px solid currentColor;
  border-left-color: color-mix(in srgb, currentColor 35%, transparent);
}

/* The reading is all caps with no descenders, so its ink sits high in the line
   box. Nudge it onto the optical centre shared by the icon and the rule. */
.sync-badge small span {
  line-height: 1;
  transform: translateY(0.15em);
}

.sync-badge[data-state='connected'] {
  background: var(--badge-connected-bg);
  color: var(--success);
  border-color: var(--badge-connected-border);
}

.sync-badge[data-state='reconnecting'],
.sync-badge[data-state='connecting'] {
  background: var(--badge-warning-bg);
  color: var(--warning);
  border-color: var(--badge-warning-border);
}

.sync-badge[data-state='connected'][data-drift='high'] {
  background: var(--badge-warning-bg);
  color: var(--warning);
  border-color: var(--badge-warning-border);
}

.sync-badge[data-state='disconnected'] {
  background: var(--badge-danger-bg);
  color: var(--danger);
  border-color: var(--badge-danger-border);
}
</style>
