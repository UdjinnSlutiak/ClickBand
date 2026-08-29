<template>
  <main class="app-shell">
    <div v-if="shareFeedback" class="toast">
      {{ shareFeedback }}
    </div>

    <header class="masthead">
      <div class="brand">
        <span class="brand__mark" aria-hidden="true"></span>
        <span class="brand__text">
          <span class="brand__name">ClickBand</span>
          <span class="brand__tag">{{ t('app.tagline') }}</span>
        </span>
      </div>
      <div class="masthead__switches">
        <KnobButton
          size="sm"
          :label="themeLabel"
          @press="toggleTheme"
        >
          <Icon :icon="themeIcon" height="18" />
        </KnobButton>
        <KnobButton
          size="sm"
          tip-end
          :label="t('locale.switchTo', { language: nextLocale.label })"
          @press="cycleLocale"
        >
          <Icon :icon="nextLocale.flag" height="19" />
        </KnobButton>
      </div>
    </header>
    <section v-if="!isConnected" class="grid">
      <CreateRoomForm :loading="isCreatingRoom" @submit="handleCreateRoom" />

      <section class="panel plate">
        <header class="panel__header">
          <p class="eyebrow">{{ t('joinRoom.eyebrow') }}</p>
          <h2>{{ t('joinRoom.title') }}</h2>
        </header>
        <form class="form-grid" @submit.prevent="handleJoinSubmit">
          <label>
            <span class="eyebrow">{{ t('joinRoom.roomIdLabel') }}</span>
            <input v-model="roomIdInput" required :placeholder="t('joinRoom.roomIdPlaceholder')" />
          </label>
          <button type="submit" :disabled="joiningRoom">{{ t('joinRoom.submit') }}</button>
        </form>
        <p v-if="errorMessage" class="error">{{ errorMessage }}</p>
      </section>
    </section>

    <section v-else class="grid single">
      <MetronomeControls
        :room-state="roomState"
        :connection-status="connectionStatus"
        :drift-ms="driftMs"
        :sync-accuracy-ms="syncAccuracyMs"
        :max-drift-ms="maxDriftMs"
        :is-busy="mutationBusy"
        :current-beat="currentBeat"
        :audio-ready="audioReady"
        :vibration-ready="vibrationReady"
        :instrument-icon="selectedInstrument?.icon"
        :presets="presets"
        @start="handleStart"
        @stop="handleStop"
        @tempo-change="handleTempoChange"
        @toggle-audio="handleAudioToggle"
        @toggle-vibration="handleVibrationToggle"
        @time-signature-change="handleTimeSignatureChange"
        @share="handleShareRoom"
        @change-instrument="handleChangeInstrument"
        @leave="handleLeaveRoom"
        @save-preset="handleSavePreset"
        @clear-preset="handleClearPreset"
        @activate-preset="handleActivatePreset"
      />
    </section>

    <ParticipantList v-if="isConnected" :participants="participants" />
    <p v-if="audioError" class="subtle-error">{{ audioError }}</p>
    <p v-if="vibrationError" class="subtle-error">{{ vibrationError }}</p>
    <InstrumentModal
      v-if="isConnected && showInstrumentModal"
      :instruments="INSTRUMENTS"
      @select="handleInstrumentSelect"
    />
  </main>
</template>

<script setup lang="ts">
import { HubConnectionBuilder, HubConnectionState, LogLevel, type HubConnection } from '@microsoft/signalr';
import { Icon } from '@iconify/vue';
import KnobButton from '@/components/KnobButton.vue';
import { nanoid } from 'nanoid';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import CreateRoomForm from '@/components/CreateRoomForm.vue';
import MetronomeControls from '@/components/MetronomeControls.vue';
import ParticipantList from '@/components/ParticipantList.vue';
import InstrumentModal from '@/components/InstrumentModal.vue';
import { createRoom, fetchRoom } from '@/services/apiClient';
import { resolveHubUrl } from '@/config';
import { MetronomeEngine } from '@/services/metronomeEngine';
import { INSTRUMENTS, type InstrumentOption } from '@/constants/instruments';
import type {
  ClockSyncResponse,
  ConnectionStatus,
  MetronomeSyncPayload,
  Participant,
  Preset,
  RoomSnapshot,
  RoomState
} from '@/types';
import { useLocalization, type TranslationKey } from '@/localization';

