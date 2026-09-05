/**
 * Microphone pitch detection for the tuner.
 *
 * The detector is the McLeod Pitch Method (MPM): a normalised square difference function
 * (NSDF) rather than plain autocorrelation, key-maxima picking rather than "tallest peak",
 * and parabolic interpolation on the winning lag. Plain autocorrelation is the classic way
 * to build a tuner that reads a low E as a fifth above itself — a guitar string sounds a
 * stack of overtones, and the strongest correlation peak is often one of them, not the
 * fundamental. NSDF plus key maxima is what makes MPM hold on to the fundamental instead.
 *
 * Two passes, for cost and for precision:
 *
 *  1. Coarse. The signal is band-limited to roughly 2 kHz by the filter chain and then
 *     decimated to ~6 kHz, where a full NSDF sweep costs a few hundred thousand operations
 *     instead of tens of millions. That is enough to identify *which* period we are on.
 *  2. Fine. The winning lag is re-measured at the full sample rate over a handful of lags
 *     either side of it. At 6 kHz a lag is worth several cents near the top of the range,
 *     which is far too coarse to tune by; at 48 kHz the same interpolation lands well
 *     inside a tenth of a cent.
 *
 * Everything above the gate is then smoothed: an octave jump or a note change has to be
 * confirmed by a second frame before the reading follows it, which is what stops the needle
 * flicking on a pluck transient or on the metronome clicking into the same microphone.
 */

/** Sample rate the coarse pass runs at; the filter chain keeps aliasing out of it. */
const TARGET_DECIMATED_RATE = 6000;
/** ~170 ms of audio at 48 kHz — five periods of the lowest note the tuner claims to read. */
const ANALYSER_FFT = 8192;
/** Corner of the anti-alias pair. Well below the decimated Nyquist, above every fundamental. */
const LOWPASS_HZ = 2000;
/**
 * Rumble and DC, without touching the notes. It has to sit below the lowest string the tuner
 * claims to read — a corner up at rumble height takes most of a 5-string bass low B with it,
 * which is exactly the note that needs the level it has.
 */
const HIGHPASS_HZ = 22;

/**
 * Level gate, with hysteresis.
 *
 * A plucked string decays for many seconds, and it is measured here through a 2 kHz lowpass with
 * automatic gain switched off — so what the detector sees is a small fraction of what the room
 * hears. A single threshold set where a note is worth *acquiring* therefore drops the note a
 * second or so in, while it is still ringing loudly. Catching a new note is a deliberately
 * higher bar than staying with one already being followed.
 */
const ACQUIRE_RMS = 0.002;
const SUSTAIN_RMS = 0.0005;

/**
 * How periodic the window has to be. Same reasoning: a decaying string's correlation peak sags
 * as the window fills with tail and room, so it is followed further down than it is picked up.
 * Noise stays rejected at either threshold — its NSDF has no peak worth the name.
 */
const ACQUIRE_CLARITY = 0.86;
const SUSTAIN_CLARITY = 0.7;

/** McLeod's threshold: accept the first key maximum within this much of the tallest one. */
const NSDF_K = 0.9;

const MIN_FREQUENCY = 27;
const MAX_FREQUENCY = 1400;

/** A step larger than this is a new note rather than the same one wobbling. */
const JUMP_CENTS = 60;
/** …and it has to be there twice running before the readout follows it. */
const JUMP_CONFIRM_FRAMES = 2;
/** Smoothing on a held note. Low enough to settle, high enough to follow a tuning peg. */
const EMA_ALPHA = 0.25;
/** Detection cadence. Faster than this buys nothing: the analysis window is 170 ms wide. */
const FRAME_INTERVAL_MS = 40;
/**
 * How long the last reading stays on the gauge once the note has gone. Long enough to read the
 * needle after the string has died away, short enough that it is never mistaken for a live one.
 */
const SILENCE_TIMEOUT_MS = 2500;

export interface TunerReading {
  /** Smoothed fundamental, in Hz. */
  frequency: number;
  /** NSDF peak height, 0…1 — how convincingly periodic the window was. */
  clarity: number;
  /** Window level, for the input meter. */
  level: number;
}

export interface TunerCallbacks {
  /** A reading, or null once the input has gone quiet. */
  onReading: (reading: TunerReading | null) => void;
  onError?: (error: unknown) => void;
}

export type TunerStartResult = 'started' | 'unsupported' | 'denied';

const getAudioContextCtor = (): typeof AudioContext | null => {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext || null;
};

