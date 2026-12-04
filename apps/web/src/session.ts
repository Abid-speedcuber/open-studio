import {
  defaultVideo,
  type VideoQuality,
} from '../../../packages/recording/src/quality';
import { SourceCapture } from '../../../packages/recording/src/source';
import { GuestUpload } from '../../../packages/recording/src/upload';
import {
  parseServer,
  type ClientMessage,
  type Participant,
} from '../../../packages/protocol/src/index';
import { LiveRelay } from '../../../packages/rtc/src/live';
import { Peer, type PeerStats } from '../../../packages/rtc/src/index';
import { rtcConfig, signalingUrl } from './config';
import { listeningContext } from './listening';
export type RoomAccess = {
  id: string;
  token: string;
  role: 'host' | 'guest';
  guestToken?: string;
  endpoint?: string;
  guestUrl?: string;
  expiresAt?: number;
};
export type Remote = {
  participant: Participant;
  stream?: MediaStream;
  state: string;
  stats?: PeerStats;
};
export interface View {
  self: string;
  peers: Remote[];
  status: string;
  locked: boolean;
  error: string;
  recording?: {
    active: boolean;
    takeId: string;
    paused?: boolean;
    elapsedMs?: number;
    revision?: number;
  };
  selfConsent?: boolean;
  recordingUpload?: string;
  autoAdmit?: boolean;
  obsActive?: boolean;
  obsConsent?: boolean;
  consentReminder?: number;
  activity?: string[];
  pendingPackages?: number;
}
export class Session {
  private socket?: WebSocket;
  private mediaToken = '';
  private resumeToken = '';
  private graceTimer?: ReturnType<typeof setTimeout>;
  private activity: string[] = [];
  private wakeLock?: WakeLockSentinel;
  private video: VideoQuality = defaultVideo;
  private source?: SourceCapture;
  private upload?: GuestUpload;
  private sourceTake = '';
  private finishedTakes = new Set<string>();
  private sourceWork: Promise<void> = Promise.resolve();
  private relay?: LiveRelay;
  private peers = new Map<
    string,
    {
      peer: Peer;
      remote: Remote;
      relayed: boolean;
      fallback?: ReturnType<typeof setTimeout>;
    }
  >();
  private roster: Participant[] = [];
  private iceConfig: RTCConfiguration = rtcConfig;
  private self = '';
  private stopped = false;
  private retries = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private statsTimer?: ReturnType<typeof setInterval>;
  private view: View = {
    self: '',
    peers: [],
    status: 'Connecting',
    locked: false,
    error: '',
  };
  constructor(
    readonly access: RoomAccess,
    private stream: MediaStream,
    private name: string,
    private update: (view: View) => void,
    private recordingAudio?: MediaStreamTrack,
  ) {
    this.stream = new MediaStream(stream.getTracks());
    this.connect();
    this.statsTimer = setInterval(() => void this.pollStats(), 2000);
  }
  private emit() {
    this.update({
      ...this.view,
      self: this.self,
      activity: [...this.activity],
      peers: this.roster
        .filter((p) => p.id !== this.self)
        .map(
          (p) =>
            (this.peers.get(p.id)?.remote
              ? {
                  ...this.peers.get(p.id)!.remote,
                  ...(p.connected === false ? { state: 'Reconnecting' } : {}),
                }
              : undefined) || {
              participant: p,
              state:
                p.connected === false
                  ? 'Reconnecting'
                  : p.admitted
                    ? 'Connecting'
                    : 'Awaiting admission',
            },
        ),
    });
  }
  private connect() {
    if (this.stopped) return;
    const endpoint = new URL(
      `/rooms/${this.access.id}/socket`,
      this.access.endpoint || signalingUrl,
    );
    endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(endpoint);
    this.socket = ws;
    ws.onopen = () =>
      this.send({
        v: 1,
        type: 'auth',
        token: this.access.token,
        name: this.name,
        ...(this.resumeToken ? { resume: this.resumeToken } : {}),
      });
    ws.onmessage = (e) => {
      try {
        const m = parseServer(String(e.data));
        if (m.type === 'error') {
          this.view.error = m.message;
          this.emit();
          return;
        }
        if (m.type === 'consent-reminder') {
          this.view.consentReminder = Date.now();
          this.emit();
          return;
        }
        if (m.type === 'signal') {
          this.peers.get(m.from)?.peer.receive(m.signal);
          return;
        }
        if (m.type === 'welcome') {
          clearTimeout(this.graceTimer);
          this.graceTimer = undefined;
          this.resumeToken = m.resumeToken || '';
          this.view.error = '';
          this.self = m.self;
          this.mediaToken = m.mediaToken || '';
          this.retries = 0;
          if (m.iceConfig) this.iceConfig = m.iceConfig;
          if (m.liveRelay && this.mediaToken && !this.relay) {
            this.relay = new LiveRelay(
              this.access.endpoint || signalingUrl,
              this.access.id,
              this.mediaToken,
              this.stream,
              listeningContext,
              (id, stream) => {
                const entry = this.peers.get(id);
                if (!entry) return;
                clearTimeout(entry.fallback);
                entry.relayed = true;
                entry.peer.close();
                entry.remote.stream = stream;
                entry.remote.stats = {
                  route: 'host relay · 320×180 / up to 30 fps',
                };
                this.emit();
              },
              (id, state) => {
                const entry = this.peers.get(id);
                const next =
                  state === 'Connected · host relay' ? 'connected' : state;
                if (entry && entry.remote.state !== next) {
                  entry.remote.state = next;
                  this.emit();
                }
              },
              (error) => this.fail(error),
            );
          }
        }
        const previous = new Map(this.roster.map((peer) => [peer.id, peer]));
        for (const peer of m.peers) {
          const old = previous.get(peer.id);
          if (!old) this.log(`${peer.name} joined`);
          else if (old.connected !== peer.connected)
            this.log(
              `${peer.name} ${peer.connected === false ? 'reconnecting' : 'reconnected'}`,
            );
          else if (old.consent !== peer.consent)
            this.log(
              `${peer.name} ${peer.consent ? 'allowed recording' : 'withdrew consent'}`,
            );
        }
        for (const peer of this.roster)
          if (!m.peers.some((next) => next.id === peer.id))
            this.log(`${peer.name} left`);
        if (this.view.recording?.active !== m.recording?.active)
          this.log(
            m.recording?.active ? 'Recording started' : 'Recording stopped',
          );
        this.roster = m.peers;
        this.view.autoAdmit = m.autoAdmit;
        this.view.obsActive = m.obsActive;
        this.view.obsConsent = m.peers.find(
          (p) => p.id === this.self,
        )?.obsConsent;
        if (
          (m.recording?.revision ?? 0) >= (this.view.recording?.revision ?? 0)
        )
          this.view.recording = m.recording;
        this.view.selfConsent = m.peers.find(
          (p) => p.id === this.self,
        )?.consent;
        this.view.locked = m.locked;
        this.view.status = m.peers.find((p) => p.id === this.self)?.admitted
          ? 'In studio'
          : 'Waiting for host admission';
        this.reconcile();
        this.syncCapture();
        this.emit();
      } catch (error) {
        this.fail(error);
        ws.close(1008, 'Invalid signaling response');
      }
    };
    ws.onerror = () => {
      this.view.error =
        'Signaling unavailable. Check the configured service and network.';
      this.emit();
    };
    ws.onclose = (e) => {
      if (this.stopped) return;
      if ([1008, 4001, 4003, 4004].includes(e.code)) {
        this.disconnect(e.reason || 'Room access denied');
        return;
      }
      // Keep the call, local encoders and media upload alive while signaling recovers.
      this.view.status = 'Reconnecting';
      this.view.error = '';
      this.emit();
      this.graceTimer ??= setTimeout(
        () =>
          this.disconnect(
            'Connection lost for over one minute. Pending packages remain on this device.',
          ),
        60_000,
      );
      this.timer = setTimeout(
        () => this.connect(),
        Math.min(500 * 2 ** this.retries++, 5000),
      );
    };
  }
  private log(message: string) {
    this.activity = [
      ...this.activity,
      new Date().toLocaleTimeString() + ' · ' + message,
    ].slice(-50);
  }
  private disconnect(message: string) {
    clearTimeout(this.timer);
    clearTimeout(this.graceTimer);
    this.graceTimer = undefined;
    for (const entry of this.peers.values()) {
      clearTimeout(entry.fallback);
      entry.peer.close();
    }
    this.relay?.close();
    this.relay = undefined;
    this.peers.clear();
    this.roster = [];
    this.view.recording = { active: false, takeId: '' };
    this.syncCapture();
    this.view.status = 'Disconnected';
    this.view.error = message;
    this.emit();
  }

