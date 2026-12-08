import type { Signal } from '../../protocol/src/index';
import { RECORDING_CHANNEL } from '../../protocol/src/recording';
export interface PeerStats {
  rttMs?: number;
  jitterMs?: number;
  packetsLost?: number;
  packetsReceived?: number;
  width?: number;
  height?: number;
  fps?: number;
  route?: string;
  availableOutgoingBitrate?: number;
  outgoingBitrate?: number;
  lossFraction?: number;
}
/** One serialized perfect-negotiation state machine per remote participant. */
export class Peer {
  readonly pc: RTCPeerConnection;
  private makingOffer = false;
  private ignoreOffer = false;
  private settingAnswer = false;
  private pending: RTCIceCandidateInit[] = [];
  private chain = Promise.resolve();
  private restartTimer?: ReturnType<typeof setTimeout>;
  private restarts = 0;
  private closed = false;
  private fullVideo?: boolean;
  private previousAudio?: { received: number; lost: number };
  private previousSent?: { bytes: number; at: number };
  private remote?: MediaStream;
  constructor(
    readonly polite: boolean,
    stream: MediaStream,
    config: RTCConfiguration,
    private signal: (signal: Signal) => void,
    onTrack: (stream: MediaStream) => void,
    onState: (state: RTCPeerConnectionState) => void,
    private onError: (error: unknown) => void,
    options: {
      direction?: RTCRtpTransceiverDirection;
      videoBitrate?: number;
      videoScale?: number;
      dataOnly?: boolean;
      onDataChannel?: (channel: RTCDataChannel) => void;
    } = {},
  ) {
    this.pc = new RTCPeerConnection(config);
    this.pc.ondatachannel = ({ channel }) => {
      if (
        !options.onDataChannel ||
        channel.label !== RECORDING_CHANNEL ||
        channel.protocol !== RECORDING_CHANNEL
      )
        channel.close();
      else options.onDataChannel(channel);
    };
    if (options.onDataChannel && !polite) {
      options.onDataChannel(
        this.pc.createDataChannel(RECORDING_CHANNEL, {
          ordered: true,
          protocol: RECORDING_CHANNEL,
        }),
      );
    }
    const remote = new MediaStream();
    this.remote = remote;
    this.pc.ontrack = (e) => {
      if (!remote.getTracks().some((t) => t.id === e.track.id))
        remote.addTrack(e.track);
      onTrack(remote);
    };
    this.pc.onicecandidate = (e) => {
      if (e.candidate)
        signal({
          candidate: {
            ...e.candidate.toJSON(),
            candidate: e.candidate.candidate,
          },
        });
    };
    this.pc.onnegotiationneeded = () =>
      this.enqueue(async () => {
        // Only the lower-id participant originates the first offer. This avoids
        // rolling back an ICE gathering generation during simultaneous joins.
        // Perfect negotiation still resolves subsequent renegotiation collisions.
        if (!this.pc.remoteDescription && this.polite) return;
        if (this.pc.signalingState !== 'stable') return;
        try {
          this.makingOffer = true;
          await this.pc.setLocalDescription();
          const d = this.pc.localDescription;
          if (d && (d.type === 'offer' || d.type === 'answer'))
            signal({ description: { type: d.type, sdp: d.sdp } });
        } finally {
          this.makingOffer = false;
        }
      });
    this.pc.onconnectionstatechange = () => {
      onState(this.pc.connectionState);
      if (this.pc.connectionState === 'connected') {
        this.restarts = 0;
        clearTimeout(this.restartTimer);
        this.restartTimer = undefined;
      }
      if (
        ['failed', 'disconnected'].includes(this.pc.connectionState) &&
        !this.restartTimer &&
        this.restarts < 3
      )
        this.restartTimer = setTimeout(() => {
          this.restartTimer = undefined;
          this.restarts++;
          this.pc.restartIce();
        }, 3000);
    };
    // Receive-only peers still need media sections and an initial offer.
    for (const kind of options.dataOnly || options.direction === 'recvonly'
      ? []
      : (['audio', 'video'] as const)) {
      const track = stream.getTracks().find((t) => t.kind === kind);
      if (track)
        this.pc.addTransceiver(track, {
          direction: options.direction || 'sendrecv',
          streams: [stream],
          sendEncodings: [
            kind === 'video'
              ? {
                  maxBitrate: options.videoBitrate || 750000,
                  maxFramerate: 30,
                  scaleResolutionDownBy: options.videoScale || 2,
                }
              : { maxBitrate: 64000 },
          ],
        });
      else
        this.pc.addTransceiver(kind, {
          direction: options.direction || 'sendrecv',
          sendEncodings: [
            kind === 'video'
              ? {
                  maxBitrate: options.videoBitrate || 750000,
                  maxFramerate: 30,
                  scaleResolutionDownBy: options.videoScale || 2,
                }
              : { maxBitrate: 64000 },
          ],
        });
    }
  }
  private enqueue(action: () => Promise<void>) {
    this.chain = this.chain
      .then(() => {
        if (!this.closed) return action();
      })
      .catch(this.onError);
  }
  receive(s: Signal) {
    this.enqueue(async () => {
      if ('description' in s) {
        const ready =
          !this.makingOffer &&
          (this.pc.signalingState === 'stable' || this.settingAnswer);
        const collision = s.description.type === 'offer' && !ready;
        this.ignoreOffer = !this.polite && collision;
        if (this.ignoreOffer) return;
        this.settingAnswer = s.description.type === 'answer';
        try {
          await this.pc.setRemoteDescription(s.description);
        } finally {
          this.settingAnswer = false;
        }
        for (const c of this.pending) await this.pc.addIceCandidate(c);
        this.pending = [];
        if (s.description.type === 'offer') {
          await this.pc.setLocalDescription();
          const d = this.pc.localDescription;
          if (d?.type === 'answer')
            this.signal({ description: { type: 'answer', sdp: d.sdp } });
        }
      } else {
        if (this.ignoreOffer) return;
        if (!this.pc.remoteDescription) {
          if (this.pending.length >= 128)
            throw new Error('Too many pending ICE candidates');
          this.pending.push(s.candidate);
        } else await this.pc.addIceCandidate(s.candidate);
      }
    });
  }
  async replaceTrack(track: MediaStreamTrack) {
    return this.replaceKind(track.kind, track);
  }
  async replaceKind(kind: string, track: MediaStreamTrack | null) {
    const sender =
      this.pc.getSenders().find((s) => s.track?.kind === kind) ||
      this.pc.getTransceivers().find((t) => t.receiver.track.kind === kind)
        ?.sender;
    if (sender) await sender.replaceTrack(track);
    else if (track) this.pc.addTrack(track);
  }
  async setVideoOutput(full: boolean) {
    if (this.closed || this.fullVideo === full) return;
    const sender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!sender) return;
    const parameters = sender.getParameters();
    if (!parameters.encodings?.length) return;
    parameters.encodings = parameters.encodings.map((encoding) => ({
      ...encoding,
      maxBitrate: full ? 2500000 : 750000,
      maxFramerate: 30,
      scaleResolutionDownBy: full ? 1 : 2,
    }));
    await sender.setParameters(parameters);
    this.fullVideo = full;
  }
  async stats(): Promise<PeerStats> {
    const report = await this.pc.getStats(),
      out: PeerStats = {};
    let sent = 0;
    report.forEach((s) => {
      if (
        s.type === 'outbound-rtp' &&
        !s.isRemote &&
        typeof s.bytesSent === 'number'
      )
        sent += s.bytesSent;
      if (
        s.type === 'candidate-pair' &&
        s.state === 'succeeded' &&
        s.nominated
      ) {
        if (typeof s.currentRoundTripTime === 'number')
          out.rttMs = s.currentRoundTripTime * 1000;
        if (
          typeof s.availableOutgoingBitrate === 'number' &&
          s.availableOutgoingBitrate >= 0
        )
          out.availableOutgoingBitrate = s.availableOutgoingBitrate;
        const local = report.get(s.localCandidateId),
          remote = report.get(s.remoteCandidateId);
        if (local && remote)
          out.route =
            local.candidateType === 'relay' || remote.candidateType === 'relay'
              ? 'relayed'
              : 'direct';
      }
      if (s.type === 'inbound-rtp' && s.kind === 'audio') {
        if (
          typeof s.packetsReceived === 'number' &&
          typeof s.packetsLost === 'number'
        ) {
          const current = { received: s.packetsReceived, lost: s.packetsLost };
          if (this.previousAudio) {
            const received = Math.max(
              0,
              current.received - this.previousAudio.received,
            );
            const lost = Math.max(0, current.lost - this.previousAudio.lost);
            out.lossFraction = lost / Math.max(1, received + lost);
          }
          this.previousAudio = current;
        }
        if (typeof s.packetsReceived === 'number')
          out.packetsReceived = s.packetsReceived;
        if (typeof s.jitter === 'number') out.jitterMs = s.jitter * 1000;
        if (typeof s.packetsLost === 'number') out.packetsLost = s.packetsLost;
      }
      if (s.type === 'inbound-rtp' && s.kind === 'video') {
        out.width = s.frameWidth;
        out.height = s.frameHeight;
        out.fps = s.framesPerSecond;
      }
    });
    const now = performance.now();
    if (this.previousSent && now > this.previousSent.at)
      out.outgoingBitrate =
        (Math.max(0, sent - this.previousSent.bytes) * 8000) /
        (now - this.previousSent.at);
    this.previousSent = { bytes: sent, at: now };
    return out;
  }
  close() {
    this.closed = true;
    clearTimeout(this.restartTimer);
    this.pending = [];
    this.pc.onnegotiationneeded = null;
    this.pc.onicecandidate = null;
    this.pc.ontrack = null;
    this.pc.ondatachannel = null;
    this.remote?.getTracks().forEach((track) => track.stop());
    this.remote = undefined;
    this.pc.onconnectionstatechange = null;
    this.pc.close();
  }
}