type ThemeMode = 'dark' | 'light';
const THEME_STORAGE_KEY = 'clickband-theme';

/** Fallbacks used until the server reports its own synchronization settings. */
const DEFAULT_PING_SAMPLE_SIZE = 5;
const DEFAULT_RESYNC_INTERVAL_MS = 15000;
const DEFAULT_MAX_DRIFT_MS = 3;
const PING_SPACING_MS = 120;
const MIN_RESYNC_INTERVAL_MS = 5000;
const MAX_RESYNC_INTERVAL_MS = 300000;

interface ClockSample {
  offsetMs: number;
  rttMs: number;
}

const initialRoute = resolveInitialRoute();
const clientId = ref(nanoid());
const roomIdInput = ref(initialRoute.roomId);
const { t, locale, setLocale, localeOptions } = useLocalization();

/** The flag button cycles rather than opening a list — two locales, one tap.
    It shows the flag of the language you will switch TO, not the current one. */
const nextLocale = computed(() => {
  const index = localeOptions.findIndex((option) => option.value === locale.value);
  return localeOptions[(index + 1) % localeOptions.length];
});

function cycleLocale() {
  setLocale(nextLocale.value.value);
}
const roomState = ref<RoomState | null>(null);
const participants = ref<Participant[]>([]);
/** Room-scoped, stored in Redis and shared by everyone in the room. */
const presets = ref<Preset[]>([]);
const inviteUrl = ref<string | null>(null);
const connection = shallowRef<HubConnection | null>(null);
const connectionStatus = ref<ConnectionStatus>('idle');
const joiningRoom = ref(false);
const isCreatingRoom = ref(false);
const mutationBusy = ref(false);
const errorMessage = ref<string | null>(null);
const currentRoomId = ref<string | null>(roomIdInput.value || null);
const metronome = new MetronomeEngine();
const currentBeat = ref<number | null>(null);
const clockOffsetMs = ref(0);
/** How far the clock estimate moved since the previous synchronization burst. */
const driftMs = ref<number | null>(null);
/** Uncertainty of the current estimate, bounded by half of the best round trip. */
const syncAccuracyMs = ref<number | null>(null);
const maxDriftMs = ref(DEFAULT_MAX_DRIFT_MS);
const pingSampleSize = ref(DEFAULT_PING_SAMPLE_SIZE);
const resyncIntervalMs = ref(DEFAULT_RESYNC_INTERVAL_MS);
let hasClockEstimate = false;
let resyncTimerId: number | null = null;
const audioReady = ref(false);
const audioErrorKey = ref<TranslationKey | null>(null);
const audioError = computed(() => (audioErrorKey.value ? t(audioErrorKey.value) : null));
const vibrationReady = ref(false);
const vibrationErrorKey = ref<TranslationKey | null>(null);
const vibrationError = computed(() =>
  vibrationErrorKey.value ? t(vibrationErrorKey.value) : null
);
const shareFeedback = ref<string | null>(null);
const isConnected = computed(() => roomState.value !== null);
const selectedInstrument = ref<InstrumentOption | null>(
  initialRoute.instrumentId
    ? INSTRUMENTS.find((option) => option.id === initialRoute.instrumentId) ?? null
    : null
);
const showInstrumentModal = ref(false);
const theme = ref<ThemeMode>(resolveStoredTheme());
const themeLabel = computed(() => (theme.value === 'dark' ? t('theme.light') : t('theme.dark')));
const themeIcon = computed(() =>
  theme.value === 'dark' ? 'mdi:weather-sunny' : 'mdi:weather-night'
);
watch(
  theme,
  (next) => {
    applyTheme(next);
    persistTheme(next);
  },
  { immediate: true }
);

const hubUrl = resolveHubUrl();

onMounted(() => {
  metronome.onBeat((beat) => (currentBeat.value = beat));
  audioReady.value = metronome.isAudioEnabled();
  if (currentRoomId.value) {
    joinRoom(currentRoomId.value);
  }
});

