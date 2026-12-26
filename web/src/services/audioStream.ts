/**
 * Room audio: one participant streams a live input to everyone else.
 *
 * The intended source is a desk feed — a mixer plugged into a PC — so every constraint here is
 * chosen for a music signal on the shortest possible path, not for a voice call:
 *
 *  - The media is peer-to-peer. The hub only relays SDP and ICE, so audio never makes a server
 *    hop; on a rehearsal LAN it is one direct link between two machines.
 *  - Every piece of voice-call DSP is switched off. Echo cancellation, noise suppression and
 *    auto gain each add processing delay and wreck a music signal — gating cymbals, pumping
 *    guitars, and cancelling whatever it decides is an echo.
 *  - Opus is pushed to short packets (ptime 10ms rather than the default 20) and told not to
 *    use DTX, so silence between phrases does not stall the stream.
 *  - The receiver's jitter buffer is asked for the smallest target it will accept. This is the
 *    single biggest lever on the listening end, and the one most likely to be ignored.
 *
 * The topology is a mesh from one sender: the broadcaster holds a peer connection per listener.
 * For a band-sized room that is a few hundred kbps upstream and no media server to run.
 *
 * Listeners on iOS additionally hold a muted microphone and send silence back down the same
 * connection. That sounds perverse, and it is: iOS only grants WebRTC its low-latency audio
 * path while the Voice-Processing I/O unit is running, and only capture starts that unit. A
 * receive-only iPhone gets the ordinary playback path instead, roughly a quarter of a second
 * of it — which is inaudible in a call and ruinous next to a PA playing the same music.
 */

/** Sends one opaque signalling payload to a peer, via the hub. */
export type SignalSender = (targetConnectionId: string, payload: string) => Promise<void>;

/**
 * How the media is actually travelling.
 *
 * `host` is a direct hop on the local network — the two machines are talking over the switch or
 * access point and nothing leaves the building. `srflx` means ICE settled on the public
 * addresses instead, so packets go out to the router and hairpin back; on a LAN that costs
 * milliseconds, but it is worth seeing. `relay` would mean a TURN server is carrying the audio,
 * which is the only arrangement that genuinely routes it through the internet.
 */
export type MediaPath = 'host' | 'srflx' | 'prflx' | 'relay';

export interface StreamHealth {
  /** Wire time plus what the jitter buffer is holding, in ms — the figure a listener feels. */
  latencyMs: number | null;
  /** Half the round trip measured on the selected pair. */
  networkMs: number | null;
  /** What the receiver's jitter buffer is holding back *now*, not averaged over the session. */
  bufferMs: number | null;
  /** What NetEq is currently aiming for. Well above `bufferMs` means it is still growing. */
  targetMs: number | null;
  path: MediaPath | null;
  /**
   * The local end of the pair ICE actually chose, and what kind of adapter it is.
   *
   * A machine with Wi-Fi, Docker or WSL alongside its ethernet port offers a host candidate on
   * every one of them, and ICE picks by connectivity, not by which cable you plugged in. This is
   * how you find out that the wired PC is streaming over its wireless adapter.
   */
  localAddress: string | null;
  networkType: string | null;
  /**
   * RFC 3550 interarrival jitter. This is the one that convicts the sender: steady packets with
   * a large buffer means NetEq over-reacted and is sitting on delay it no longer needs, while
   * high jitter means the sender really is delivering audio in clumps.
   */
  jitterMs: number | null;
  /** Nothing arriving to decode means the trouble is upstream of the network entirely. */
  packetsLost: number | null;
}

export interface AudioStreamCallbacks {
  /** A stream arrived from the broadcaster and is ready to play. */
  onRemoteStream: (stream: MediaStream | null) => void;
  /** Where the delay on the inbound link is coming from, sampled periodically. */
  onHealth?: (health: StreamHealth | null) => void;
  onError?: (error: unknown) => void;
}

type SignalPayload =
  | { kind: 'offer'; sdp: string }
  | { kind: 'answer'; sdp: string }
  | { kind: 'ice'; candidate: RTCIceCandidateInit };

