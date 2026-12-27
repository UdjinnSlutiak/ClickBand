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
/** Audio-clock readings kept for the first-click measurement: about the last 3 s of ticks. */
const MAX_AUDIO_SAMPLES = 120;
/** An output timestamp further behind the context than this is not believable. */
const MAX_TIMESTAMP_LAG_S = 0.5;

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
 *
 * Once anchored the grid is rigid. The only thing that moves it during a run is
 * `applyAlignment`, called once with the correction the server worked out.
 *
 * "Local" times are performance.now(): monotonic, so a system clock adjustment cannot shift them.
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
  private audioEnabled = true;
  private vibrationEnabled = false;
  private anchorServerMs = 0;
  private anchorAudioTime = 0;
  /** Read once per anchor: browsers report a value that wanders, and following it is audible. */
  private anchorLatencyS = 0;
  /** Whether the anchor was taken on a running context and has been valid ever since. */
  private audioAnchored = false;
  /** Local time at which audio time zero would have been heard, sampled over and over. */
  private audioSamples: number[] = [];
  private audioResetListener: (() => void) | null = null;
  private audioStateListener: (() => void) | null = null;

  /**
   * Whether clicks are wanted at all. This is the listener's choice and nothing else changes it;
   * a browser holding the sound back is a separate matter, reported by `isAudioBlocked`.
   */
  setAudioEnabled(enabled: boolean): void {
    this.audioEnabled = enabled;
  }

  /** Sound is wanted, but the browser is not letting it play yet. */
  isAudioBlocked(): boolean {
    return (
      this.audioEnabled && getAudioContextCtor() !== null && this.audioContext?.state !== 'running'
    );
  }

  /** Called whenever the browser starts or stops the audio output. */
  onAudioStateChange(listener: () => void): void {
    this.audioStateListener = listener;
  }

  /**
   * Asks the browser to let sound through. Safe to call at any time: without a press behind it
   * the request is simply ignored. Nothing is returned because a blocked resume() may never
   * settle; the outcome arrives through `onAudioStateChange`.
   */
  unlockAudio(): void {
    const Ctor = getAudioContextCtor();
    if (!this.audioEnabled || !Ctor || this.audioContext?.state === 'running') {
      return;
    }
    if (!this.audioContext) {
      const created = new Ctor();
      this.audioContext = created;
      created.addEventListener('statechange', () => {
        if (created.state === 'running') {
          this.recoverAudioGrid();
        } else {
          // Audio time stands still while suspended, so the anchor no longer means anything.
          this.audioAnchored = false;
        }
        this.audioStateListener?.();
      });
    }
    this.audioContext.resume().catch(() => undefined);
    this.primeAudio();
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

  /** The run being played, or null when stopped. */
  currentRun(): MetronomeSyncPayload | null {
    return this.payload;
  }

  /** Called when audio had to be re-anchored mid-run, which calls for a fresh alignment. */
  onAudioReset(listener: () => void): void {
    this.audioResetListener = listener;
  }

  onBeat(listener: BeatListener): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  /**
   * When the first beat of this run was heard, on the local clock.
   *
   * Taken from the audio clock rather than from the plan, so it includes everything the start
   * could not know: a coarse first reading of audio time, and an output latency that browsers
   * only report properly once sound is flowing. Null when nothing is playing.
   */
  firstClickLocalMs(): number | null {
    if (!this.payload) {
      return null;
    }
    if (!this.audioAnchored || this.audioSamples.length === 0) {
      // No sound on this device; its lamp and vibration follow the plain clock.
      return this.startAtServerMs - this.clockOffsetMs;
    }
    const sorted = [...this.audioSamples].sort((a, b) => a - b);
    return this.beatAudioTime(0) * 1000 + sorted[Math.floor(sorted.length / 2)];
  }

  /**
   * Moves the grid by the amount the server asked for. Clicks already queued inside the
   * lookahead window stay where they are; the next one lands in the corrected place.
   */
  applyAlignment(adjustMs: number, clockOffsetMs: number): void {
    if (!this.payload) {
      return;
    }
    this.anchorAudioTime += adjustMs / 1000;
    this.clockOffsetMs = clockOffsetMs;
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
    return performance.now() + this.clockOffsetMs;
  }

  private reanchor(): void {
    this.anchorServerMs = this.serverNow();
    const ctx = this.audioContext;
    this.anchorAudioTime = ctx?.currentTime ?? 0;
    this.anchorLatencyS = ctx ? this.outputLatencySeconds(ctx) : 0;
    this.audioAnchored = ctx?.state === 'running';
    this.audioSamples = [];
  }

  /**
   * Audio time only means something while the context runs, so a grid whose context has just
   * started, or come back from an interruption, needs a new anchor. Muting does not count.
   */
  private recoverAudioGrid(): void {
    if (!this.payload || this.audioAnchored) {
      return;
    }
    this.reanchor();
    this.audioResetListener?.();
  }

  /** The audio time to schedule a beat for so that it is heard on the grid. */
  private beatAudioTime(index: number): number {
    return (
      this.anchorAudioTime +
      (this.beatServerTime(index) - this.anchorServerMs) / 1000 -
      this.anchorLatencyS
    );
  }

  /**
   * One reading of how audio time maps to local time at the speaker. The output timestamp says
   * so directly; where it is missing or implausible, the clock plus reported latency stands in.
   */
  private sampleAudioClock(): void {
    const ctx = this.audioContext;
    if (!ctx || !this.audioAnchored || ctx.state !== 'running') {
      return;
    }
    const now = performance.now();
    let sample = now - (ctx.currentTime - this.outputLatencySeconds(ctx)) * 1000;

    const stamp = ctx.getOutputTimestamp?.();
    if (stamp?.contextTime && stamp.performanceTime) {
      const lag = ctx.currentTime - stamp.contextTime;
      if (lag > 0 && lag < MAX_TIMESTAMP_LAG_S && Math.abs(now - stamp.performanceTime) < 1000) {
        sample = stamp.performanceTime - stamp.contextTime * 1000;
      }
    }

    this.audioSamples.push(sample);
    if (this.audioSamples.length > MAX_AUDIO_SAMPLES) {
      this.audioSamples.shift();
    }
  }

  private beatServerTime(index: number): number {
    return this.startAtServerMs + index * this.beatIntervalMs;
  }

  private pump(): void {
    if (!this.payload) {
      return;
    }
    this.sampleAudioClock();
    let scheduled = 0;
    while (this.isDue(this.nextBeatIndex) && scheduled < MAX_BEATS_PER_PUMP) {
      this.scheduleBeat(this.nextBeatIndex);
      this.nextBeatIndex += 1;
      scheduled += 1;
    }
  }

  private isDue(index: number): boolean {
    if (this.beatServerTime(index) <= this.serverNow() + LOOKAHEAD_MS) {
      return true;
    }
    // With a long output latency the click has to be queued well before the beat itself.
    const ctx = this.audioContext;
    return (
      this.audioAnchored &&
      !!ctx &&
      this.beatAudioTime(index) <= ctx.currentTime + LOOKAHEAD_MS / 1000
    );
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
      this.playClick(accent, Math.max(ctx.currentTime, this.beatAudioTime(index)));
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
