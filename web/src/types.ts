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
}

export interface ClockSyncResponse {
  serverTimestampUtc: string;
  maxDriftMs: number;
  /** Ping samples the client should take per synchronization burst. */
  pingSampleSize: number;
  /** How often the client should re-estimate its clock offset, in milliseconds. */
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