onBeforeUnmount(() => {
  stopResyncLoop();
  metronome.dispose();
  connection.value?.stop();
});

async function handleCreateRoom(payload: { tempoBpm: number; timeSignature: string }) {
  try {
    isCreatingRoom.value = true;
    const room = await createRoom(payload);
    inviteUrl.value = room.inviteUrl;
    roomIdInput.value = room.roomId;
    await joinRoom(room.roomId);
  } catch (error) {
    console.error(error);
    errorMessage.value = t('errors.createRoom');
  } finally {
    isCreatingRoom.value = false;
  }
}

async function handleJoinSubmit() {
  if (!roomIdInput.value) return;
  await joinRoom(roomIdInput.value);
}

async function joinRoom(roomId: string) {
  joiningRoom.value = true;
  errorMessage.value = null;
  try {
    console.info('[clickband] Attempting to join room', { roomId, clientId: clientId.value });
    await fetchRoom(roomId);
    const hub = await ensureConnection();

    const displayLabel = selectedInstrument.value?.label ?? t('participants.fallbackInstrument');
    await hub.invoke('JoinRoom', roomId, {
      clientId: clientId.value,
      displayName: displayLabel,
      capabilities: {
        supportsWebAudio: true,
        metadata: {
          userAgent: navigator.userAgent,
          instrument: selectedInstrument.value?.id ?? 'unknown'
        }
      }
    });
    currentRoomId.value = roomId;
    console.info('[clickband] room join invocation succeeded', { roomId });
    await synchronizeClock(roomId);
    scheduleNextResync(roomId);
    if (!audioReady.value) {
      await ensureAudioReady();
    }
    if (!selectedInstrument.value) {
      showInstrumentModal.value = true;
    }
  } catch (error) {
    console.error('[clickband] Failed joining room', error);
    errorMessage.value = t('errors.joinRoom');
  } finally {
    joiningRoom.value = false;
  }
}

/**
 * Runs a burst of clock pings and keeps the lowest-RTT sample.
 *
 * The offset has to be measured against the midpoint of the round trip, not against the arrival
 * time: comparing the server timestamp with `Date.now()` after the reply lands biases every
 * estimate by the inbound leg, and since each client has a different latency that bias turns
 * straight into inter-client skew.
 */
async function measureClockOffset(roomId: string): Promise<ClockSample | null> {
  const hub = connection.value;
  if (!hub) return null;

  let best: ClockSample | null = null;
  let sample = 0;
  while (sample < pingSampleSize.value) {
    if (hub.state !== HubConnectionState.Connected) break;

    const wallClockAtSend = Date.now();
    const startedAt = performance.now();
    const response = (await hub.invoke(
      'PingServer',
      roomId,
      clientId.value,
      wallClockAtSend
    )) as ClockSyncResponse;
    // performance.now() is monotonic, so the round trip survives a system clock adjustment.
    const rttMs = performance.now() - startedAt;
    const serverTime = new Date(response.serverTimestampUtc).getTime();
    const offsetMs = serverTime - (wallClockAtSend + rttMs / 2);

    if (!best || rttMs < best.rttMs) {
      best = { offsetMs, rttMs };
    }

    applyServerSyncSettings(response);
    sample += 1;
    if (sample < pingSampleSize.value) {
      await new Promise((resolve) => setTimeout(resolve, PING_SPACING_MS));
    }
  }

  return best;
}

async function synchronizeClock(roomId: string) {
  const sample = await measureClockOffset(roomId);
  if (!sample) return;

  const previousOffset = hasClockEstimate ? clockOffsetMs.value : null;
  clockOffsetMs.value = sample.offsetMs;
  hasClockEstimate = true;
  syncAccuracyMs.value = sample.rttMs / 2;
  driftMs.value = previousOffset === null ? null : Math.abs(sample.offsetMs - previousOffset);
  metronome.applyDriftCorrection(sample.offsetMs);

  console.info('[clickband] Clock sync complete', {
    roomId,
    offsetMs: sample.offsetMs,
    rttMs: sample.rttMs,
    driftMs: driftMs.value
  });
}

