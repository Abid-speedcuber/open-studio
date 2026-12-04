import { Peer } from './index';
import {
  obsId,
  obsSignal,
  type ObsSource,
  type ObsStatus,
} from '../../protocol/src/obs';
import { isRecord, type Signal } from '../../protocol/src/index';
type StreamSource = { id: string; stream?: MediaStream };
/** Separate localhost-only senders. Never publishes raw source-recording tracks. */
export class ObsPublisher {
  private socket?: WebSocket;
  private peers = new Map<
    string,
    { peer: Peer; source: string; tracks: Map<string, string> }
  >();
  private stopped = false;
  private retry?: ReturnType<typeof setTimeout>;
  private timer: ReturnType<typeof setInterval>;
  constructor(
    private status: ObsStatus,
    private sources: () => StreamSource[],
    private report: (message: string) => void,
  ) {
    this.connect();
    this.timer = setInterval(() => void this.refresh(), 250);
  }
  private send(value: unknown) {
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify(value));
  }
  private connect() {
    if (this.stopped || !this.status.endpoint || !this.status.publisherToken)
      return;
    const socket = new WebSocket(
      this.status.endpoint.replace('http:', 'ws:') + '/obs/socket',
    );
    this.socket = socket;
    socket.onopen = () =>
      this.send({
        type: 'auth',
        role: 'publisher',
        token: this.status.publisherToken,
      });
    socket.onmessage = (event) => {
      try {
        const message: unknown = JSON.parse(String(event.data));
        if (!isRecord(message)) return;
        if (message.type === 'ready' && Array.isArray(message.viewers)) {
          this.clear();
          for (const viewer of message.viewers)
            if (isRecord(viewer)) this.viewer(viewer);
          this.report('Ready for OBS');
        } else if (message.type === 'viewer') this.viewer(message);
        else if (message.type === 'viewer-left' && obsId(message.viewer)) {
          for (const [key, value] of this.peers)
            if (key.startsWith(message.viewer + ':')) {
              value.peer.close();
              this.peers.delete(key);
            }
        } else if (obsSignal(message))
          this.peers
            .get(message.viewer + ':' + message.source)
            ?.peer.receive(message.signal);
      } catch {
        this.report('OBS signaling failed; reconnecting');
        socket.close();
      }
    };
    socket.onclose = (event) => {
      this.clear();
      if (!this.stopped && ![1008, 4001, 4003].includes(event.code)) {
        this.report('Reconnecting OBS output');
        this.retry = setTimeout(() => this.connect(), 1000);
      }
    };
    socket.onerror = () => {};
  }
  private viewer(message: Record<string, unknown>) {
    if (!obsId(message.viewer) || !Array.isArray(message.sources)) return;
    const viewer = message.viewer;
    const desired = new Set(
      message.sources
        .filter((s) => isRecord(s) && obsId(s.id))
        .map((s) => (s as ObsSource).id),
    );
    for (const [key, value] of this.peers)
      if (key.startsWith(viewer + ':') && !desired.has(value.source)) {
        value.peer.close();
        this.peers.delete(key);
      }
    for (const source of desired) {
      const key = viewer + ':' + source;
      if (this.peers.has(key)) continue;
      const stream =
        this.sources().find((s) => s.id === source)?.stream ||
        new MediaStream();
      const peer = new Peer(
        false,
        stream,
        { iceServers: [] },
        (signal) => this.send({ type: 'signal', viewer, source, signal }),
        () => {},
        () => {},
        (error) =>
          this.report(
            error instanceof Error ? error.message : 'OBS media error',
          ),
        { direction: 'sendonly', videoBitrate: 2500000, videoScale: 1 },
      );
      this.peers.set(key, {
        peer,
        source,
        tracks: new Map(stream.getTracks().map((t) => [t.kind, t.id])),
      });
    }
  }
  private async refresh() {
    const sources = this.sources();
    for (const entry of this.peers.values()) {
      const stream = sources.find((s) => s.id === entry.source)?.stream;
      for (const kind of ['audio', 'video']) {
        const track = stream
          ?.getTracks()
          .find((t) => t.kind === kind && t.readyState === 'live');
        if ((entry.tracks.get(kind) || '') === (track?.id || '')) continue;
        entry.tracks.set(kind, track?.id || '');
        try {
          await entry.peer.replaceKind(kind, track || null);
        } catch {
          this.report(
            'OBS source changed; refresh its Browser Source if needed',
          );
        }
      }
    }
  }
  private clear() {
    for (const entry of this.peers.values()) entry.peer.close();
    this.peers.clear();
  }
  close() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearInterval(this.timer);
    this.socket?.close();
    this.clear();
  }
}

