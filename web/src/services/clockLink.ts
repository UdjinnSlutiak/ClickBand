import { iceServers, type SignalSender } from '@/services/audioStream';

/**
 * Clock comparison over the local network.
 *
 * The hub can only place a client's clock to within the asymmetry of its trip across the
 * internet, which is easily several ms and different for everyone. Two devices on the same
 * router can do far better by asking each other, so every client opens a data channel to one
 * member of the room — the clock reference, chosen by the server — and measures against that.
 *
 * Same arrangement as the room audio: the hub relays the handshake and then stays out of it.
 * When no direct path exists the link simply never opens and the hub measurement is used.
 */

type ClockSignal =
  | { kind: 'clock-offer'; sdp: string }
  | { kind: 'clock-answer'; sdp: string }
  | { kind: 'clock-ice'; candidate: RTCIceCandidateInit };

interface Pong {
  id: number;
  /** The reference's local clock when it answered. */
  at: number;
  /** The reference's own server offset, or null while it has none. */
  serverOffsetMs: number | null;
}

export interface PeerClockSample {
  peerConnectionId: string;
  /** Reference local time minus our local time. */
  offsetMs: number;
  rttMs: number;
  peerServerOffsetMs: number | null;
}

/** More than the hub gets: they are nearly free, and Wi-Fi needs a few to find a quiet moment. */
const SAMPLES = 16;
const SAMPLE_SPACING_MS = 40;
const PONG_TIMEOUT_MS = 250;
/** Stop early on a dead link rather than sit through every timeout. */
const MAX_MISSES = 4;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class ClockLink {
  private reference: string | null = null;
  /** Our connection to the reference. */
  private outbound: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  /** When we are the reference: one connection per member measuring against us. */
  private inbound = new Map<string, RTCPeerConnection>();
  private pending = new Map<number, (pong: Pong) => void>();
  private nextId = 0;

  constructor(
    private readonly signal: SignalSender,
    private readonly serverOffset: () => number | null
  ) {}

  setReference(reference: string | null, self: string | null): void {
    const target = reference === self ? null : reference;
    if (target === this.reference) {
      return;
    }
    this.closeOutbound();
    this.reference = target;
    if (target) {
      void this.dial(target);
    }
  }

  /** Returns false when the payload is not ours, so it can go to the audio session instead. */
  handleSignal(from: string, raw: string): boolean {
    let payload: ClockSignal;
    try {
      payload = JSON.parse(raw) as ClockSignal;
    } catch {
      return false;
    }
    if (typeof payload?.kind !== 'string' || !payload.kind.startsWith('clock-')) {
      return false;
    }
    this.process(from, payload).catch((error) =>
      console.warn('[clickband] Clock link signalling failed', error)
    );
    return true;
  }

  /** Lowest-RTT sample of a burst, or null when there is no usable direct link. */
  async measure(): Promise<PeerClockSample | null> {
    const channel = this.channel;
    const peerConnectionId = this.reference;
    if (!channel || !peerConnectionId) {
      return null;
    }

    let best: PeerClockSample | null = null;
    let misses = 0;
    for (let i = 0; i < SAMPLES && misses < MAX_MISSES; i += 1) {
      if (channel.readyState !== 'open') break;
      const sentAt = performance.now();
      const pong = await this.ping(channel);
      const rttMs = performance.now() - sentAt;
      if (!pong) {
        misses += 1;
        continue;
      }
      if (!best || rttMs < best.rttMs) {
        best = {
          peerConnectionId,
          offsetMs: pong.at - (sentAt + rttMs / 2),
          rttMs,
          peerServerOffsetMs: pong.serverOffsetMs
        };
      }
      await pause(SAMPLE_SPACING_MS);
    }
    return best;
  }

  dispose(): void {
    this.closeOutbound();
    this.reference = null;
    this.inbound.forEach((connection) => connection.close());
    this.inbound.clear();
  }

  private ping(channel: RTCDataChannel): Promise<Pong | null> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      const settle = (pong: Pong | null) => {
        window.clearTimeout(timer);
        this.pending.delete(id);
        resolve(pong);
      };
      const timer = window.setTimeout(() => settle(null), PONG_TIMEOUT_MS);
      this.pending.set(id, settle);
      try {
        channel.send(JSON.stringify({ id }));
      } catch {
        settle(null);
      }
    });
  }

  private async dial(target: string): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') {
      return;
    }
    const connection = this.createConnection(target);
    this.outbound = connection;

    // A late ping is worthless, so nothing is ever retransmitted or held back for ordering.
    const channel = connection.createDataChannel('clock', { ordered: false, maxRetransmits: 0 });
    let opened = false;
    channel.onopen = () => {
      opened = true;
      console.info('[clickband] Direct clock link open');
    };
    channel.onmessage = (event) => {
      const pong = JSON.parse(event.data) as Pong;
      this.pending.get(pong.id)?.(pong);
    };
    this.channel = channel;

    connection.onconnectionstatechange = () => {
      if (connection.connectionState !== 'failed' || this.outbound !== connection) return;
      this.closeOutbound();
      // Redial a link that used to work; one that never opened has no direct path to find.
      if (opened) void this.dial(target);
    };

    try {
      const offer = await connection.createOffer();
      await connection.setLocalDescription(offer);
      await this.send(target, { kind: 'clock-offer', sdp: offer.sdp! });
    } catch (error) {
      console.warn('[clickband] Could not open a direct clock link', error);
    }
  }

  private async process(from: string, payload: ClockSignal): Promise<void> {
    if (payload.kind === 'clock-offer') {
      this.inbound.get(from)?.close();
      const connection = this.createConnection(from);
      this.inbound.set(from, connection);
      connection.ondatachannel = ({ channel }) => {
        channel.onmessage = (event) => {
          const at = performance.now();
          const { id } = JSON.parse(event.data) as { id: number };
          const pong: Pong = { id, at, serverOffsetMs: this.serverOffset() };
          if (channel.readyState === 'open') channel.send(JSON.stringify(pong));
        };
      };
      connection.onconnectionstatechange = () => {
        if (connection.connectionState === 'failed' && this.inbound.get(from) === connection) {
          connection.close();
          this.inbound.delete(from);
        }
      };
      await connection.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
      const answer = await connection.createAnswer();
      await connection.setLocalDescription(answer);
      await this.send(from, { kind: 'clock-answer', sdp: answer.sdp! });
      return;
    }

    const connection = from === this.reference ? this.outbound : this.inbound.get(from);
    if (!connection) {
      return;
    }
    if (payload.kind === 'clock-answer') {
      await connection.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
    } else {
      await connection.addIceCandidate(payload.candidate);
    }
  }

  private createConnection(peer: string): RTCPeerConnection {
    const connection = new RTCPeerConnection({ iceServers: iceServers() });
    connection.onicecandidate = (event) => {
      if (event.candidate) {
        this.send(peer, { kind: 'clock-ice', candidate: event.candidate.toJSON() }).catch(
          () => undefined
        );
      }
    };
    return connection;
  }

  private send(target: string, payload: ClockSignal): Promise<void> {
    return this.signal(target, JSON.stringify(payload));
  }

  private closeOutbound(): void {
    this.outbound?.close();
    this.outbound = null;
    this.channel = null;
  }
}