function applyServerSyncSettings(response: ClockSyncResponse) {
  if (typeof response.maxDriftMs === 'number' && response.maxDriftMs > 0) {
    maxDriftMs.value = response.maxDriftMs;
  }
  if (typeof response.pingSampleSize === 'number') {
    pingSampleSize.value = clamp(response.pingSampleSize, 1, 20);
  }
  if (typeof response.resyncIntervalMs === 'number') {
    resyncIntervalMs.value = clamp(response.resyncIntervalMs, MIN_RESYNC_INTERVAL_MS, MAX_RESYNC_INTERVAL_MS);
  }
}

/** Clock drift accumulates over a session, so the estimate is refreshed for as long as we stay joined. */
function scheduleNextResync(roomId: string) {
  stopResyncLoop();
  resyncTimerId = window.setTimeout(async () => {
    resyncTimerId = null;
    if (currentRoomId.value !== roomId) return;
    try {
      await synchronizeClock(roomId);
    } catch (error) {
      console.warn('[clickband] Clock resync failed', error);
    } finally {
      if (currentRoomId.value === roomId) {
        scheduleNextResync(roomId);
      }
    }
  }, resyncIntervalMs.value);
}

function stopResyncLoop() {
  if (resyncTimerId !== null) {
    window.clearTimeout(resyncTimerId);
    resyncTimerId = null;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function registerHandlers(hub: HubConnection) {
  hub.onreconnecting(() => (connectionStatus.value = 'reconnecting'));
  hub.onreconnected(() => (connectionStatus.value = 'connected'));
  hub.onclose(() => (connectionStatus.value = 'disconnected'));

  hub.on('RoomSnapshot', (snapshot: RoomSnapshot) => {
    roomState.value = snapshot.room;
    participants.value = snapshot.participants;
    presets.value = snapshot.presets ?? [];
    inviteUrl.value = snapshot.inviteUrl;
    connectionStatus.value = 'connected';
    const self = snapshot.participants.find((p) => p.clientId === clientId.value);
    if (self?.instrumentId) {
      const match = INSTRUMENTS.find((instrument) => instrument.id === self.instrumentId);
      if (match) {
        selectedInstrument.value = match;
        showInstrumentModal.value = false;
      }
    } else if (!selectedInstrument.value) {
      showInstrumentModal.value = true;
    }
    console.info('[clickband] Received room snapshot', snapshot);
  });

  hub.on('ParticipantJoined', (participant: Participant) => {
    const exists = participants.value.some((p) => p.clientId === participant.clientId);
    if (!exists) {
      participants.value = [...participants.value, participant];
    }
    if (participant.clientId === clientId.value && participant.instrumentId) {
      const match = INSTRUMENTS.find((instrument) => instrument.id === participant.instrumentId);
      if (match) {
        selectedInstrument.value = match;
        showInstrumentModal.value = false;
      }
    }
    console.info('[clickband] Participant joined', participant);
  });

  hub.on('PresetActivated', (state: RoomState) => {
    roomState.value = state;
    console.info('[clickband] Preset activation changed', state.activePresetSlot);
  });

  hub.on('PresetSaved', (preset: Preset) => {
    presets.value = [...presets.value.filter((p) => p.slot !== preset.slot), preset];
    console.info('[clickband] Preset stored', preset);
  });

  hub.on('PresetCleared', (slot: number) => {
    presets.value = presets.value.filter((p) => p.slot !== slot);
    console.info('[clickband] Preset cleared', slot);
  });

  hub.on('ParticipantLeft', (clientLeft: string) => {
    participants.value = participants.value.filter((p) => p.clientId !== clientLeft);
    console.info('[clickband] Participant left', clientLeft);
  });

  hub.on('MetronomeStart', (payload: MetronomeSyncPayload) => {
    metronome.start(payload, clockOffsetMs.value);
    currentBeat.value = 0;
    if (roomState.value) {
      roomState.value = {
        ...roomState.value,
        status: 1,
        scheduledStartAt: payload.startAtUtc,
        lastServerBeatTimestamp: payload.startAtUtc
      };
    }
    console.info('[clickband] Metronome starts', payload);
  });

  hub.on('MetronomeStop', (state: RoomState) => {
    metronome.stop();
    currentBeat.value = null;
    roomState.value = state;
    console.info('[clickband] Metronome stopped', state);
  });

  hub.on('TempoChanged', (state: RoomState) => {
    roomState.value = state;
    console.info('[clickband] Tempo changed', state);
  });

  hub.on('TimeSignatureChanged', (state: RoomState) => {
    roomState.value = state;
    console.info('[clickband] Time signature changed', state);
  });

  hub.on('ParticipantUpdated', (participant: Participant) => {
    participants.value = participants.value.map((existing) =>
      existing.clientId === participant.clientId ? participant : existing
    );
    if (participant.clientId === clientId.value && participant.instrumentId) {
      const match = INSTRUMENTS.find((instrument) => instrument.id === participant.instrumentId);
      if (match) {
        selectedInstrument.value = match;
        showInstrumentModal.value = false;
      }
    }
  });
}

async function ensureConnection(): Promise<HubConnection> {
  if (!connection.value) {
    const hub = new HubConnectionBuilder()
      .withUrl(hubUrl)
      .withAutomaticReconnect()
      .configureLogging(import.meta.env.DEV ? LogLevel.Information : LogLevel.Warning)
      .build();
    registerHandlers(hub);
    connection.value = hub;
  }

  if (connection.value.state === HubConnectionState.Disconnected) {
    connectionStatus.value = 'connecting';
    console.info('[clickband] Starting SignalR connection', { hubUrl });
    await connection.value.start();
    connectionStatus.value = 'connected';
    console.info('[clickband] SignalR connection established', { connectionId: connection.value.connectionId });
  }

  return connection.value;
}

async function handleStart() {
  if (!currentRoomId.value || !connection.value) return;
  mutationBusy.value = true;
  try {
    await ensureAudioReady();
    console.info('[clickband] Requesting metronome start', { roomId: currentRoomId.value });
    await connection.value.invoke('RequestMetronomeStart', currentRoomId.value);
  } finally {
    mutationBusy.value = false;
  }
}

async function handleStop() {
  if (!currentRoomId.value || !connection.value) return;
  mutationBusy.value = true;
  try {
    console.info('[clickband] Requesting metronome stop', { roomId: currentRoomId.value });
    await connection.value.invoke('RequestMetronomeStop', currentRoomId.value);
  } finally {
    mutationBusy.value = false;
  }
}

async function handleTempoChange(tempo: number) {
  if (!currentRoomId.value || !connection.value) return;
  mutationBusy.value = true;
  try {
    console.info('[clickband] Requesting tempo change', { roomId: currentRoomId.value, tempo });
    await connection.value.invoke('RequestTempoChange', currentRoomId.value, tempo);
  } finally {
    mutationBusy.value = false;
  }
}

async function ensureAudioReady(): Promise<boolean> {
  if (audioReady.value) {
    return true;
  }
  const enabled = await metronome.enableAudio();
  audioReady.value = enabled;
  audioErrorKey.value = enabled ? null : 'audio.enablePrompt';
  return enabled;
}

async function handleAudioToggle(enabled: boolean) {
  if (enabled) {
    await ensureAudioReady();
  } else {
    metronome.disableAudio();
    audioReady.value = false;
  }
}

/**
 * Buzzing needs sticky user activation, so the API is only ever touched from this press.
 *
 * There is deliberately no iOS fallback here. Safari exposes no Vibration API, and the
 * <input type="checkbox" switch> haptic that libraries lean on stopped being scriptable in
 * iOS 26.5 — only a finger landing on the control itself fires the Taptic Engine now. A
 * metronome fires on a schedule, not on taps, so there is nothing to hook into.
 */
function handleVibrationToggle(enabled: boolean) {
  if (!enabled) {
    metronome.disableVibration();
    vibrationReady.value = false;
    vibrationErrorKey.value = null;
    return;
  }

  vibrationReady.value = metronome.enableVibration();
  vibrationErrorKey.value = vibrationReady.value ? null : 'vibration.unsupported';
}

async function handleTimeSignatureChange(signature: string) {
  if (!currentRoomId.value || !connection.value) return;
  mutationBusy.value = true;
  try {
    console.info('[clickband] Requesting time signature change', { roomId: currentRoomId.value, signature });
    await connection.value.invoke('RequestTimeSignatureChange', currentRoomId.value, signature);
  } catch (error) {
    console.error('[clickband] Time signature change failed', error);
  } finally {
    mutationBusy.value = false;
  }
}

async function handleLeaveRoom() {
  if (!currentRoomId.value) {
    return;
  }

  try {
    if (connection.value) {
      await connection.value.invoke('LeaveRoom', currentRoomId.value);
    }
  } catch (error) {
    console.warn('[clickband] Failed leaving room', error);
  }

  stopResyncLoop();
  metronome.stop();
  roomState.value = null;
  participants.value = [];
  presets.value = [];
  vibrationReady.value = false;
  vibrationErrorKey.value = null;
  currentRoomId.value = null;
  inviteUrl.value = null;
  roomIdInput.value = '';
  connectionStatus.value = 'idle';
  currentBeat.value = null;
  driftMs.value = null;
  syncAccuracyMs.value = null;
  hasClockEstimate = false;
  selectedInstrument.value = null;
  joiningRoom.value = false;

  if (typeof window !== 'undefined') {
    const basePath = window.location.pathname.includes('/rooms') ? '/' : window.location.pathname;
    window.history.replaceState({}, '', basePath);
  }
}

async function handleSavePreset(preset: Preset) {
  if (!currentRoomId.value || !connection.value) return;
  try {
    await connection.value.invoke(
      'SavePreset',
      currentRoomId.value,
      preset.slot,
      preset.tempoBpm,
      preset.numerator,
      preset.denominator
    );
  } catch (error) {
    console.error('[clickband] Failed to store preset', error);
  }
}

async function handleClearPreset(slot: number) {
  if (!currentRoomId.value || !connection.value) return;
  try {
    await connection.value.invoke('ClearPreset', currentRoomId.value, slot);
  } catch (error) {
    console.error('[clickband] Failed to clear preset', error);
  }
}

async function handleActivatePreset(slot: number | null) {
  if (!currentRoomId.value || !connection.value) return;
  try {
    await connection.value.invoke('ActivatePreset', currentRoomId.value, slot);
  } catch (error) {
    console.error('[clickband] Failed to activate preset', error);
  }
}

async function handleShareRoom() {
  if (!roomState.value) return;
  const shareLink = getShareLink(roomState.value.roomId);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(shareLink);
    } else {
      const textarea = document.createElement('textarea');
      textarea.value = shareLink;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    shareFeedback.value = t('share.success');
  } catch (error) {
    console.error('[clickband] Clipboard copy failed', error);
    shareFeedback.value = t('share.error');
  }

  window.setTimeout(() => (shareFeedback.value = null), 4000);
}

function handleChangeInstrument() {
  showInstrumentModal.value = true;
}

function getShareLink(roomId: string): string {
  if (inviteUrl.value) {
    return inviteUrl.value;
  }
  const origin = window.location.origin.replace(/\/$/, '');
  const params = new URLSearchParams();
  params.set('roomId', roomId);
  if (selectedInstrument.value) {
    params.set('instrument', selectedInstrument.value.id);
  }
  const query = params.toString();
  return `${origin}/rooms${query ? `?${query}` : ''}`;
}

async function handleInstrumentSelect(option: InstrumentOption) {
  selectedInstrument.value = option;
  showInstrumentModal.value = false;
  if (connection.value && currentRoomId.value) {
    try {
      await connection.value.invoke('SetInstrument', option.id, option.label);
    } catch (error) {
      console.error('[clickband] Failed to update instrument', error);
    }
  }
}

function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
}

