<template>
  <span class="sync-badge" :data-state="status" :data-drift="driftLevel">
    {{ statusLabel }}
    <small v-if="syncLabel">&middot; {{ syncLabel }}</small>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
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

const { t } = useLocalization();

const statusLabel = computed(() => t(statusKeys[props.status]));

/**
 * Shows measured drift once there is something to compare against, and the accuracy of the
 * current estimate before that. Never the raw clock offset, which says nothing about sync.
 */
const syncLabel = computed(() => {
  if (typeof props.driftMs === 'number') {
    return t('syncStatus.drift', { value: props.driftMs.toFixed(1) });
  }
  if (typeof props.syncAccuracyMs === 'number') {
    return t('syncStatus.accuracy', { value: props.syncAccuracyMs.toFixed(1) });
  }
  return '';
});

const driftLevel = computed(() => {
  if (typeof props.driftMs !== 'number' || typeof props.maxDriftMs !== 'number') {
    return 'unknown';
  }
  return props.driftMs > props.maxDriftMs ? 'high' : 'ok';
});
</script>

<style scoped>
.sync-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.85rem;
  font-weight: 600;
  padding: 0.35rem 0.75rem;
  border-radius: 999px;
  background: var(--badge-default-bg);
  color: var(--accent-strong);
  border: 1px solid var(--badge-default-border);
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

small {
  font-weight: 500;
  color: inherit;
}
</style>
