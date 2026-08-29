import type { MetronomeSyncPayload } from '@/types';
import { Accent, type AccentLevel, accentPatternFor, parseSignature } from '@/services/meter';

type BeatListener = (beatIndex: number) => void;

/** How far ahead of the audio clock clicks are queued. */
const LOOKAHEAD_MS = 200;
/** How often the scheduler tops up that window. Timer jitter here is absorbed by the lookahead. */
const SCHEDULER_TICK_MS = 25;
/** Sanity bound for AudioContext.outputLatency so a bogus value cannot shift the grid. */
const MAX_OUTPUT_LATENCY_S = 0.25;
/** Guard against runaway loops if a payload ever carries a degenerate interval. */
const MAX_BEATS_PER_PUMP = 128;

/**
 * Pulse length per accent. The Vibration API exposes duration and nothing else — there is no
 * intensity control — so the three voices are told apart by how long the buzz lasts.
 */
const VIBRATION_MS: Record<AccentLevel, number> = {
  [Accent.Strong]: 55,
  [Accent.Medium]: 30,
  [Accent.Weak]: 14
};
/** Never let a pulse run into the next beat, however fast the grid is. */
const MAX_VIBRATION_DUTY = 0.4;

const canVibrate = () =>
  typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

const getAudioContextCtor = () => {
  if (typeof window === 'undefined') {
    return null;
  }
  return window.AudioContext || (window as any).webkitAudioContext || null;
};

/**
 * Server-authoritative metronome.
 *
 * Clicks are scheduled directly on the AudioContext clock: the engine anchors server time to
 * audio time once, then queues every click a fixed window ahead of playback. Timer jitter and
 * background-tab throttling therefore affect only when the queue is topped up, never when a
 * click is heard. Visual beat callbacks stay on ordinary timers, where a few ms do not matter.
 */
export class MetronomeEngine {
  private schedulerId: number | null = null;
  private uiTimers = new Set<number>();
  private listeners: BeatListener[] = [];
  private payload: MetronomeSyncPayload | null = null;
  private startAtServerMs = 0;
  private beatIntervalMs = 500;
  private nextBeatIndex = 0;
  private clockOffsetMs = 0;
  private audioContext: AudioContext | null = null;
  private accentPattern: AccentLevel[] = accentPatternFor(4);
  private audioEnabled = false;
  private vibrationEnabled = false;
  private anchorServerMs = 0;
  private anchorAudioTime = 0;

  async enableAudio(): Promise<boolean> {
    if (this.isAudioEnabled()) {
      return true;
    }
    const Ctor = getAudioContextCtor();
    if (!Ctor) {
      return false;
    }
    if (!this.audioContext) {
      this.audioContext = new Ctor();
    }
    try {
      await this.audioContext.resume();
      // resume() can settle while the context is still blocked by the autoplay policy.
      if (this.audioContext.state !== 'running') {
        this.audioEnabled = false;
        return false;
      }
      this.primeAudio();
      this.audioEnabled = true;
      // Audio time only becomes meaningful once the context runs, so re-anchor a running grid.
      if (this.payload) {
        this.reanchor();
      }
      return true;
    } catch {
      return false;
    }
  }

  isAudioEnabled(): boolean {
    return this.audioEnabled && this.audioContext?.state === 'running';
  }

  disableAudio(): void {
    this.audioEnabled = false;
  }

  /**
   * Buzzing needs no permission, but it does need sticky user activation, so this is only ever
   * called straight off the press that turns it on.
   */
  enableVibration(): boolean {
    if (!canVibrate()) {
      this.vibrationEnabled = false;
      return false;
    }
    this.vibrationEnabled = true;
    return true;
  }

  isVibrationEnabled(): boolean {
    return this.vibrationEnabled;
  }

  disableVibration(): void {
    this.vibrationEnabled = false;
    this.cancelVibration();
  }

  start(syncPayload: MetronomeSyncPayload, clockOffsetMs: number): void {
    this.stop();
    this.payload = syncPayload;
    this.clockOffsetMs = clockOffsetMs;
    this.startAtServerMs = new Date(syncPayload.startAtUtc).getTime();
    this.beatIntervalMs = syncPayload.beatIntervalMs > 0 ? syncPayload.beatIntervalMs : 500;
    this.accentPattern = accentPatternFor(parseSignature(syncPayload.timeSignature)[0]);
    this.reanchor();
    // Align to the next beat boundary of the grid, so a late joiner falls straight into it.
    this.nextBeatIndex = Math.max(
      0,
      Math.ceil((this.serverNow() - this.startAtServerMs) / this.beatIntervalMs)
    );
    this.schedulerId = window.setInterval(() => this.pump(), SCHEDULER_TICK_MS);
    this.pump();
  }

  stop(): void {
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    for (const timer of this.uiTimers) {
      window.clearTimeout(timer);
    }
    this.uiTimers.clear();
    this.cancelVibration();
    this.nextBeatIndex = 0;
    this.payload = null;
  }