function applyTheme(mode: ThemeMode) {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', mode);
}

function persistTheme(mode: ThemeMode) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(THEME_STORAGE_KEY, mode);
}

function resolveStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') {
    return 'dark';
  }
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  return stored === 'light' || stored === 'dark' ? stored : 'dark';
}

function resolveInitialRoute(): { roomId: string; instrumentId?: string } {
  if (typeof window === 'undefined') {
    return { roomId: '' };
  }
  const parts = window.location.pathname.split('/').filter(Boolean);
  const roomsIndex = parts.indexOf('rooms');
  const params = new URLSearchParams(window.location.search);
  let roomId = roomsIndex !== -1 && parts[roomsIndex + 1] ? parts[roomsIndex + 1] : '';
  if (!roomId) {
    roomId = params.get('roomId') ?? '';
  }
  const instrumentId = params.get('instrument') ?? undefined;
  return { roomId, instrumentId };
}
</script>

<style scoped>
.app-shell {
  padding: var(--sp-6) var(--sp-4) var(--sp-7);
  display: flex;
  flex-direction: column;
  gap: var(--sp-5);
  max-width: 760px;
  margin: 0 auto;
}

/* --- Masthead: brand + global switches ----------------------------------- */
.masthead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-4);
  flex-wrap: wrap;
}