/**
 * NSDF over `samples`, for every lag below `maxLag`.
 *
 *   nsdf(τ) = 2·Σ x[i]·x[i+τ] / Σ (x[i]² + x[i+τ]²)
 *
 * The denominator is what separates this from autocorrelation: it removes the taper that
 * makes a plain correlation fall away with lag, so a peak at the true period is not
 * outranked by an earlier one belonging to a harmonic.
 */
function computeNsdf(samples: Float32Array, maxLag: number, out: Float32Array): void {
  const length = samples.length;
  for (let lag = 0; lag < maxLag; lag += 1) {
    let correlation = 0;
    let energy = 0;
    const limit = length - lag;
    for (let i = 0; i < limit; i += 1) {
      const a = samples[i];
      const b = samples[i + lag];
      correlation += a * b;
      energy += a * a + b * b;
    }
    out[lag] = energy > 0 ? (2 * correlation) / energy : 0;
  }
}

/**
 * The highest point of each positive lobe of the NSDF. The fundamental's lobe is not
 * necessarily the tallest — that is exactly the octave error — but it is the first one
 * that comes close to the tallest, which is what the caller goes on to pick.
 */
function keyMaxima(nsdf: Float32Array, maxLag: number): number[] {
  const maxima: number[] = [];
  let index = 0;

  // The lobe around lag 0 is the signal correlating with itself; it says nothing about pitch.
  while (index < maxLag - 1 && nsdf[index] > 0) index += 1;
  while (index < maxLag - 1 && nsdf[index] <= 0) index += 1;

  let peak = -1;
  while (index < maxLag - 1) {
    if (nsdf[index] > 0) {
      if (peak === -1 || nsdf[index] > nsdf[peak]) peak = index;
    } else if (peak !== -1) {
      maxima.push(peak);
      peak = -1;
    }
    index += 1;
  }
  if (peak !== -1) maxima.push(peak);
  return maxima;
}

/** Vertex of the parabola through a sample and its neighbours — sub-sample lag precision. */
function interpolatePeak(values: ArrayLike<number>, index: number): { lag: number; value: number } {
  if (index <= 0 || index >= values.length - 1) {
    return { lag: index, value: values[index] };
  }
  const previous = values[index - 1];
  const current = values[index];
  const next = values[index + 1];
  const curvature = previous - 2 * current + next;
  if (curvature === 0) {
    return { lag: index, value: current };
  }
  const shift = (0.5 * (previous - next)) / curvature;
  return { lag: index + shift, value: current - 0.25 * (previous - next) * shift };
}

/**
 * Re-measures one already-identified period at the full sample rate.
 *
 * Only a few lags either side of the coarse estimate are tried, and only over as much of the
 * window as the period needs, so the precision costs a fraction of what a full-rate sweep would.
 */
function refineLag(
  samples: Float32Array,
  coarseLag: number,
  span: number
): { lag: number; value: number } | null {
  const highest = Math.floor(samples.length / 2);
  const from = Math.max(2, Math.floor(coarseLag - span) - 1);
  const to = Math.min(highest - 1, Math.ceil(coarseLag + span) + 1);
  if (to <= from) return null;

  // Four periods is plenty to fix a period we have already found, and bounds the cost.
  const window = Math.min(samples.length, Math.max(64, Math.round(coarseLag * 4)));
  const scores = new Float32Array(to - from + 1);

  for (let lag = from; lag <= to; lag += 1) {
    let correlation = 0;
    let energy = 0;
    const limit = Math.min(window, samples.length - lag);
    for (let i = 0; i < limit; i += 1) {
      const a = samples[i];
      const b = samples[i + lag];
      correlation += a * b;
      energy += a * a + b * b;
    }
    scores[lag - from] = energy > 0 ? (2 * correlation) / energy : 0;
  }

  let best = 0;
  for (let i = 1; i < scores.length; i += 1) {
    if (scores[i] > scores[best]) best = i;
  }
  const interpolated = interpolatePeak(scores, best);
  return { lag: from + interpolated.lag, value: interpolated.value };
}

export class TunerEngine {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private sink: GainNode | null = null;
  private timer: number | null = null;

  private window = new Float32Array(ANALYSER_FFT);
  private decimated = new Float32Array(1);
  private nsdf = new Float32Array(1);
  private decimationFactor = 1;
  private maxLag = 1;

  /** Running estimate the readout follows, and the machinery that keeps it steady. */
  private smoothed: number | null = null;
  private candidate: number | null = null;
  private candidateFrames = 0;
  private lastReadingAt = 0;
  private reportedSilence = true;
  /** Whether a note is currently being followed, which lowers both gates. */
  private holding = false;