/** Opus at desk quality; well under what a LAN or any broadband uplink cares about. */
const OPUS_BITRATE = 160_000;
/** Packet length in ms. The default of 20 doubles the packetisation delay for no benefit here. */
const OPUS_PTIME = 10;
const STATS_INTERVAL_MS = 2000;

export function iceServers(): RTCIceServer[] {
  const configured = import.meta.env.VITE_ICE_SERVERS;
  if (configured) {
    try {
      return JSON.parse(configured) as RTCIceServer[];
    } catch {
      // Fall through to the default rather than failing to connect at all.
    }
  }
  return [{ urls: 'stun:stun.l.google.com:19302' }];
}

/**
 * Capture constraints for a line input. `latency: 0` asks the platform for its smallest buffer;
 * it is advisory, and browsers are free to ignore it.
 */
export const CAPTURE_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: 2,
    sampleRate: 48_000,
    latency: 0
  } as MediaTrackConstraints,
  video: false
};

/**
 * Rewrites the Opus fmtp line for low latency and stereo. Munging SDP is unlovely, but the
 * parameters that matter here have no API surface on RTCRtpSender.
 */
function tuneOpus(sdp: string): string {
  const payload = sdp.match(/a=rtpmap:(\d+) opus\/48000/i)?.[1];
  if (!payload) {
    return sdp;
  }

  const options = [
    'minptime=10',
    'useinbandfec=1',
    'stereo=1',
    'sprop-stereo=1',
    'usedtx=0',
    `maxaveragebitrate=${OPUS_BITRATE}`,
    'maxplaybackrate=48000'
  ].join(';');

  const fmtp = new RegExp(`a=fmtp:${payload} .*`);
  const tuned = fmtp.test(sdp)
    ? sdp.replace(fmtp, `a=fmtp:${payload} ${options}`)
    : sdp.replace(
        new RegExp(`(a=rtpmap:${payload} opus/48000[^\\r\\n]*)`),
        `$1\r\na=fmtp:${payload} ${options}`
      );

  return tuned.includes('a=ptime:')
    ? tuned.replace(/a=ptime:\d+/, `a=ptime:${OPUS_PTIME}`)
    : tuned.replace(
        new RegExp(`(a=fmtp:${payload} [^\\r\\n]*)`),
        `$1\r\na=ptime:${OPUS_PTIME}`
      );
}

/**
 * Target delay asked of the receiver, in seconds.
 *
 * Deliberately small but not zero. Zero reads as "no preference" on some builds, and a modest
 * explicit figure gives NetEq something to converge back towards rather than nothing at all.
 */
const TARGET_DELAY_S = 0.02;

/** Above this the buffer has grown far past anything the measured jitter justifies. */
const RELATCH_ABOVE_MS = 70;
/** …and only when arrivals are actually this steady, so a real jitter cushion is left alone. */
const RELATCH_JITTER_BELOW_MS = 12;
/** Re-asserting retimes the audio, so it is done sparingly rather than every poll. */
const RELATCH_INTERVAL_MS = 6000;

/**
 * Asks the receiver for the shortest jitter buffer it will give us.
 *
 * `jitterBufferTarget` sets a *minimum*; the maximum is not exposed to script at all, so this
 * cannot stop NetEq expanding. What it can do is give it a floor to come back down to — which
 * matters here because NetEq only shrinks by time-compressing quiet passages, and a continuous
 * music feed with DTX off never offers one. Left alone, one bad second early on sets the delay
 * for the rest of the session.
 */
function minimiseJitterBuffer(receiver: RTCRtpReceiver): void {
  const target = receiver as RTCRtpReceiver & {
    jitterBufferTarget?: number | null;
    playoutDelayHint?: number | null;
  };
  try {
    // The standard knob, and the older Chrome one that preceded it.
    target.jitterBufferTarget = TARGET_DELAY_S;
    target.playoutDelayHint = TARGET_DELAY_S;
  } catch {
    // Neither is essential; the stream just arrives with the browser's default cushion.
  }
}