.brand {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  min-width: 0;
}

/* A brass escapement wheel, drawn with a conic gradient. */
.brand__mark {
  width: 38px;
  height: 38px;
  flex: 0 0 auto;
  border-radius: 50%;
  background:
    radial-gradient(circle at 50% 50%, var(--bg-deep) 0 26%, transparent 27%),
    conic-gradient(
      from 0deg,
      var(--m-brass-300) 0 6%, var(--m-brass-700) 6% 12.5%,
      var(--m-brass-300) 12.5% 18.5%, var(--m-brass-700) 18.5% 25%,
      var(--m-brass-300) 25% 31%, var(--m-brass-700) 31% 37.5%,
      var(--m-brass-300) 37.5% 43.5%, var(--m-brass-700) 43.5% 50%,
      var(--m-brass-300) 50% 56%, var(--m-brass-700) 56% 62.5%,
      var(--m-brass-300) 62.5% 68.5%, var(--m-brass-700) 68.5% 75%,
      var(--m-brass-300) 75% 81%, var(--m-brass-700) 81% 87.5%,
      var(--m-brass-300) 87.5% 93.5%, var(--m-brass-700) 93.5% 100%
    );
  border: 1px solid var(--accent-dark);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.5), inset 0 0 6px rgba(0, 0, 0, 0.4);
}