  isRunning(): boolean {
    return this.schedulerId !== null;
  }

  onBeat(listener: BeatListener): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  /**
   * Applies a freshly measured clock offset. Clicks already queued inside the lookahead window
   * keep the old mapping (worst case LOOKAHEAD_MS of stale correction); everything scheduled
   * afterwards uses the new one.
   */
  applyDriftCorrection(offsetMs: number): void {
    this.clockOffsetMs = offsetMs;
    if (!this.payload) {
      return;
    }
    this.reanchor();
    this.pump();
  }

  dispose(): void {
    this.stop();
    this.listeners = [];
    const ctx = this.audioContext;
    this.audioContext = null;
    this.audioEnabled = false;
    this.vibrationEnabled = false;
    void ctx?.close().catch(() => undefined);
  }

  private serverNow(): number {
    return Date.now() + this.clockOffsetMs;
  }

  private reanchor(): void {
    this.anchorServerMs = this.serverNow();
    this.anchorAudioTime = this.audioContext?.currentTime ?? 0;
  }

  private beatServerTime(index: number): number {
    return this.startAtServerMs + index * this.beatIntervalMs;
  }

  private pump(): void {
    if (!this.payload) {
      return;
    }
    const horizon = this.serverNow() + LOOKAHEAD_MS;
    let scheduled = 0;
    while (this.beatServerTime(this.nextBeatIndex) <= horizon && scheduled < MAX_BEATS_PER_PUMP) {
      this.scheduleBeat(this.nextBeatIndex);
      this.nextBeatIndex += 1;
      scheduled += 1;
    }
  }

  private scheduleBeat(index: number): void {
    const beatServerMs = this.beatServerTime(index);
    const pulse = index % this.accentPattern.length;
    const beatWithinMeasure = pulse + 1;
    const accent = this.accentPattern[pulse];

    const ctx = this.audioContext;
    if (this.audioEnabled && ctx && ctx.state === 'running') {
      // Sound leaves the speakers outputLatency after the time it is scheduled for, so pull the
      // click forward by that amount to keep what listeners hear aligned across devices.
      const when =
        this.anchorAudioTime +
        (beatServerMs - this.anchorServerMs) / 1000 -
        this.outputLatencySeconds(ctx);
      this.playClick(accent, Math.max(ctx.currentTime, when));
    }

    const uiDelay = Math.max(0, beatServerMs - this.serverNow());
    const timer = window.setTimeout(() => {
      this.uiTimers.delete(timer);
      // Vibration can only be asked for at the moment it should happen, so unlike the click it
      // rides the UI clock rather than being queued ahead on the audio one.
      this.pulse(accent);
      for (const listener of this.listeners) {
        listener(beatWithinMeasure);
      }
    }, uiDelay);
    this.uiTimers.add(timer);
  }

  private pulse(accent: AccentLevel): void {
    if (!this.vibrationEnabled || !canVibrate()) {
      return;
    }
    const ceiling = this.beatIntervalMs * MAX_VIBRATION_DUTY;
    const duration = Math.max(1, Math.round(Math.min(VIBRATION_MS[accent], ceiling)));
    try {
      navigator.vibrate(duration);
    } catch {
      // A device that refuses mid-session is not worth tearing the metronome down over.
    }
  }

  private cancelVibration(): void {
    if (!canVibrate()) {
      return;
    }
    try {
      navigator.vibrate(0);
    } catch {
      // Nothing to undo.
    }
  }

  private outputLatencySeconds(ctx: AudioContext): number {
    const reported = ctx.outputLatency ?? ctx.baseLatency ?? 0;
    if (!Number.isFinite(reported) || reported <= 0) {
      return 0;
    }
    return Math.min(reported, MAX_OUTPUT_LATENCY_S);
  }

  /** Three voices: downbeat, group head, and the pulses in between. */
  private static readonly VOICES = {
    [Accent.Strong]: { frequency: 1400, peak: 0.62, decay: 0.09 },
    [Accent.Medium]: { frequency: 1050, peak: 0.42, decay: 0.075 },
    [Accent.Weak]: { frequency: 800, peak: 0.24, decay: 0.06 }
  } as const;

  private playClick(accent: AccentLevel, when: number): void {
    const ctx = this.audioContext;
    if (!ctx) {
      return;
    }

    const voice = MetronomeEngine.VOICES[accent];

    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();

    oscillator.type = 'square';
    oscillator.frequency.value = voice.frequency;

    gainNode.gain.setValueAtTime(0.0001, when);
    gainNode.gain.exponentialRampToValueAtTime(voice.peak, when + 0.005);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, when + voice.decay);

    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);

    oscillator.onended = () => {
      oscillator.disconnect();
      gainNode.disconnect();
    };

    oscillator.start(when);
    oscillator.stop(when + 0.1);
  }

  private primeAudio(): void {
    const ctx = this.audioContext;
    if (!ctx) {
      return;
    }
    const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    try {
      source.start();
    } catch {
      // ignore failures during priming
    }
  }
}