/**
 * Whether this platform needs a live microphone to play a stream back promptly.
 *
 * iOS hands WebRTC its low-latency audio path only while the Voice-Processing I/O unit is
 * running, and that unit is driven by *capture*. A receive-only connection never touches the
 * microphone, so iOS falls back to the ordinary playback category and its much larger buffer —
 * around a quarter of a second of it. Opening a microphone on the listening device, even one
 * that is never heard, is what moves it onto the fast path.
 *
 * iPadOS reports itself as a Mac, so touch points are what separate it from a desktop Safari
 * that has no such problem.
 */
function needsMicForLowLatencyPlayout(): boolean {
  if (typeof navigator === 'undefined') return false;
  const agent = navigator.userAgent;
  return (
    /iP(hone|ad|od)/.test(agent) ||
    (agent.includes('Macintosh') && navigator.maxTouchPoints > 1)
  );
}

/** How long to wait on the permission prompt before listening without the fast path. */
const KEEPALIVE_MIC_TIMEOUT_MS = 6000;
/** Ceiling for the silent return direction. Enough to keep a stream alive, no more. */
const KEEPALIVE_BITRATE = 8_000;

export class AudioStreamSession {
  private readonly signal: SignalSender;
  private readonly callbacks: AudioStreamCallbacks;

  /** Broadcaster: the captured desk feed, and one connection per listener. */
  private capture: MediaStream | null = null;
  private outbound = new Map<string, RTCPeerConnection>();

  /** Listener: the single connection back to whoever is broadcasting. */
  private inbound: RTCPeerConnection | null = null;
  private inboundPeer: string | null = null;
  /** Silent capture held only to keep iOS on its low-latency audio path while listening. */
  private keepAlive: MediaStream | null = null;
  /** Kept so the jitter-buffer target can be re-asserted after NetEq has grown it. */
  private inboundReceiver: RTCRtpReceiver | null = null;
  private lastRelatchAt = 0;
  /** Previous cumulative jitter-buffer totals, so the next sample can be differenced. */
  private lastJitter: { delay: number; target: number | null; emitted: number } | null = null;
  private statsTimer: number | null = null;

  constructor(signal: SignalSender, callbacks: AudioStreamCallbacks) {
    this.signal = signal;
    this.callbacks = callbacks;
  }

  isBroadcasting(): boolean {
    return this.capture !== null;
  }

  /**
   * Every audio input the platform exposes — a built-in mic, a USB interface, a desk plugged in
   * over USB, a line input on the onboard codec, a loopback device. They are all `audioinput`;
   * only the label distinguishes them.
   *
   * Labels are blank until the page has been granted capture access at least once, so this
   * opens and immediately drops a default stream first when it has to.
   */
  static async listInputs(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return [];
    }

    let devices = await navigator.mediaDevices.enumerateDevices();
    const needsLabels = devices.some((device) => device.kind === 'audioinput' && !device.label);

    if (needsLabels) {
      const primer = await navigator.mediaDevices.getUserMedia({ audio: true });
      primer.getTracks().forEach((track) => track.stop());
      devices = await navigator.mediaDevices.enumerateDevices();
    }