.brand__text {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
  min-width: 0;
}

.brand__name {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 1.3rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--accent-strong);
  text-shadow: 0 1px 0 rgba(0, 0, 0, 0.5);
}

.brand__tag {
  font-family: var(--font-stamp);
  font-size: 0.6rem;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.masthead__switches {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}

/* --- Layout -------------------------------------------------------------- */
.grid {
  display: flex;
  flex-direction: column;
  gap: var(--sp-5);
}

.panel {
  padding: var(--sp-5);
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}

.panel__header {
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--panel-border-soft);
}

.panel__header h2 {
  font-size: 1.45rem;
  margin-top: 2px;
}

.form-grid {
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}

.form-grid label {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 0;
}

.error {
  margin: 0;
  color: var(--text-primary);
  background: var(--error-bg);
  padding: 0.7rem 0.95rem;
  border-radius: var(--r-well);
  border: 1px solid var(--error-border);
  border-left: 3px solid var(--danger);
  font-size: 0.92rem;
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

/* --- Toast: a stamped brass tag ------------------------------------------ */
.toast {
  position: fixed;
  top: var(--sp-4);
  left: 50%;
  transform: translateX(-50%);
  z-index: 2000;
  background: var(--badge-connected-bg);
  color: var(--text-primary);
  border: 1px solid var(--badge-connected-border);
  border-radius: var(--r-hardware);
  padding: 0.6rem 1.25rem;
  box-shadow: var(--shadow-elevation);
  font-family: var(--font-stamp);
  font-size: 0.7rem;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  text-align: center;
}

@media (max-width: 640px) {
  .app-shell {
    padding: var(--sp-4) var(--sp-3) var(--sp-6);
    gap: var(--sp-4);
  }

  .grid {
    gap: var(--sp-4);
  }

  .panel {
    padding: var(--sp-4);
  }

}
</style>