  private syncCapture() {
    if (this.access.role !== 'guest' || !this.mediaToken) return;
    const recording = this.view.recording;
    const eligible =
      !!recording?.active &&
      this.roster.some((p) => p.id === this.self && p.admitted && p.consent);
    this.sourceWork = this.sourceWork
      .then(async () => {
        if (
          this.source &&
          (!eligible || this.sourceTake !== recording?.takeId)
        ) {
          const source = this.source,
            upload = this.upload!,
            take = this.sourceTake;
          this.source = undefined;
          void this.wakeLock?.release();
          this.wakeLock = undefined;
          this.finishedTakes.add(take);
          this.view.recordingUpload = 'Uploading final packages';
          this.emit();
          try {
            await source.stop();
            await upload.finish(take);
            this.view.recordingUpload = 'Saved on host';
          } finally {
            upload.close();
            this.upload = undefined;
          }
          this.emit();
        }
        if (
          eligible &&
          !this.source &&
          recording &&
          !this.finishedTakes.has(recording.takeId)
        ) {
          this.sourceTake = recording.takeId;
          const upload = new GuestUpload(
            this.access.endpoint || signalingUrl,
            this.access.id,
            this.mediaToken,
            (pending) => {
              this.view.pendingPackages = pending;
              this.emit();
            },
            (recording) => {
              if (
                recording.takeId === this.sourceTake &&
                (recording.revision ?? 0) >=
                  (this.view.recording?.revision ?? 0)
              ) {
                this.view.recording = recording;
                this.syncCapture();
                this.emit();
              }
            },
            (error) => this.source?.abort(error),
          );
          this.upload = upload;
          const source = new SourceCapture(
            recording.takeId,
            this.self,
            new MediaStream([
              ...(this.recordingAudio
                ? [this.recordingAudio]
                : this.stream.getAudioTracks()),
              ...this.stream.getVideoTracks(),
            ]),
            recording.elapsedMs || 0,
            (segment) => upload.write(segment),
            (error) => {
              this.fail(error);
              this.send({ v: 1, type: 'consent', allow: false });
            },
            this.video,
          );
          this.source = source;
          source.start();
          void navigator.wakeLock
            ?.request('screen')
            .then((lock) => {
              if (this.source === source) this.wakeLock = lock;
              else void lock.release();
            })
            .catch(() => {});
          this.view.recordingUpload = 'Recording locally · uploading to host';
          this.emit();
        }
        if (recording?.paused) this.source?.pause();
        else this.source?.resume();
      })
      .catch((error) => {
        this.view.recordingUpload =
          'Upload incomplete · pending packages retained on this device';
        this.fail(error);
      });
  }
  private reconcile() {
    const admitted = this.roster.find((p) => p.id === this.self)?.admitted;
    const desired = new Set(
      this.roster
        .filter((p) => admitted && p.admitted && p.id !== this.self)
        .map((p) => p.id),
    );
    for (const [id, { peer, fallback }] of this.peers)
      if (!desired.has(id)) {
        peer.close();
        clearTimeout(fallback);
        this.relay?.remove(id);
        this.peers.delete(id);
      }
    for (const p of this.roster) {
      const existing = this.peers.get(p.id);
      if (existing) existing.remote.participant = p;
    }
    for (const p of this.roster)
      if (desired.has(p.id) && !this.peers.has(p.id)) {
        const remote: Remote = { participant: p, state: 'Connecting' };
        const peer = new Peer(
          this.self.localeCompare(p.id) > 0,
          this.stream,
          this.iceConfig,
          (s) => this.send({ v: 1, type: 'signal', to: p.id, signal: s }),
          (s) => {
            if (this.peers.get(p.id)?.relayed) return;
            remote.stream = s;
            this.emit();
          },
          (s) => {
            const entry = this.peers.get(p.id);
            if (entry?.relayed) return;
            remote.state = s;
            if (entry && s === 'connected') {
              clearTimeout(entry.fallback);
              entry.fallback = undefined;
            }
            if (
              entry &&
              ['failed', 'disconnected'].includes(s) &&
              !entry.fallback
            )
              entry.fallback = setTimeout(() => this.fallback(p.id), 2000);
            this.emit();
          },
          (e) => this.fail(e),
        );
        this.peers.set(p.id, {
          peer,
          remote,
          relayed: false,
          fallback: setTimeout(() => this.fallback(p.id), 7000),
        });
      }
  }
  private fallback(id: string) {
    const entry = this.peers.get(id);
    if (
      !entry ||
      entry.relayed ||
      entry.peer.pc.connectionState === 'connected'
    )
      return;
    entry.fallback = undefined;
    if (this.relay) this.relay.request(id);
    else {
      entry.remote.state = 'Media blocked';
      this.view.error =
        'The studio is reachable, but live media is blocked. Update the host app for automatic HTTPS relay, or configure TURN in Connection settings.';
      this.emit();
    }
  }
  private fail(e: unknown) {
    this.view.error = e instanceof Error ? e.message : 'Connection error';
    this.emit();
  }
  send(m: ClientMessage) {
    if (m.type === 'rename') this.name = m.name;
    if (m.type === 'consent' && !m.allow) this.source?.setVideoEnabled(false);
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify(m));
    else this.fail(new Error('Signaling disconnected; action was not sent.'));
  }
  setVideoQuality(video: VideoQuality) {
    this.video = video;
  }
  setRecordingVideoEnabled(enabled: boolean) {
    this.source?.setVideoEnabled(enabled);
  }
  setRecordingAudio(track?: MediaStreamTrack) {
    this.recordingAudio = track;
  }
  async replaceTrack(track: MediaStreamTrack) {
    if (this.view.recording?.active)
      throw new Error(
        'Stop recording before changing capture devices or screen sharing',
      );
    await Promise.all(
      [...this.peers.values()]
        .filter((p) => !p.relayed)
        .map((p) => p.peer.replaceTrack(track)),
    );
    this.stream
      .getTracks()
      .filter((t) => t.kind === track.kind)
      .forEach((t) => this.stream.removeTrack(t));
    this.stream.addTrack(track);
    await this.relay?.updateStream(this.stream);
  }
  private async pollStats() {
    for (const { peer, remote, relayed } of this.peers.values())
      try {
        if (relayed) continue;
        await peer.setVideoOutput(
          !!this.view.obsActive &&
            !!this.view.obsConsent &&
            remote.participant.role === 'host',
        );
        remote.stats = await peer.stats();
      } catch {
        /* A closed peer has no stats. */
      }
    this.upload?.setCallPressure(
      Math.max(
        0,
        ...[...this.peers.values()].map(
          ({ remote }) => remote.stats?.rttMs || 0,
        ),
      ),
    );
    if (!this.stopped) this.emit();
  }
  obsStreams(includeUnconsented = false) {
    return this.roster
      .filter((p) => p.admitted && (includeUnconsented || p.obsConsent))
      .map((p) => ({
        id: p.id,
        stream:
          p.id === this.self
            ? this.stream
            : this.peers.get(p.id)?.remote.stream,
      }));
  }
  async finishCaptureChange() {
    this.send({ v: 1, type: 'consent', allow: false });
    const deadline = Date.now() + 10000;
    while (this.view.recording?.active) {
      if (Date.now() > deadline)
        throw new Error(
          'Could not end the take. Reconnect before changing capture.',
        );
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await this.prepareLeave();
  }
  async prepareLeave() {
    await this.sourceWork;
    if (this.source) {
      const source = this.source,
        upload = this.upload!,
        take = this.sourceTake;
      this.source = undefined;
      this.finishedTakes.add(take);
      this.view.recordingUpload = 'Uploading final packages';
      this.emit();
      await source.stop();
      await upload.finish(take);
      upload.close();
      this.upload = undefined;
      this.view.recordingUpload = 'Saved on host';
      this.emit();
    } else if (this.upload) {
      // A prior failed Leave stopped capture but still has an unacknowledged
      // uploader. Retrying Leave must not accidentally bypass that failure.
      await this.upload.finish(this.sourceTake);
      this.upload.close();
      this.upload = undefined;
    } else if (this.view.pendingPackages) {
      throw new Error(
        'Recording packages are still pending on this device. Download a backup before leaving.',
      );
    }
  }
  close() {
    if (this.socket?.readyState === WebSocket.OPEN)
      this.send({ v: 1, type: 'leave' });
    this.stopped = true;
    clearTimeout(this.graceTimer);
    void this.wakeLock?.release();
    void this.source?.stop().catch(() => {});
    this.upload?.close();
    clearTimeout(this.timer);
    clearInterval(this.statsTimer);
    this.socket?.close(1000, 'Left studio');
    for (const entry of this.peers.values()) {
      clearTimeout(entry.fallback);
      entry.peer.close();
    }
    this.relay?.close();
    this.relay = undefined;
    this.peers.clear();
  }
}
export function readInvitation(): RoomAccess | undefined {
  const p = new URLSearchParams(location.hash.slice(1)),
    id = p.get('room'),
    token = p.get('invite');
  if (!id || !token) return;
  if (!/^[a-f0-9-]{36}$/.test(id) || !/^[a-f0-9]{64}$/.test(token))
    throw new Error('Invalid invitation');
  const endpoint = p.get('signal');
  if (endpoint) {
    const url = new URL(endpoint);
    if (
      url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      )
    )
      throw new Error('Invitation requires HTTPS signaling');
    if (
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      throw new Error('Invalid signaling origin');
  }
  return { id, token, role: 'guest', endpoint: endpoint || undefined };
}
