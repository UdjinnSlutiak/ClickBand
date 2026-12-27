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
          <!-- The mode drum. Turning it slides the whole bench aside and brings
               the other half of the workshop in from the side it turned towards. -->
          <ReelControl
            v-model="modeIndex"
            class="brand__mode"
            size="label"
            :values="MODE_VALUES"
            :labels="modeLabels"
            :aria-label="t('mode.label')"
          />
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
    <!-- Both site modes are mounted at once and only ever moved. Nothing here unmounts
         when the drum turns, so the room stays joined, the clock stays synchronised and
         the metronome keeps clicking the whole time you are over in the tuner. -->
    <div class="stage">
      <section
        class="stage__pane"
        :class="paneClass(MODE_METRONOME)"
        :inert="modeIndex !== MODE_METRONOME"
        :aria-hidden="modeIndex !== MODE_METRONOME"
      >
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

        <!-- Console, preset bank and crew: one chassis, so the room travels as a unit. -->
        <div v-else class="cabinet">
          <MetronomeControls
            :room-state="roomState"
            :connection-status="connectionStatus"
            :drift-ms="driftMs"
            :sync-accuracy-ms="syncAccuracyMs"
            :max-drift-ms="maxDriftMs"
            :is-busy="mutationBusy"
            :current-beat="currentBeat"
            :audio-ready="soundEnabled"
            :vibration-ready="vibrationReady"
            :is-broadcasting="isBroadcasting"
            :other-broadcasting="isOtherBroadcasting"
            :broadcaster-name="broadcasterName"
            :stream-latency-ms="streamLatencyMs"
            :stream-path="streamHealth?.path ?? null"
            :instrument-icon="selectedInstrument?.icon"
            :presets="presets"
            @start="handleStart"
            @stop="handleStop"
            @tempo-change="handleTempoChange"
            @toggle-audio="handleAudioToggle"
            @toggle-vibration="handleVibrationToggle"
            @toggle-broadcast="handleToggleBroadcast"
            @time-signature-change="handleTimeSignatureChange"
            @share="handleShareRoom"
            @change-instrument="handleChangeInstrument"
            @leave="handleLeaveRoom"
            @save-preset="handleSavePreset"
            @clear-preset="handleClearPreset"
            @activate-preset="handleActivatePreset"
          />
          <ParticipantList :participants="participants" />
        </div>

        <p v-if="audioBlocked" class="subtle-error">{{ t('audio.enablePrompt') }}</p>
        <p v-if="vibrationError" class="subtle-error">{{ vibrationError }}</p>
        <p v-if="streamError" class="subtle-error">{{ streamError }}</p>
      </section>

      <section
        class="stage__pane"
        :class="paneClass(MODE_TUNER)"
        :inert="modeIndex !== MODE_TUNER"
        :aria-hidden="modeIndex !== MODE_TUNER"
      >
        <TunerPanel :active="modeIndex === MODE_TUNER" :metronome-running="isMetronomeRunning" />
      </section>
    </div>

    <!-- Where the room's live feed comes out. Never shown; the knob is the control. -->
    <audio ref="remoteAudio" autoplay playsinline />
    <AudioInputModal
      v-if="showInputPicker"
      :devices="streamInputs"
      @select="handleInputChosen"
      @cancel="showInputPicker = false"
    />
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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import CreateRoomForm from '@/components/CreateRoomForm.vue';
import MetronomeControls from '@/components/MetronomeControls.vue';
import ParticipantList from '@/components/ParticipantList.vue';
import InstrumentModal from '@/components/InstrumentModal.vue';
import AudioInputModal from '@/components/AudioInputModal.vue';
import ReelControl from '@/components/ReelControl.vue';
import TunerPanel from '@/components/TunerPanel.vue';
import { createRoom, fetchRoom } from '@/services/apiClient';
import { resolveHubUrl } from '@/config';
import { MetronomeEngine } from '@/services/metronomeEngine';
import { ClockLink, type PeerClockSample } from '@/services/clockLink';
import { AudioStreamSession, type StreamHealth } from '@/services/audioStream';
import { INSTRUMENTS, type InstrumentOption } from '@/constants/instruments';
import type {
  AlignmentResult,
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
const SOUND_STORAGE_KEY = 'clickband-sound';
/** How long the browser gets to start audio by itself before we ask for a press. */
const AUDIO_GRACE_MS = 600;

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

/* --- Site mode -------------------------------------------------------------
   Two slots on the drum, in the order they sit on the bench. A pane's position
   follows from its slot rather than from a remembered direction, so the room
   always parks on the side the drum was turned away from.
   ---------------------------------------------------------------------------- */
const MODE_METRONOME = 0;
const MODE_TUNER = 1;
const MODE_VALUES = [MODE_METRONOME, MODE_TUNER];
const modeIndex = ref(MODE_METRONOME);
const modeLabels = computed(() => [t('mode.metronome'), t('mode.tuner')]);

function paneClass(index: number): string {
  if (index === modeIndex.value) return 'stage__pane--active';
  return index < modeIndex.value ? 'stage__pane--parked-left' : 'stage__pane--parked-right';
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
/** Server time minus performance.now(). Until measured, trust the system clock. */
const clockOffsetMs = ref(Date.now() - performance.now());
/** How far the clock estimate moved since the previous synchronization burst. */
const driftMs = ref<number | null>(null);
/** Uncertainty of the current estimate, bounded by half of the best round trip. */
const syncAccuracyMs = ref<number | null>(null);
const maxDriftMs = ref(DEFAULT_MAX_DRIFT_MS);
const pingSampleSize = ref(DEFAULT_PING_SAMPLE_SIZE);
const resyncIntervalMs = ref(DEFAULT_RESYNC_INTERVAL_MS);
let hasClockEstimate = false;
let resyncTimerId: number | null = null;
let alignmentTimerId: number | null = null;
/** A run that was already playing when we arrived, waiting for our clock to be measured. */
let pendingRun: MetronomeSyncPayload | null = null;
/** The listener's own choice: on unless they turned it off here, and remembered across visits. */
const soundEnabled = ref(resolveStoredSound());
/** Sound is on, but the browser wants a press before it will play any. */
const audioBlocked = ref(false);
/* --- Room audio ------------------------------------------------------------
   One participant streams a live input — a mixer feed, typically — straight to the others.
   The hub carries only signalling; the audio itself is peer-to-peer.
   ---------------------------------------------------------------------------- */
const broadcasterClientId = ref<string | null>(null);
const isBroadcasting = ref(false);
const streamLatencyMs = ref<number | null>(null);
/** Where the stream's delay is being spent, and whether it ever left the local network. */
const streamHealth = ref<StreamHealth | null>(null);
const streamErrorKey = ref<TranslationKey | null>(null);
const streamError = computed(() => (streamErrorKey.value ? t(streamErrorKey.value) : null));
const remoteAudio = ref<HTMLAudioElement | null>(null);
const streamInputs = ref<MediaDeviceInfo[]>([]);
const showInputPicker = ref(false);

/**
 * Whether the room's one broadcast slot is held by somebody else. This drives the knob's
 * disabled state on its own: it must not depend on resolving a display name, or a broadcaster
 * missing from the roster would leave the knob live for everyone.
 */
const isOtherBroadcasting = computed(
  () => !!broadcasterClientId.value && broadcasterClientId.value !== clientId.value
);

/** Their display name, when the roster knows it. Presentation only. */
const broadcasterName = computed(() => {
  if (!isOtherBroadcasting.value) return null;
  return (
    participants.value.find((p) => p.clientId === broadcasterClientId.value)?.displayName ?? null
  );
});

const audioStream = new AudioStreamSession(
  (target, payload) => sendSignal(target, payload),
  {
    onRemoteStream: (stream) => attachRemoteStream(stream),
    onHealth: (health) => {
      streamHealth.value = health;
      streamLatencyMs.value = health?.latencyMs ?? null;
      if (health) {
        // The one line that says whether "share it locally" is a problem or already solved.
        /* The line that says where the delay lives. A small jitter buffer next to a delay you
           can plainly hear means the time is being spent before the audio ever reaches the
           network — in the sender's capture path — and no amount of network work will touch it.
           `localAddress` says which adapter ICE actually chose, cable notwithstanding. */
        console.info('[clickband] Stream health', {
          path: health.path,
          via: health.localAddress,
          networkType: health.networkType,
          networkMs: health.networkMs,
          jitterBufferMs: health.bufferMs,
          jitterBufferTargetMs: health.targetMs,
          interarrivalJitterMs: health.jitterMs,
          packetsLost: health.packetsLost
        });
      }
    },
    onError: (error) => console.error('[clickband] Audio stream error', error)
  }
);

/** Lets devices on the same router compare clocks directly instead of through the server. */
const clockLink = new ClockLink(
  (target, payload) => sendSignal(target, payload),
  () => (hasClockEstimate ? clockOffsetMs.value : null)
);

const vibrationReady = ref(false);
const vibrationErrorKey = ref<TranslationKey | null>(null);
const vibrationError = computed(() =>
  vibrationErrorKey.value ? t(vibrationErrorKey.value) : null
);
const shareFeedback = ref<string | null>(null);
const isConnected = computed(() => roomState.value !== null);
/** The tuner shares the room's microphone-facing air, so it needs to know. */
const isMetronomeRunning = computed(() => roomState.value?.status === 1);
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
  metronome.onAudioReset(() => {
    const run = metronome.currentRun();
    if (run) scheduleAlignment(run, run.alignAfterMs);
  });
  metronome.onAudioStateChange(refreshAudioBlocked);
  metronome.setAudioEnabled(soundEnabled.value);
  requestAudio();
  // Any press will do, so a refreshed page gets its sound back on the first touch.
  window.addEventListener('click', requestAudio, true);
  window.addEventListener('keydown', handleUnlockKey, true);
  document.addEventListener('visibilitychange', requestAudio);
  if (currentRoomId.value) {
    joinRoom(currentRoomId.value);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('click', requestAudio, true);
  window.removeEventListener('keydown', handleUnlockKey, true);
  document.removeEventListener('visibilitychange', requestAudio);
  stopResyncLoop();
  cancelAlignment();
  clockLink.dispose();
  metronome.dispose();
  audioStream.dispose();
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
    await enterRoom(await ensureConnection(), roomId);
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

/** Joins on the current connection, then falls in with the metronome if it is already playing. */
async function enterRoom(hub: HubConnection, roomId: string) {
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
  joinPendingRun();
  scheduleNextResync(roomId);
}

/** A new connection is a stranger to the server, so the room has to be joined all over again. */
async function rejoinRoom(hub: HubConnection) {
  const roomId = currentRoomId.value;
  if (!roomId) return;
  try {
    await enterRoom(hub, roomId);
  } catch (error) {
    console.error('[clickband] Failed rejoining room', error);
    errorMessage.value = t('errors.joinRoom');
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

    const startedAt = performance.now();
    const response = (await hub.invoke(
      'PingServer',
      roomId,
      clientId.value,
      Date.now()
    )) as ClockSyncResponse;
    // performance.now() is monotonic, so the round trip survives a system clock adjustment.
    const rttMs = performance.now() - startedAt;
    const serverTime = new Date(response.serverTimestampUtc).getTime();
    const offsetMs = serverTime - (startedAt + rttMs / 2);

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

/**
 * Measures against the server and, where there is one, over the direct link. The peer sample is
 * dropped unless it beat the server's round trip, since that bounds how wrong each can be.
 */
async function measureClocks(
  roomId: string
): Promise<{ server: ClockSample; peer: PeerClockSample | null } | null> {
  const [server, peer] = await Promise.all([measureClockOffset(roomId), clockLink.measure()]);
  if (!server) return null;
  return { server, peer: peer && peer.rttMs < server.rttMs ? peer : null };
}

/** Refreshes the estimate the next start will use. Never moves a metronome that is playing. */
async function synchronizeClock(roomId: string) {
  const samples = await measureClocks(roomId);
  // A run may have started during the burst; its alignment owns the clock from then on.
  if (!samples || metronome.isRunning()) return;

  const { server, peer } = samples;
  const viaPeer = peer !== null && peer.peerServerOffsetMs !== null;
  const offsetMs = viaPeer ? peer.offsetMs + peer.peerServerOffsetMs! : server.offsetMs;

  driftMs.value = hasClockEstimate ? Math.abs(offsetMs - clockOffsetMs.value) : null;
  clockOffsetMs.value = offsetMs;
  hasClockEstimate = true;
  syncAccuracyMs.value = (viaPeer ? peer.rttMs : server.rttMs) / 2;

  console.info('[clickband] Clock sync complete', {
    roomId,
    offsetMs,
    serverRttMs: server.rttMs,
    peerRttMs: peer?.rttMs ?? null,
    driftMs: driftMs.value
  });
}

/**
 * The one correction a run gets. Clocks are measured straight away, while the first beats play;
 * when the delay is up the first click is reported and the server says how far to move.
 */
function scheduleAlignment(run: MetronomeSyncPayload, delayMs: number) {
  cancelAlignment();
  const roomId = run.roomId;
  const measuring = measureClocks(roomId).catch(() => null);

  alignmentTimerId = window.setTimeout(async () => {
    alignmentTimerId = null;
    try {
      const samples = await measuring;
      const firstClickLocalMs = metronome.firstClickLocalMs();
      const isCurrent = () => metronome.currentRun()?.runId === run.runId;
      if (!samples || firstClickLocalMs === null || !isCurrent()) return;

      const result = (await connection.value?.invoke('ReportFirstClick', roomId, {
        runId: run.runId,
        firstClickLocalMs,
        serverOffsetMs: samples.server.offsetMs,
        peerConnectionId: samples.peer?.peerConnectionId ?? null,
        peerOffsetMs: samples.peer?.offsetMs ?? null
      })) as AlignmentResult | null | undefined;
      if (!result || !isCurrent()) return;

      metronome.applyAlignment(result.adjustMs, result.clockOffsetMs);
      clockOffsetMs.value = result.clockOffsetMs;
      hasClockEstimate = true;
      console.info('[clickband] Metronome aligned', {
        ...result,
        serverRttMs: samples.server.rttMs,
        peerRttMs: samples.peer?.rttMs ?? null
      });
    } catch (error) {
      console.warn('[clickband] Metronome alignment failed', error);
    }
  }, Math.max(0, delayMs));
}

function beginRun(run: MetronomeSyncPayload) {
  metronome.start(run, clockOffsetMs.value);
  const untilFirstBeat =
    new Date(run.startAtUtc).getTime() - (performance.now() + clockOffsetMs.value);
  // Joining midway, the first beat is long gone; the delay then counts from now.
  scheduleAlignment(run, Math.max(0, untilFirstBeat) + run.alignAfterMs);
  currentBeat.value = 0;
}

function haltRun() {
  cancelAlignment();
  metronome.stop();
  currentBeat.value = null;
}

/** Falls in with a run already playing. One we never stopped playing is left untouched. */
function joinPendingRun() {
  const run = pendingRun;
  pendingRun = null;
  if (run && metronome.currentRun()?.runId !== run.runId) {
    beginRun(run);
    console.info('[clickband] Joined a running metronome', run);
  }
}

function cancelAlignment() {
  if (alignmentTimerId !== null) {
    window.clearTimeout(alignmentTimerId);
    alignmentTimerId = null;
  }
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

/**
 * Keeps the estimate fresh between runs, so the next start begins close. A playing metronome is
 * never touched from here: its one correction is the first-click alignment.
 */
function scheduleNextResync(roomId: string) {
  stopResyncLoop();
  resyncTimerId = window.setTimeout(async () => {
    resyncTimerId = null;
    if (currentRoomId.value !== roomId) return;
    try {
      if (!metronome.isRunning()) {
        await synchronizeClock(roomId);
      }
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
  hub.onreconnected(() => {
    connectionStatus.value = 'connected';
    void rejoinRoom(hub);
  });
  hub.onclose(() => (connectionStatus.value = 'disconnected'));

  hub.on('RoomSnapshot', (snapshot: RoomSnapshot) => {
    // Signalling can begin before the JoinRoom call itself returns, and it needs the room id.
    currentRoomId.value = snapshot.room.roomId;
    clockLink.setReference(snapshot.clockReferenceConnectionId ?? null, hub.connectionId);
    roomState.value = snapshot.room;
    pendingRun = snapshot.activeRun ?? null;
    if (!pendingRun && metronome.isRunning()) {
      // It was stopped while we were away.
      haltRun();
    }
    participants.value = snapshot.participants;
    presets.value = snapshot.presets ?? [];
    inviteUrl.value = snapshot.inviteUrl;
    connectionStatus.value = 'connected';
    broadcasterClientId.value = snapshot.broadcasterClientId ?? null;
    if (broadcasterClientId.value && broadcasterClientId.value !== clientId.value) {
      void requestBroadcastStream();
    }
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

  hub.on('BroadcastStarted', (clientId: string) => {
    broadcasterClientId.value = clientId;
    // Everyone but the source pulls the feed; the broadcaster never dials itself.
    if (!isBroadcasting.value) {
      void requestBroadcastStream();
    }
    console.info('[clickband] Broadcast started by', clientId);
  });

  hub.on('BroadcastStopped', () => {
    broadcasterClientId.value = null;
    audioStream.stopListening();
    console.info('[clickband] Broadcast stopped');
  });

  /** Broadcaster side: someone wants the feed, so open a connection to them. */
  hub.on('ListenerWaiting', (listenerConnectionId: string) => {
    void audioStream.offerTo(listenerConnectionId);
  });

  hub.on('Signal', (fromConnectionId: string, payload: string) => {
    if (clockLink.handleSignal(fromConnectionId, payload)) return;
    void audioStream.handleSignal(fromConnectionId, payload);
  });

  hub.on('ClockReferenceChanged', (referenceConnectionId: string) => {
    clockLink.setReference(referenceConnectionId, hub.connectionId);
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
    pendingRun = null;
    beginRun(payload);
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
    pendingRun = null;
    haltRun();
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
      // Keep trying for as long as the page is open; the default gives up after 40 seconds.
      .withAutomaticReconnect({
        nextRetryDelayInMilliseconds: ({ previousRetryCount }) =>
          Math.min(500 * 2 ** previousRetryCount, 5000)
      })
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

function refreshAudioBlocked() {
  audioBlocked.value = metronome.isAudioBlocked();
}

/** Starts audio output if sound is on. The browser ignores this until the page has been pressed. */
function requestAudio() {
  if (!metronome.isAudioBlocked()) return;
  metronome.unlockAudio();
  window.setTimeout(refreshAudioBlocked, AUDIO_GRACE_MS);
}

/** A key pressed on a button also clicks it, and that click is what should do the unlocking. */
function handleUnlockKey(event: KeyboardEvent) {
  if (!(event.target instanceof HTMLButtonElement)) requestAudio();
}

function handleAudioToggle(enabled: boolean) {
  // While the browser holds the sound back, pressing the knob means "let me hear it", not "off".
  if (!enabled && metronome.isAudioBlocked()) {
    requestAudio();
    return;
  }
  soundEnabled.value = enabled;
  window.localStorage.setItem(SOUND_STORAGE_KEY, enabled ? 'on' : 'off');
  metronome.setAudioEnabled(enabled);
  requestAudio();
  refreshAudioBlocked();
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
  pendingRun = null;
  cancelAlignment();
  clockLink.dispose();
  metronome.stop();
  roomState.value = null;
  participants.value = [];
  presets.value = [];
  vibrationReady.value = false;
  vibrationErrorKey.value = null;
  audioStream.dispose();
  broadcasterClientId.value = null;
  isBroadcasting.value = false;
  streamLatencyMs.value = null;
  streamHealth.value = null;
  streamErrorKey.value = null;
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

/* --- Room audio ------------------------------------------------------------- */

function sendSignal(targetConnectionId: string, payload: string): Promise<void> {
  if (!currentRoomId.value || !connection.value) {
    return Promise.resolve();
  }
  return connection.value.invoke('SendSignal', currentRoomId.value, targetConnectionId, payload);
}

async function requestBroadcastStream() {
  if (!currentRoomId.value || !connection.value) return;
  try {
    await connection.value.invoke('RequestBroadcastStream', currentRoomId.value);
  } catch (error) {
    console.error('[clickband] Failed to request the room stream', error);
  }
}

/** Plays the incoming feed. Autoplay is fine here: reaching this needs a press first. */
async function attachRemoteStream(stream: MediaStream | null) {
  await nextTick();
  const element = remoteAudio.value;
  if (!element) return;

  element.srcObject = stream;
  if (!stream) return;
  try {
    await element.play();
  } catch (error) {
    console.error('[clickband] Could not start stream playback', error);
    streamErrorKey.value = 'stream.playbackBlocked';
  }
}

async function handleToggleBroadcast(enabled: boolean) {
  if (!currentRoomId.value || !connection.value) return;

  if (!enabled) {
    audioStream.stopCapture();
    isBroadcasting.value = false;
    streamErrorKey.value = null;
    try {
      await connection.value.invoke('StopBroadcast', currentRoomId.value);
    } catch (error) {
      console.error('[clickband] Failed to stop the broadcast', error);
    }
    return;
  }

  if (!AudioStreamSession.isSupported()) {
    streamErrorKey.value = 'stream.unsupported';
    return;
  }

  // Which input matters more than anything else here: the desk is one entry in this list,
  // alongside the built-in mic. Streaming the default would almost always be the wrong one.
  try {
    streamInputs.value = await AudioStreamSession.listInputs();
  } catch (error) {
    console.error('[clickband] Could not enumerate audio inputs', error);
    streamErrorKey.value = 'stream.captureDenied';
    return;
  }

  streamErrorKey.value = null;
  showInputPicker.value = true;
}

async function handleInputChosen(deviceId: string) {
  showInputPicker.value = false;
  if (!currentRoomId.value || !connection.value) return;

  try {
    // Capture first: no point claiming the room's slot if the device refuses the input.
    await audioStream.startCapture(deviceId);
  } catch (error) {
    console.error('[clickband] Could not open an audio input', error);
    streamErrorKey.value = 'stream.captureDenied';
    return;
  }

  try {
    await connection.value.invoke('StartBroadcast', currentRoomId.value);
    isBroadcasting.value = true;
    streamErrorKey.value = null;
    // Anyone already listening dropped when the last broadcast ended, so they re-ask.
  } catch (error) {
    audioStream.stopCapture();
    console.error('[clickband] Failed to start the broadcast', error);
    streamErrorKey.value = 'stream.slotTaken';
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

function resolveStoredSound(): boolean {
  return typeof window === 'undefined' || window.localStorage.getItem(SOUND_STORAGE_KEY) !== 'off';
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

/* The mode drum sits where the tagline used to, under the maker's name. */
.brand__mode {
  width: 170px;
  margin-top: 3px;
}

/* --- Stage: the two site modes ------------------------------------------- */
.stage {
  position: relative;
}

.stage__pane {
  display: flex;
  flex-direction: column;
  gap: var(--sp-5);
  /* Visibility is held back until the slide is over, so the pane leaving stays
     drawn on its way out and stops being painted once it is gone. */
  transition:
    transform 420ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 280ms ease,
    visibility 0s linear 420ms;
}

.stage__pane--active {
  transform: none;
  opacity: 1;
  visibility: visible;
  transition:
    transform 420ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 280ms ease;
}

/* Parked: taken out of the flow so the bench is only as tall as the mode on it,
   but still mounted and still holding all of its state. */
.stage__pane--parked-left,
.stage__pane--parked-right {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}

.stage__pane--parked-left {
  transform: translateX(-32%);
}

.stage__pane--parked-right {
  transform: translateX(32%);
}

/* --- Cabinet: the room's modules in one chassis --------------------------- */
.cabinet {
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
  padding: var(--sp-3);
  border-radius: calc(var(--r-plate) + 5px);
  background: var(--surface-glow);
  border: 1px solid var(--panel-border-soft);
  box-shadow: inset 0 1px 0 rgba(247, 227, 176, 0.1), var(--shadow-elevation);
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

  .cabinet {
    padding: var(--sp-2);
    gap: var(--sp-3);
  }

  .brand__mode {
    width: 146px;
  }
}
</style>
