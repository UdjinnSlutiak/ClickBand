import type { MetronomeSyncPayload } from '@/types';

type BeatListener = (beatIndex: number) => void;

/** How far ahead of the audio clock clicks are queued. */
const LOOKAHEAD_MS = 200;
/** How often the scheduler tops up that window. Timer jitter here is absorbed by the lookahead. */
const SCHEDULER_TICK_MS = 25;
/** Sanity bound for AudioContext.outputLatency so a bogus value cannot shift the grid. */
const MAX_OUTPUT_LATENCY_S = 0.25;
/** Guard against runaway loops if a payload ever carries a degenerate interval. */
const MAX_BEATS_PER_PUMP = 128;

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
  private beatsPerMeasure = 4;
  private audioEnabled = false;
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

  start(syncPayload: MetronomeSyncPayload, clockOffsetMs: number): void {
    this.stop();
    this.payload = syncPayload;
    this.clockOffsetMs = clockOffsetMs;
    this.startAtServerMs = new Date(syncPayload.startAtUtc).getTime();
    this.beatIntervalMs = syncPayload.beatIntervalMs > 0 ? syncPayload.beatIntervalMs : 500;
    this.beatsPerMeasure = this.parseBeatsPerMeasure(syncPayload.timeSignature);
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
    const beatWithinMeasure = (index % this.beatsPerMeasure) + 1;

    const ctx = this.audioContext;
    if (this.audioEnabled && ctx && ctx.state === 'running') {
      // Sound leaves the speakers outputLatency after the time it is scheduled for, so pull the
      // click forward by that amount to keep what listeners hear aligned across devices.
      const when =
        this.anchorAudioTime +
        (beatServerMs - this.anchorServerMs) / 1000 -
        this.outputLatencySeconds(ctx);
      this.playClick(beatWithinMeasure, Math.max(ctx.currentTime, when));
    }

    const uiDelay = Math.max(0, beatServerMs - this.serverNow());
    const timer = window.setTimeout(() => {
      this.uiTimers.delete(timer);
      for (const listener of this.listeners) {
        listener(beatWithinMeasure);
      }
    }, uiDelay);
    this.uiTimers.add(timer);
  }

  private outputLatencySeconds(ctx: AudioContext): number {
    const reported = ctx.outputLatency ?? ctx.baseLatency ?? 0;
    if (!Number.isFinite(reported) || reported <= 0) {
      return 0;
    }
    return Math.min(reported, MAX_OUTPUT_LATENCY_S);
  }

  private playClick(beat: number, when: number): void {
    const ctx = this.audioContext;
    if (!ctx) {
      return;
    }

    const accent = beat === 1;

    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();

    oscillator.type = 'square';
    oscillator.frequency.value = accent ? 1200 : 900;

    gainNode.gain.setValueAtTime(0.0001, when);
    gainNode.gain.exponentialRampToValueAtTime(accent ? 0.6 : 0.3, when + 0.005);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, when + 0.08);

    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);

    oscillator.onended = () => {
      oscillator.disconnect();
      gainNode.disconnect();
    };

    oscillator.start(when);
    oscillator.stop(when + 0.1);
  }

  private parseBeatsPerMeasure(signature?: string): number {
    if (!signature) return 4;
    const [numerator] = signature.split('/').map((part) => parseInt(part, 10));
    return Number.isFinite(numerator) && numerator > 0 ? numerator : 4;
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
