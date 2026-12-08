import {
  defaultVideo,
  type VideoQuality,
} from '../../../packages/recording/src/quality';
import { SourceCapture } from '../../../packages/recording/src/source';
import { GuestUpload } from '../../../packages/recording/src/upload';
import {
  parseServer,
  JOIN_CONSENT,
  type ClientMessage,
  type Participant,
  type RecordingState,
} from '../../../packages/protocol/src/index';
import { RecordingPeer } from '../../../packages/rtc/src/recording-peer';
import { receiveRecordingChannel } from '../../../packages/recording/src/receive';
import { Peer, type PeerStats } from '../../../packages/rtc/src/index';
import { rtcConfig, signalingUrl } from './config';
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
  recording?: RecordingState;
  selfConsent?: boolean;
  selfExempt?: boolean;
  exclusionRequested?: boolean;
  recordingIssue?: boolean;
  recordingUpload?: string;
  autoAdmit?: boolean;
  obsActive?: boolean;
  obsConsent?: boolean;
  consentReminder?: number;
  activity?: string[];
  pendingPackages?: number;
  packagesTotal?: number;
  packagesSent?: number;
  uploadUnavailable?: boolean;
  ended?: boolean;
  backupReady?: number;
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
  private changingCapture = false;
  private captureFloor = 0;
  private recordingAt = performance.now();
  private uploadGeneration = 0;
  private sourceTake = '';
  private backupSuggested = false;
  private finishedTakes = new Set<string>();
  private sourceWork: Promise<void> = Promise.resolve();
  private recordings = new Map<
    string,
    { peer: RecordingPeer; closeReceiver: () => void }
  >();
  private peers = new Map<
    string,
    {
      peer: Peer;
      remote: Remote;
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
      uploadUnavailable:
        this.access.role === 'guest' &&
        (this.stopped ||
          this.view.status === 'Reconnecting' ||
          !!this.view.recordingIssue ||
          !!this.upload?.failed ||
          [...this.peers.values()].some(
            ({ remote, peer }) =>
              remote.participant.role === 'host' &&
              ['failed', 'disconnected', 'closed'].includes(
                peer.pc.connectionState,
              ),
          )),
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
        ...(this.access.role === 'guest' ? { joinConsent: JOIN_CONSENT } : {}),
        ...(this.resumeToken ? { resume: this.resumeToken } : {}),
      });
    ws.onmessage = (e) => {
      try {
        const m = parseServer(String(e.data));
        if (this.stopped) return;
        if (m.type === 'studio-ended') {
          this.disconnect(m.reason, 'Studio ended');
          return;
        }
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
        if (m.type === 'recording-signal') {
          this.recordings.get(m.from)?.peer.receive(m.signal);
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
        ) {
          this.view.recording = m.recording;
          this.recordingAt = performance.now();
        }
        this.view.selfConsent = m.peers.find(
          (p) => p.id === this.self,
        )?.consent;
        const own = m.peers.find((p) => p.id === this.self);
        this.view.selfExempt = own?.recordingExempt;
        this.view.exclusionRequested = own?.exclusionRequested;
        this.view.recordingIssue = own?.recordingIssue;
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
      if (this.stopped) return;
      this.view.error =
        'Signaling unavailable. Check the configured service and network.';
      this.emit();
    };
    ws.onclose = (e) => {
      if (this.stopped) return;
      if ([1008, 4001, 4003, 4004].includes(e.code)) {
        this.disconnect(
          e.reason || 'Room access denied',
          e.code === 4004
            ? 'Studio ended'
            : e.code === 4003
              ? 'Removed from studio'
              : 'Disconnected',
        );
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
  private suggestBackup() {
    if (this.stopped || this.backupSuggested) return;
    this.backupSuggested = true;
    this.view.backupReady = (this.view.backupReady || 0) + 1;
    this.emit();
  }
  private log(message: string) {
    this.activity = [
      ...this.activity,
      new Date().toLocaleTimeString() + ' · ' + message,
    ].slice(-50);
  }
  private disconnect(message: string, status = 'Disconnected') {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.graceTimer);
    clearInterval(this.statsTimer);
    this.graceTimer = undefined;
    const source = this.source,
      upload = this.upload;
    this.source = undefined;
    this.upload = undefined;
    // Intentional transport teardown must not abort final durable staging.
    upload?.close();
    const finalized = source?.stop().catch(() => {});
    for (const entry of this.peers.values()) {
      clearTimeout(entry.fallback);
      entry.peer.close();
    }
    for (const entry of this.recordings.values()) {
      entry.peer.close();
      entry.closeReceiver();
    }
    this.recordings.clear();
    this.peers.clear();
    this.roster = [];
    this.socket?.close();
    void this.wakeLock?.release();
    this.wakeLock = undefined;
    this.view.recording = {
      ...this.view.recording,
      active: false,
      takeId: this.view.recording?.takeId || '',
      stopReason: message.slice(0, 200),
      interrupted: true,
    };
    this.view.ended = true;
    this.view.status = status;
    this.view.error = message;
    this.emit();
    void Promise.resolve(finalized).then(() => {
      this.view.recordingUpload = 'Unsent packages retained on this device';
      this.view.backupReady = (this.view.backupReady || 0) + 1;
      this.emit();
    });
  }

  private recordingTime() {
    const recording = this.view.recording;
    return (
      (recording?.elapsedMs || 0) +
      (recording?.active && !recording.paused
        ? performance.now() - this.recordingAt
        : 0)
    );
  }
  private syncCapture() {
    if (this.stopped || this.access.role !== 'guest' || !this.mediaToken)
      return;
    const recording = this.view.recording;
    const own = this.roster.find((p) => p.id === this.self);
    const eligible =
      !!recording?.active &&
      !!own?.admitted &&
      !!own.consent &&
      !own.recordingExempt &&
      !own.recordingIssue;
    this.sourceWork = this.sourceWork
      .then(async () => {
        if (this.changingCapture && recording?.active) return;
        if (
          this.source &&
          (!eligible || this.sourceTake !== recording?.takeId)
        ) {
          const source = this.source;
          this.source = undefined;
          void this.wakeLock?.release();
          this.wakeLock = undefined;
          this.view.recordingUpload = 'Uploading final packages';
          this.emit();
          try {
            await source.stop();
            this.captureFloor = Math.max(this.captureFloor, source.timeMs());
          } catch (error) {
            this.fail(error);
          }
          if (this.view.status === 'Disconnected') this.suggestBackup();
          if (this.upload) {
            try {
              await this.upload.finish(this.sourceTake);
            } catch (error) {
              this.fail(error);
              this.suggestBackup();
            } finally {
              this.upload.close();
              this.upload = undefined;
            }
          }
          if (!recording?.active) this.finishedTakes.add(this.sourceTake);
          this.view.recordingUpload = own?.recordingExempt
            ? 'Excluded from recording by host'
            : own?.recordingIssue
              ? 'Your recording is interrupted · saved packages retained'
              : 'Saved on host';
          this.emit();
        }
        if (!recording?.active && this.upload && !this.source) {
          const upload = this.upload;
          this.upload = undefined;
          try {
            await upload.finish(this.sourceTake);
            this.finishedTakes.add(this.sourceTake);
            this.view.recordingUpload = 'Saved on host';
          } finally {
            upload.close();
          }
          this.emit();
        }
        if (
          eligible &&
          !this.source &&
          recording &&
          !this.finishedTakes.has(recording.takeId)
        ) {
          if (this.sourceTake !== recording.takeId) {
            this.captureFloor = 0;
            this.view.packagesTotal = 0;
            this.view.packagesSent = 0;
          }
          this.sourceTake = recording.takeId;
          const generation = this.upload
            ? this.uploadGeneration
            : ++this.uploadGeneration;
          const baseTotal = this.view.packagesTotal || 0,
            baseSent = this.view.packagesSent || 0;
          const upload =
            this.upload ||
            new GuestUpload(
              {
                open: () => {
                  const host = this.roster.find((p) => p.role === 'host');
                  const peer = host && this.recordings.get(host.id)?.peer;
                  return peer
                    ? peer.open()
                    : Promise.reject(
                        new Error(
                          'Waiting for the host WebRTC recording connection',
                        ),
                      );
                },
              },
              this.mediaToken,
              (pending, total) => {
                if (generation !== this.uploadGeneration) return;
                this.view.pendingPackages = baseTotal - baseSent + pending;
                this.view.packagesTotal = baseTotal + total;
                this.view.packagesSent = baseSent + total - pending;
                this.emit();
              },
              (state) => {
                if (
                  state.takeId === this.sourceTake &&
                  (state.revision ?? 0) >= (this.view.recording?.revision ?? 0)
                ) {
                  this.view.recording = state;
                  this.recordingAt = performance.now();
                  this.syncCapture();
                  this.emit();
                }
              },
              (error) => this.source?.abort(error),
            );
          this.upload = upload;
          this.backupSuggested = false;
          const source = new SourceCapture(
            recording.takeId,
            this.self,
            new MediaStream([
              ...(this.recordingAudio
                ? [this.recordingAudio]
                : this.stream.getAudioTracks()),
              ...this.stream
                .getVideoTracks()
                .filter((track) => track.readyState === 'live'),
            ]),
            Math.max(this.recordingTime(), this.captureFloor),
            (segment) => upload.write(segment),
            (error) => {
              this.fail(error);
              this.send({
                v: 1,
                type: 'consent',
                allow: false,
                cause: 'capture-error',
              });
              // Wait for final encoder events and durable staging before exporting.
              void source
                .stop()
                .catch(() => {})
                .then(() => {
                  this.view.recordingUpload =
                    'Recording interrupted · unsent packages retained';
                  this.suggestBackup();
                  this.emit();
                });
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
  async beginCaptureChange() {
    this.changingCapture = true;
    const task = this.sourceWork.then(async () => {
      const source = this.source;
      this.source = undefined;
      if (source)
        try {
          await source.stop();
          this.captureFloor = Math.max(this.captureFloor, source.timeMs());
        } catch (error) {
          this.fail(error);
        }
      // Device changes wait only for durable local staging, not a network backlog.
      // The same uploader preserves package ordering across capture epochs.
      if (this.upload?.failed) {
        this.upload.close();
        this.upload = undefined;
      }
    });
    this.sourceWork = task.catch((error) => this.fail(error));
    await task;
  }
  async endCaptureChange() {
    if (!this.changingCapture || this.stopped) return;
    this.changingCapture = false;
    if (this.view.recordingIssue)
      this.send({ v: 1, type: 'recording-source-ready' });
    this.syncCapture();
    await this.sourceWork;
  }
  silenceCapture() {
    this.source?.setVideoEnabled(false);
  }
  private reconcile() {
    const own = this.roster.find((p) => p.id === this.self);
    const wanted = new Set(
      this.roster
        .filter((p) => {
          if (!own || p.id === this.self || p.role === own.role) return false;
          const guest = own.role === 'guest' ? own : p;
          return (own.admitted && p.admitted) || guest.recordingLease === true;
        })
        .map((p) => p.id),
    );
    for (const [id, entry] of this.recordings)
      if (!wanted.has(id)) {
        entry.peer.close();
        entry.closeReceiver();
        this.recordings.delete(id);
      }
    for (const id of wanted)
      if (!this.recordings.has(id)) {
        let closeReceiver = () => {};
        const peer = new RecordingPeer(
          this.self,
          id,
          this.iceConfig,
          (signal) =>
            this.send({ v: 1, type: 'recording-signal', to: id, signal }),
          (channel) => {
            closeReceiver();
            if (this.access.role !== 'host') return;
            const bridge = window.studioDesktop;
            if (!bridge?.receiveRecording) {
              channel.close();
              this.fail(
                new Error(
                  'Update the host app to receive WebRTC recording packages',
                ),
              );
              return;
            }
            closeReceiver = receiveRecordingChannel(
              channel,
              id,
              bridge,
              (error) => this.fail(error),
            );
          },
          (error) => this.fail(error),
        );
        this.recordings.set(id, { peer, closeReceiver: () => closeReceiver() });
      }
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
            remote.stream = s;
            this.emit();
          },
          (s) => {
            const entry = this.peers.get(p.id);
            remote.state = s;
            if (entry && s === 'connected') {
              if (
                this.view.error.startsWith('Direct WebRTC could not connect.')
              )
                this.view.error = '';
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
          fallback: setTimeout(() => this.fallback(p.id), 7000),
        });
      }
  }
  private fallback(id: string) {
    const entry = this.peers.get(id);
    if (!entry || entry.peer.pc.connectionState === 'connected') return;
    entry.fallback = undefined;
    entry.remote.state = 'Connection blocked · configure TURN';
    this.view.error =
      'Direct WebRTC could not connect. Configure a TURN server in the host Connection settings or try another network. Audio, video and recordings never use the ngrok tunnel.';
    this.emit();
  }

  private fail(e: unknown) {
    if (this.stopped) return;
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
    await Promise.all(
      [...this.peers.values()].map((p) => p.peer.replaceTrack(track)),
    );
    this.stream
      .getTracks()
      .filter((t) => t.kind === track.kind)
      .forEach((t) => this.stream.removeTrack(t));
    this.stream.addTrack(track);
  }
  private async pollStats() {
    for (const entry of this.peers.values())
      try {
        const { peer, remote } = entry;
        await peer.setVideoOutput(
          !!this.view.obsActive &&
            !!this.view.obsConsent &&
            remote.participant.role === 'host',
        );
        const stats = await peer.stats();
        // Ignore a stats result from a peer replaced while getStats awaited.
        if (this.peers.get(remote.participant.id) === entry)
          remote.stats = stats;
      } catch {
        /* A closed peer has no stats. */
      }
    const calls = [...this.peers.values()];
    const capacities = calls
      .map(({ remote }) => remote.stats?.availableOutgoingBitrate)
      .filter((value): value is number => value !== undefined);
    this.upload?.setCallPressure({
      connected: calls.some(
        ({ peer }) => peer.pc.connectionState === 'connected',
      ),
      rttMs: Math.max(
        0,
        ...calls.map(({ remote }) => remote.stats?.rttMs || 0),
      ),
      jitterMs: Math.max(
        0,
        ...calls.map(({ remote }) => remote.stats?.jitterMs || 0),
      ),
      lossFraction: Math.max(
        0,
        ...calls.map(({ remote }) => remote.stats?.lossFraction || 0),
      ),
      availableBitrate: capacities.length ? Math.min(...capacities) : undefined,
      callBitrate: calls.reduce(
        (total, { remote }) =>
          total + (remote.stats?.outgoingBitrate ?? 800000),
        0,
      ),
    });
    if (
      this.source &&
      this.upload &&
      !this.backupSuggested &&
      !this.view.recordingIssue
    )
      this.view.recordingUpload = this.upload.transferPaused
        ? 'Recording locally · call prioritized · packages saved on this device'
        : 'Recording locally · uploading to host';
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
  async prepareLeave(localOnly = false) {
    if (localOnly) {
      this.changingCapture = true;
      const source = this.source;
      this.source = undefined;
      this.upload?.close();
      for (const entry of this.recordings.values()) {
        entry.peer.close();
        entry.closeReceiver();
      }
      this.recordings.clear();
      await source?.stop().catch(() => {});
      await this.sourceWork;
      this.upload = undefined;
      this.view.recordingUpload = 'Unsent packages retained on this device';
      this.suggestBackup();
      this.emit();
      return;
    }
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
    for (const entry of this.recordings.values()) {
      entry.peer.close();
      entry.closeReceiver();
    }
    this.recordings.clear();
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
