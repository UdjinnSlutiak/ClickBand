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
 */

/** Sends one opaque signalling payload to a peer, via the hub. */
export type SignalSender = (targetConnectionId: string, payload: string) => Promise<void>;

export interface AudioStreamCallbacks {
  /** A stream arrived from the broadcaster and is ready to play. */
  onRemoteStream: (stream: MediaStream | null) => void;
  /** Round-trip health of the inbound link, in milliseconds. */
  onLatency?: (milliseconds: number | null) => void;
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

function iceServers(): RTCIceServer[] {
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

/** Asks the receiver for the shortest jitter buffer it will give us. */
function minimiseJitterBuffer(receiver: RTCRtpReceiver): void {
  const target = receiver as RTCRtpReceiver & {
    jitterBufferTarget?: number | null;
    playoutDelayHint?: number | null;
  };
  try {
    // The standard knob, and the older Chrome one that preceded it.
    target.jitterBufferTarget = 0;
    target.playoutDelayHint = 0;
  } catch {
    // Neither is essential; the stream just arrives with the browser's default cushion.
  }
}

export class AudioStreamSession {
  private readonly signal: SignalSender;
  private readonly callbacks: AudioStreamCallbacks;

  /** Broadcaster: the captured desk feed, and one connection per listener. */
  private capture: MediaStream | null = null;
  private outbound = new Map<string, RTCPeerConnection>();

  /** Listener: the single connection back to whoever is broadcasting. */
  private inbound: RTCPeerConnection | null = null;
  private inboundPeer: string | null = null;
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
    this.inbound = null;
    this.inboundPeer = null;
    this.callbacks.onRemoteStream(null);
    this.callbacks.onLatency?.(null);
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
      minimiseJitterBuffer(event.receiver);
      this.callbacks.onRemoteStream(event.streams[0] ?? new MediaStream([event.track]));
    };

    await connection.setRemoteDescription({ type: 'offer', sdp });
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
    if (!this.callbacks.onLatency || this.statsTimer !== null) {
      return;
    }
    this.statsTimer = window.setInterval(() => void this.reportLatency(), STATS_INTERVAL_MS);
  }

  /**
   * An estimate of how far behind the desk a listener is: half the round trip on the wire, plus
   * however much audio the jitter buffer is holding back. It excludes capture and playout
   * buffering on either machine, which no browser reports, so treat it as a floor.
   */
  private async reportLatency(): Promise<void> {
    const connection = this.inbound;
    if (!connection || !this.callbacks.onLatency) {
      return;
    }

    try {
      const report = await connection.getStats();
      let oneWayMs: number | null = null;
      let bufferMs = 0;

      report.forEach((entry) => {
        if (entry.type === 'candidate-pair' && entry.state === 'succeeded' && entry.currentRoundTripTime != null) {
          oneWayMs = (entry.currentRoundTripTime * 1000) / 2;
        }
        if (entry.type === 'inbound-rtp' && entry.kind === 'audio' && entry.jitterBufferEmittedCount) {
          bufferMs = (entry.jitterBufferDelay / entry.jitterBufferEmittedCount) * 1000;
        }
      });

      this.callbacks.onLatency(oneWayMs === null ? null : Math.round(oneWayMs + bufferMs));
    } catch {
      this.callbacks.onLatency(null);
    }
  }

  dispose(): void {
    this.stopCapture();
    this.stopListening();
  }
}
