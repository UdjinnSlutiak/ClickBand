export interface RoomState {
  roomId: string;
  tempoBpm: number;
  timeSignature: string;
  status: number;
  createdAt: string;
  lastUpdatedAt: string;
  scheduledStartAt?: string;
  lastServerBeatTimestamp?: string;
  createdBy?: string;
  /** Preset slot driving the room, or null when the tempo was set by hand. */
  activePresetSlot?: number | null;
}

export interface Participant {
  clientId: string;
  displayName: string;
  joinedAt: string;
  instrumentId?: string;
  capabilities?: Record<string, string>;
}

export interface RoomSnapshot {
  room: RoomState;
  participants: Participant[];
  presets: Preset[];
  inviteUrl: string;
  /** Who is already streaming audio into the room, if anyone. */
  broadcasterClientId?: string | null;
  /** The member whose clock the others measure against over the local network. */
  clockReferenceConnectionId?: string | null;
  /** The metronome already playing in the room, if it is. */
  activeRun?: MetronomeSyncPayload | null;
}

export interface RoomResponsePayload {
  roomId: string;
  tempoBpm: number;
  timeSignature: string;
  status: number;
  createdAt: string;
  lastUpdatedAt: string;
  scheduledStartAt?: string;
  lastServerBeatTimestamp?: string;
  createdBy?: string;
  inviteUrl: string;
  participants: Participant[];
}

export interface MetronomeSyncPayload {
  roomId: string;
  tempoBpm: number;
  beatIntervalMs: number;
  serverTimestampUtc: string;
  startAtUtc: string;
  timeSignature?: string;
  /** Identifies this run in the first-click report. */
  runId: string;
  /** How long after the first beat clients report it and get aligned. */
  alignAfterMs: number;
}

export interface AlignmentResult {
  /** How far to move the click: positive is later, negative is earlier. */
  adjustMs: number;
  /** Server time minus local time, as the server settled it. */
  clockOffsetMs: number;
  /** Whether clocks were compared over the direct link instead of the hub. */
  viaPeer: boolean;
}

export interface ClockSyncResponse {
  serverTimestampUtc: string;
  maxDriftMs: number;
  /** Ping samples the client should take per synchronization burst. */
  pingSampleSize: number;
  /** How often the client should re-estimate its clock offset while stopped, in milliseconds. */
  resyncIntervalMs: number;
}

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/** A stored tempo + time signature that a preset knob can recall. */
export interface Preset {
  slot: number;
  tempoBpm: number;
  numerator: number;
  denominator: number;
}