export class ObsReceiver {
  private socket?: WebSocket;
  private peers = new Map<string, Peer>();
  private self = '';
  private stopped = false;
  private retry?: ReturnType<typeof setTimeout>;
  constructor(
    private token: string,
    private source: string,
    private onSources: (sources: ObsSource[]) => void,
    private onStream: (id: string, stream?: MediaStream) => void,
    private onState: (message: string) => void,
  ) {
    this.connect();
  }
  private send(source: string, signal: Signal) {
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(
        JSON.stringify({ type: 'signal', viewer: this.self, source, signal }),
      );
  }
  private connect() {
    if (this.stopped) return;
    const socket = new WebSocket(
      location.origin.replace('http:', 'ws:') + '/obs/socket',
    );
    this.socket = socket;
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          type: 'auth',
          role: 'viewer',
          token: this.token,
          source: this.source,
        }),
      );
    socket.onmessage = (event) => {
      try {
        const message: unknown = JSON.parse(String(event.data));
        if (!isRecord(message)) return;
        if (
          (message.type === 'welcome' || message.type === 'sources') &&
          Array.isArray(message.sources)
        ) {
          if (obsId(message.viewer)) this.self = message.viewer;
          const sources = message.sources
            .filter(
              (s): s is ObsSource =>
                isRecord(s) &&
                obsId(s.id) &&
                typeof s.name === 'string' &&
                s.name.length <= 60,
            )
            .slice(0, 4);
          this.onSources(sources);
          for (const [id, peer] of this.peers)
            if (!sources.some((s) => s.id === id)) {
              peer.close();
              this.peers.delete(id);
              this.onStream(id);
            }
          for (const { id } of sources)
            if (!this.peers.has(id)) {
              const peer = new Peer(
                true,
                new MediaStream(),
                { iceServers: [] },
                (signal) => this.send(id, signal),
                (stream) => this.onStream(id, stream),
                (state) => {
                  if (state === 'connected') this.onState('');
                  else if (state === 'failed')
                    socket.close(4000, 'Retry local media');
                },
                () => this.onState('OBS media unavailable'),
                { direction: 'recvonly' },
              );
              this.peers.set(id, peer);
            }
          if (!sources.length)
            this.onState('Waiting for consenting participants');
        } else if (obsSignal(message))
          this.peers.get(message.source)?.receive(message.signal);
        else if (message.type === 'publisher' && message.connected === false) {
          this.clear();
          this.onState('Waiting for studio output');
        }
      } catch {
        this.onState('OBS output unavailable');
        socket.close();
      }
    };
    socket.onclose = (event) => {
      this.clear();
      if (this.stopped) return;
      if ([1008, 4003].includes(event.code))
        this.onState('OBS link expired or permission withdrawn');
      else {
        this.onState('Reconnecting to studio');
        this.retry = setTimeout(() => this.connect(), 1000);
      }
    };
    socket.onerror = () => {};
  }
  private clear() {
    for (const [id, peer] of this.peers) {
      peer.close();
      this.onStream(id);
    }
    this.peers.clear();
  }
  close() {
    this.stopped = true;
    clearTimeout(this.retry);
    this.socket?.close();
    this.clear();
  }
}