  constructor(private readonly callbacks: TunerCallbacks) {}

  isRunning(): boolean {
    return this.timer !== null;
  }

  static isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices?.getUserMedia &&
      getAudioContextCtor() !== null
    );
  }

  /**
   * Opens the microphone and starts reading.
   *
   * Every piece of voice-call DSP is switched off. Noise suppression and auto gain are tuned
   * for speech: they gate a decaying string and pump its level, and a tuner is measuring
   * exactly the part of the signal they are built to reshape.
   */
  async start(): Promise<TunerStartResult> {
    if (this.timer !== null) return 'started';
    const Ctor = getAudioContextCtor();
    if (!Ctor || !navigator.mediaDevices?.getUserMedia) return 'unsupported';

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1
        } as MediaTrackConstraints,
        video: false
      });
    } catch (error) {
      this.callbacks.onError?.(error);
      return 'denied';
    }

    const context = new Ctor();
    await context.resume();

    const source = context.createMediaStreamSource(stream);

    const highpass = context.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = HIGHPASS_HZ;

    // Two poles of lowpass, so what is left above the decimated Nyquist is inaudible to the
    // correlation rather than folding back into the range the tuner reads.
    const lowpassA = context.createBiquadFilter();
    lowpassA.type = 'lowpass';
    lowpassA.frequency.value = LOWPASS_HZ;
    const lowpassB = context.createBiquadFilter();
    lowpassB.type = 'lowpass';
    lowpassB.frequency.value = LOWPASS_HZ;

    const analyser = context.createAnalyser();
    analyser.fftSize = ANALYSER_FFT;
    analyser.smoothingTimeConstant = 0;

    // A silent sink keeps the chain pulled by the destination without putting the microphone
    // back into the room — which, with echo cancellation off, is a feedback loop.
    const sink = context.createGain();
    sink.gain.value = 0;

    source.connect(highpass);
    highpass.connect(lowpassA);
    lowpassA.connect(lowpassB);
    lowpassB.connect(analyser);
    analyser.connect(sink);
    sink.connect(context.destination);

    this.decimationFactor = Math.max(1, Math.floor(context.sampleRate / TARGET_DECIMATED_RATE));
    const decimatedLength = Math.floor(ANALYSER_FFT / this.decimationFactor);
    const decimatedRate = context.sampleRate / this.decimationFactor;
    this.decimated = new Float32Array(decimatedLength);
    this.maxLag = Math.min(Math.floor(decimatedLength / 2), Math.ceil(decimatedRate / MIN_FREQUENCY));
    this.nsdf = new Float32Array(this.maxLag);

    this.context = context;
    this.stream = stream;
    this.analyser = analyser;
    this.sink = sink;
    this.reset();

    this.timer = window.setInterval(() => this.tick(), FRAME_INTERVAL_MS);
    return 'started';
  }

  /** Releases the microphone. The browser's recording indicator going out is the point. */
  stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.analyser = null;
    this.sink = null;
    void this.context?.close();
    this.context = null;
    this.reset();
    this.callbacks.onReading(null);
  }

  dispose(): void {
    this.stop();
  }

  private reset(): void {
    this.smoothed = null;
    this.candidate = null;
    this.candidateFrames = 0;
    this.lastReadingAt = 0;
    this.reportedSilence = true;
    this.holding = false;
  }

  private tick(): void {
    const analyser = this.analyser;
    if (!analyser || !this.context) return;

    analyser.getFloatTimeDomainData(this.window);

    let sumSquares = 0;
    for (let i = 0; i < this.window.length; i += 1) {
      sumSquares += this.window[i] * this.window[i];
    }
    const level = Math.sqrt(sumSquares / this.window.length);

    const gate = this.holding ? SUSTAIN_RMS : ACQUIRE_RMS;
    const frequency = level >= gate ? this.detect() : null;
    const now = performance.now();

    if (frequency === null) {
      // A pluck has gaps in it; a short one is not a reason to blank the readout.
      if (!this.reportedSilence && now - this.lastReadingAt > SILENCE_TIMEOUT_MS) {
        this.reportedSilence = true;
        this.holding = false;
        this.smoothed = null;
        this.candidate = null;
        this.candidateFrames = 0;
        this.callbacks.onReading(null);
      }
      return;
    }

    this.lastReadingAt = now;
    this.reportedSilence = false;
    this.holding = true;
    this.callbacks.onReading({ frequency: frequency.value, clarity: frequency.clarity, level });
  }

  /** One frame of MPM, followed by the smoothing that turns estimates into a readout. */
  private detect(): { value: number; clarity: number } | null {
    const context = this.context;
    if (!context) return null;

    const factor = this.decimationFactor;
    for (let i = 0; i < this.decimated.length; i += 1) {
      this.decimated[i] = this.window[i * factor];
    }

    computeNsdf(this.decimated, this.maxLag, this.nsdf);
    const maxima = keyMaxima(this.nsdf, this.maxLag);
    if (maxima.length === 0) return null;

    let tallest = 0;
    for (const index of maxima) {
      if (this.nsdf[index] > tallest) tallest = this.nsdf[index];
    }
    const minClarity = this.holding ? SUSTAIN_CLARITY : ACQUIRE_CLARITY;
    if (tallest < minClarity) return null;

    // The *first* lobe within reach of the tallest, not the tallest itself: a string whose
    // second harmonic dominates still peaks at the fundamental's period, just a little lower.
    const threshold = NSDF_K * tallest;
    const chosen = maxima.find((index) => this.nsdf[index] >= threshold);
    if (chosen === undefined) return null;

    const coarse = interpolatePeak(this.nsdf, chosen);
    if (coarse.lag <= 0) return null;

    const fine = refineLag(this.window, coarse.lag * factor, factor);
    const lag = fine && fine.value >= minClarity ? fine.lag : coarse.lag * factor;
    const clarity = fine ? Math.max(coarse.value, fine.value) : coarse.value;

    const frequency = context.sampleRate / lag;
    if (!Number.isFinite(frequency) || frequency < MIN_FREQUENCY || frequency > MAX_FREQUENCY) {
      return null;
    }

    return { value: this.smooth(frequency), clarity };
  }

  /**
   * Keeps the needle still.
   *
   * Small movements are averaged, because a hand on a peg is a slow thing and the eye reads a
   * settled needle far better than a live one. A large step — a different string, or a frame
   * that landed an octave out — is held back until a second frame agrees with it.
   */
  private smooth(frequency: number): number {
    if (this.smoothed === null) {
      this.smoothed = frequency;
      this.candidate = null;
      this.candidateFrames = 0;
      return frequency;
    }

    const distance = Math.abs(1200 * Math.log2(frequency / this.smoothed));
    if (distance <= JUMP_CENTS) {
      this.smoothed += (frequency - this.smoothed) * EMA_ALPHA;
      this.candidate = null;
      this.candidateFrames = 0;
      return this.smoothed;
    }

    const agrees =
      this.candidate !== null && Math.abs(1200 * Math.log2(frequency / this.candidate)) <= JUMP_CENTS;
    this.candidateFrames = agrees ? this.candidateFrames + 1 : 1;
    this.candidate = frequency;

    if (this.candidateFrames >= JUMP_CONFIRM_FRAMES) {
      this.smoothed = frequency;
      this.candidate = null;
      this.candidateFrames = 0;
    }
    return this.smoothed;
  }
}