    return devices.filter((device) => device.kind === 'audioinput');
  }

  static isSupported(): boolean {
    return (
      typeof RTCPeerConnection !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices?.getUserMedia
    );
  }

  /* --- Broadcasting -------------------------------------------------------- */

  async startCapture(deviceId?: string): Promise<MediaStream> {
    if (this.capture) {
      return this.capture;
    }
    const audio = { ...(CAPTURE_CONSTRAINTS.audio as MediaTrackConstraints) };
    if (deviceId) {
      audio.deviceId = { exact: deviceId };
    }
    this.capture = await navigator.mediaDevices.getUserMedia({ audio, video: false });
    return this.capture;
  }

  stopCapture(): void {
    for (const [, connection] of this.outbound) {
      connection.close();
    }
    this.outbound.clear();
    this.capture?.getTracks().forEach((track) => track.stop());
    this.capture = null;
  }

  /** Opens a connection to a listener that has asked for the stream. */
  async offerTo(listenerConnectionId: string): Promise<void> {
    if (!this.capture) {
      return;
    }
    // A listener that reconnects replaces its old connection rather than stacking one.
    this.outbound.get(listenerConnectionId)?.close();

    const connection = this.createConnection(listenerConnectionId);
    this.outbound.set(listenerConnectionId, connection);

    for (const track of this.capture.getAudioTracks()) {
      const sender = connection.addTrack(track, this.capture);
      await this.tuneSender(sender);
    }

    const offer = await connection.createOffer();
    offer.sdp = offer.sdp ? tuneOpus(offer.sdp) : offer.sdp;
    await connection.setLocalDescription(offer);
    await this.send(listenerConnectionId, { kind: 'offer', sdp: offer.sdp! });
  }

  private async tuneSender(sender: RTCRtpSender): Promise<void> {
    try {
      const parameters = sender.getParameters();
      parameters.encodings = parameters.encodings?.length ? parameters.encodings : [{}];
      parameters.encodings[0].maxBitrate = OPUS_BITRATE;
      parameters.encodings[0].networkPriority = 'high';
      parameters.encodings[0].priority = 'high';
      await sender.setParameters(parameters);
    } catch {
      // Bitrate hints are advisory; the stream works without them.
    }
  }

  /* --- Listening ----------------------------------------------------------- */

  stopListening(): void {
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this.inbound?.close();
    this.releaseKeepAlive();
    this.inbound = null;
    this.inboundPeer = null;
    this.inboundReceiver = null;
    this.lastRelatchAt = 0;
    this.callbacks.onRemoteStream(null);
    this.lastJitter = null;
    this.callbacks.onHealth?.(null);
  }

  /* --- Signalling ---------------------------------------------------------- */

  async handleSignal(fromConnectionId: string, raw: string): Promise<void> {
    let payload: SignalPayload;
    try {
      payload = JSON.parse(raw) as SignalPayload;
    } catch {
      return;
    }

    try {
      if (payload.kind === 'offer') {
        await this.acceptOffer(fromConnectionId, payload.sdp);
        return;
      }

      const connection =
        this.outbound.get(fromConnectionId) ??
        (this.inboundPeer === fromConnectionId ? this.inbound : null);
      if (!connection) {
        return;
      }

      if (payload.kind === 'answer') {
        await connection.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
      } else {
        await connection.addIceCandidate(payload.candidate);
      }
    } catch (error) {
      this.callbacks.onError?.(error);
    }
  }

  /** Listener side: the broadcaster has offered us the feed. */
  private async acceptOffer(fromConnectionId: string, sdp: string): Promise<void> {
    this.inbound?.close();
    const connection = this.createConnection(fromConnectionId);
    this.inbound = connection;
    this.inboundPeer = fromConnectionId;

    connection.ontrack = (event) => {
      this.inboundReceiver = event.receiver;
      minimiseJitterBuffer(event.receiver);
      this.callbacks.onRemoteStream(event.streams[0] ?? new MediaStream([event.track]));
    };

    await connection.setRemoteDescription({ type: 'offer', sdp });
    // Before answering, so the direction we settle on is the one the answer advertises.
    await this.engageLowLatencyPlayout(connection);
    const answer = await connection.createAnswer();
    answer.sdp = answer.sdp ? tuneOpus(answer.sdp) : answer.sdp;
    await connection.setLocalDescription(answer);
    await this.send(fromConnectionId, { kind: 'answer', sdp: answer.sdp! });

    this.startStatsPolling();
  }

  private createConnection(peerConnectionId: string): RTCPeerConnection {
    const connection = new RTCPeerConnection({
      iceServers: iceServers(),
      // Every packet is audio and there is only ever one track, so bundling buys nothing
      // and a single transport keeps setup short.
      bundlePolicy: 'max-bundle'
    });

    connection.onicecandidate = (event) => {
      if (event.candidate) {
        void this.send(peerConnectionId, { kind: 'ice', candidate: event.candidate.toJSON() });
      }
    };

    connection.onconnectionstatechange = () => {
      if (connection.connectionState === 'failed' || connection.connectionState === 'closed') {
        if (this.outbound.get(peerConnectionId) === connection) {
          connection.close();
          this.outbound.delete(peerConnectionId);
        } else if (this.inbound === connection) {
          this.stopListening();
        }
      }
    };

    return connection;
  }

  private send(target: string, payload: SignalPayload): Promise<void> {
    return this.signal(target, JSON.stringify(payload)).catch((error) => {
      this.callbacks.onError?.(error);
    });
  }

  /* --- Measured latency ----------------------------------------------------- */

  private startStatsPolling(): void {
    if (!this.callbacks.onHealth || this.statsTimer !== null) {
      return;
    }
    this.statsTimer = window.setInterval(() => void this.reportLatency(), STATS_INTERVAL_MS);
  }

  /**
   * How far behind the desk a listener is, and where that delay is being spent.
   *
   * `jitterBufferDelay` and `jitterBufferEmittedCount` are both totals accumulated since the
   * connection opened, so dividing one by the other gives the average over the whole session
   * rather than the state now — and a rough first few seconds, which is exactly when NetEq is
   * still ramping and Wi-Fi is still settling, then holds that average up for as long as the
   * stream lasts. Differencing consecutive samples is what makes the number follow reality.
   *
   * It still excludes capture and playout buffering on either machine, which no browser
   * reports, so treat it as a floor rather than the whole story.
   */
  private async reportLatency(): Promise<void> {
    const connection = this.inbound;
    if (!connection || !this.callbacks.onHealth) {
      return;
    }

    try {
      const report = await connection.getStats();

      let pair: RTCIceCandidatePairStats | null = null;
      let delayTotal: number | null = null;
      let targetTotal: number | null = null;
      let emittedTotal: number | null = null;
      let packetsLost: number | null = null;
      let jitterMs: number | null = null;

      report.forEach((entry) => {
        if (entry.type === 'candidate-pair' && entry.state === 'succeeded' && entry.nominated) {
          pair = entry as RTCIceCandidatePairStats;
        }
        if (entry.type === 'inbound-rtp' && entry.kind === 'audio') {
          delayTotal = entry.jitterBufferDelay ?? null;
          // Also a running total, so it needs the same treatment as the delay.
          targetTotal = entry.jitterBufferTargetDelay ?? null;
          emittedTotal = entry.jitterBufferEmittedCount ?? null;
          packetsLost = entry.packetsLost ?? null;
          jitterMs = entry.jitter != null ? entry.jitter * 1000 : null;
        }
      });

      const selected = pair as RTCIceCandidatePairStats | null;
      const networkMs =
        selected?.currentRoundTripTime != null ? (selected.currentRoundTripTime * 1000) / 2 : null;

      // What the media is doing right now, from the local end of the pair ICE settled on.
      let path: MediaPath | null = null;
      let localAddress: string | null = null;
      let networkType: string | null = null;
      if (selected?.localCandidateId) {
        const local = report.get(selected.localCandidateId) as
          | { candidateType?: MediaPath; address?: string; ip?: string; port?: number; protocol?: string; networkType?: string }
          | undefined;
        path = local?.candidateType ?? null;
        const host = local?.address ?? local?.ip ?? null;
        localAddress = host ? `${host}:${local?.port ?? '?'}/${local?.protocol ?? '?'}` : null;
        networkType = local?.networkType ?? null;
      }

      let bufferMs: number | null = null;
      let targetMs: number | null = null;
      if (delayTotal !== null && emittedTotal !== null) {
        const previous = this.lastJitter;
        if (previous && emittedTotal > previous.emitted) {
          const emitted = emittedTotal - previous.emitted;
          bufferMs = ((delayTotal - previous.delay) / emitted) * 1000;
          if (targetTotal !== null && previous.target !== null) {
            targetMs = ((targetTotal - previous.target) / emitted) * 1000;
          }
        }
        this.lastJitter = { delay: delayTotal, target: targetTotal, emitted: emittedTotal };
      }

      const latencyMs =
        networkMs === null && bufferMs === null ? null : Math.round((networkMs ?? 0) + (bufferMs ?? 0));

      this.relatchIfOvergrown(bufferMs, jitterMs);

      this.callbacks.onHealth({
        latencyMs,
        networkMs: networkMs === null ? null : Math.round(networkMs),
        bufferMs: bufferMs === null ? null : Math.round(bufferMs),
        targetMs: targetMs === null ? null : Math.round(targetMs),
        jitterMs: jitterMs === null ? null : Math.round(jitterMs * 10) / 10,
        path,
        localAddress,
        networkType,
        packetsLost
      });
    } catch {
      this.callbacks.onHealth(null);
    }
  }

  /**
   * Turns a listener into a nominal sender so iOS will play the stream back without a quarter
   * of a second of padding.
   *
   * The track is muted the instant it is captured, and a muted track transmits silence by
   * definition — the microphone's actual audio never reaches the encoder, let alone the room.
   * The broadcaster ignores whatever comes back anyway; it sets no `ontrack` on its outbound
   * connections. So this costs one silent stream per listener and buys the fast audio path.
   *
   * Only on the platform that needs it. Everywhere else a receive-only connection is already
   * prompt, and asking for a microphone to fix nothing would be indefensible.
   */
  private async engageLowLatencyPlayout(connection: RTCPeerConnection): Promise<void> {
    if (!needsMicForLowLatencyPlayout() || !navigator.mediaDevices?.getUserMedia) {
      return;
    }

    const transceiver =
      connection.getTransceivers().find((entry) => entry.receiver?.track?.kind === 'audio') ??
      connection.getTransceivers()[0];
    if (!transceiver) return;

    try {
      /* Default constraints deliberately, not the music-tuned ones used for broadcasting: it is
         the *processed* capture path that engages the voice unit, and switching that processing
         off is what would put us back on the slow path. Nothing is listening to this audio, so
         none of the reasons to avoid the processing apply here.

         Raced against a timeout so an unanswered permission prompt delays the answer briefly
         rather than indefinitely — without the fast path the stream still plays, just late. */
      const stream = await Promise.race([
        navigator.mediaDevices.getUserMedia({ audio: true, video: false }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), KEEPALIVE_MIC_TIMEOUT_MS))
      ]);
      if (!stream) return;

      const track = stream.getAudioTracks()[0];
      if (!track) {
        stream.getTracks().forEach((entry) => entry.stop());
        return;
      }

      track.enabled = false;
      this.keepAlive = stream;

      transceiver.direction = 'sendrecv';
      await transceiver.sender.replaceTrack(track);

      /* DTX is switched off for the room feed, so silence still gets encoded and sent rather
         than suppressed. That is right for the desk feed and pointless here — this direction
         carries nothing anyone will hear, so it is capped at a trickle. */
      try {
        const parameters = transceiver.sender.getParameters();
        parameters.encodings = parameters.encodings?.length ? parameters.encodings : [{}];
        parameters.encodings[0].maxBitrate = KEEPALIVE_BITRATE;
        parameters.encodings[0].networkPriority = 'very-low';
        parameters.encodings[0].priority = 'very-low';
        await transceiver.sender.setParameters(parameters);
      } catch {
        // Advisory; a few kbps of silence upstream is not worth failing the connection over.
      }

      console.info('[clickband] Silent return track attached for low-latency playout');
    } catch (error) {
      // Denied, unavailable, or refused by the transceiver: listen on the slow path instead.
      this.releaseKeepAlive();
      console.warn('[clickband] Could not engage low-latency playout', error);
    }
  }

  private releaseKeepAlive(): void {
    this.keepAlive?.getTracks().forEach((track) => track.stop());
    this.keepAlive = null;
  }

  /**
   * Nudges NetEq back down once it is holding far more delay than the arrivals call for.
   *
   * Only when the packets themselves are steady: if jitter is genuinely high the buffer is
   * earning its keep, and shrinking it would just trade delay for dropouts.
   */
  private relatchIfOvergrown(bufferMs: number | null, jitterMs: number | null): void {
    const receiver = this.inboundReceiver;
    if (!receiver || bufferMs === null) return;
    if (bufferMs <= RELATCH_ABOVE_MS) return;
    if (jitterMs !== null && jitterMs > RELATCH_JITTER_BELOW_MS) return;

    const now = performance.now();
    if (now - this.lastRelatchAt < RELATCH_INTERVAL_MS) return;
    this.lastRelatchAt = now;

    minimiseJitterBuffer(receiver);
    console.info('[clickband] Jitter buffer overgrown, re-asserting target', { bufferMs, jitterMs });
  }

  dispose(): void {
    this.stopCapture();
    this.stopListening();
  }
}