/**
 * The pitch pipe: sounds a target note so a string can be matched by ear.
 *
 * Its own context, because it has to work whether or not the microphone is open, and a
 * triangle wave because a sine gives the ear almost nothing to match a plucked string against.
 */
export class ReferenceTone {
  private context: AudioContext | null = null;
  private oscillator: OscillatorNode | null = null;
  private gain: GainNode | null = null;
  private stopTimer: number | null = null;

  /** Sounds `frequency` for `durationMs`, replacing whatever was playing. */
  play(frequency: number, durationMs = 2600): void {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return;

    this.stop();
    if (!this.context) this.context = new Ctor();
    const context = this.context;
    void context.resume();

    const oscillator = context.createOscillator();
    oscillator.type = 'triangle';
    oscillator.frequency.value = frequency;

    const gain = context.createGain();
    const now = context.currentTime;
    const end = now + durationMs / 1000;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.03);
    gain.gain.setValueAtTime(0.22, end - 0.25);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(now);
    oscillator.stop(end + 0.02);

    this.oscillator = oscillator;
    this.gain = gain;
    this.stopTimer = window.setTimeout(() => this.stop(), durationMs + 60);
  }

  stop(): void {
    if (this.stopTimer !== null) {
      window.clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    try {
      this.oscillator?.stop();
    } catch {
      // Already stopped by its own schedule.
    }
    this.oscillator?.disconnect();
    this.gain?.disconnect();
    this.oscillator = null;
    this.gain = null;
  }

  dispose(): void {
    this.stop();
    void this.context?.close();
    this.context = null;
  }
}
