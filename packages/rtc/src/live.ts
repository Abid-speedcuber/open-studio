import workletUrl from './live.worklet.ts?worker&url';

type Receiver = {
  stream: MediaStream;
  audio: MediaStreamAudioDestinationNode;
  canvas: HTMLCanvasElement;
  nextAudio: number;
  queued: Set<AudioBufferSourceNode>;
  painting: boolean;
  lastSeen: number;
};
/** Live-only compatibility transport. Source recording encoders never use this stream. */
export class LiveRelay {
  private socket?: WebSocket;
  private stopped = false;
  private retry?: ReturnType<typeof setTimeout>;
  private videoTimer?: ReturnType<typeof setInterval>;
  private receivers = new Map<string, Receiver>();
  private requested = new Set<string>();
  private routes = new Set<string>();
  private context?: AudioContext;
  private audioSource?: MediaStreamAudioSourceNode;
  private encoder?: AudioWorkletNode;
  private silent?: GainNode;
  private video?: HTMLVideoElement;
  private canvas = document.createElement('canvas');
  private painting = false;
  private starting?: Promise<void>;
  private generation = 0;
  private lastHeartbeat = 0;
  private lastVideoTime = -1;
  private nextVideoAt = 0;
  private failures = 0;
  private activate = () => this.resume();
  constructor(
    private endpoint: string,
    private room: string,
    private token: string,
    private stream: MediaStream,
    private getContext: () => AudioContext,
    private routed: (peer: string, stream: MediaStream) => void,
    private state: (peer: string, state: string) => void,
    private error: (error: Error) => void,
  ) {
    this.canvas.width = 320;
    this.canvas.height = 180;
    document.addEventListener('pointerdown', this.activate);
    document.addEventListener('keydown', this.activate);
    this.connect();
  }
  request(peer: string) {
    this.requested.add(peer);
    this.control({ type: 'relay', peer });
    this.state(peer, 'Connecting via host');
  }
  private control(value: unknown) {
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify(value));
  }
  private connect() {
    if (this.stopped) return;
    const url = new URL(`/rooms/${this.room}/live`, this.endpoint);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url);
    this.socket = ws;
    ws.binaryType = 'arraybuffer';
    const timeout = setTimeout(() => ws.close(), 10000);
    ws.onopen = () => this.control({ type: 'auth', token: this.token });
    ws.onmessage = (event) => {
      if (this.stopped || this.socket !== ws) return;
      if (event.data instanceof ArrayBuffer) {
        this.receive(event.data);
        return;
      }
      try {
        const message = JSON.parse(String(event.data));
        if (message.type === 'ready') {
          clearTimeout(timeout);
          this.failures = 0;
          for (const peer of this.requested)
            this.control({ type: 'relay', peer });
        } else if (
          message.type === 'route' &&
          /^[a-f0-9-]{36}$/.test(message.peer)
        ) {
          const id = message.peer as string;
          const existing = this.routes.has(id);
          this.routes.add(id);
          this.requested.add(id);
          void this.start()
            .then(() => {
              if (this.stopped || !this.routes.has(id)) return;
              const receiver = this.receiver(id);
              this.routed(id, receiver.stream);
              if (!existing) this.state(id, 'Host relay · waiting for media');
            })
            .catch((error) => this.error(error));
        } else if (message.type === 'error') {
          this.error(
            new Error(
              'Live relay unavailable. Rejoin the studio or check the host connection.',
            ),
          );
        }
      } catch {
        this.error(new Error('Invalid live relay response'));
      }
    };
    ws.onclose = () => {
      clearTimeout(timeout);
      if (this.stopped || this.socket !== ws) return;
      for (const peer of this.requested)
        this.state(peer, 'Reconnecting via host');
      if (++this.failures === 3 && this.requested.size)
        this.error(
          new Error(
            'The live relay could not connect. Check that the host’s tunnel or reverse proxy forwards /rooms/<id>/live WebSockets, then rejoin.',
          ),
        );
      this.retry = setTimeout(() => this.connect(), 1000);
    };
    ws.onerror = () => {};
  }
  private start() {
    return (this.starting ||= (async () => {
      this.context = this.getContext();
      await this.context.audioWorklet.addModule(workletUrl);
      if (this.stopped) return;
      this.encoder = new AudioWorkletNode(this.context, 'studio-live-audio');
      this.silent = this.context.createGain();
      this.silent.gain.value = 0;
      this.encoder.connect(this.silent).connect(this.context.destination);
      this.encoder.port.onmessage = (
        event: MessageEvent<{ bytes: ArrayBuffer; time: number }>,
      ) => {
        if (this.context!.currentTime - event.data.time > 0.15) return;
        if (
          !this.stream
            .getAudioTracks()
            .some((track) => track.enabled && track.readyState === 'live')
        )
          return;
        this.send(1, new Uint8Array(event.data.bytes));
      };
      await this.updateStream(this.stream);
      this.videoTimer = setInterval(() => void this.sendVideo(), 1000 / 30);
    })());
  }
  async updateStream(stream: MediaStream) {
    this.stream = stream;
    if (!this.context || !this.encoder) return;
    this.audioSource?.disconnect();
    this.audioSource = undefined;
    if (stream.getAudioTracks().length) {
      this.audioSource = this.context.createMediaStreamSource(
        new MediaStream(stream.getAudioTracks()),
      );
      this.audioSource.connect(this.encoder);
    }
    this.video?.pause();
    if (this.video) this.video.srcObject = null;
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.srcObject = new MediaStream(stream.getVideoTracks());
    if (stream.getVideoTracks().length) await this.video.play().catch(() => {});
    void this.context.resume().catch(() => {});
  }
  private send(kind: number, payload: Uint8Array) {
    const ws = this.socket;
    // Live packets are disposable; never queue seconds of stale conversation.
    if (
      !this.routes.size ||
      ws?.readyState !== WebSocket.OPEN ||
      ws.bufferedAmount > 32 * 1024
    )
      return;
    const packet = new Uint8Array(payload.length + 1);
    packet[0] = kind;
    packet.set(payload, 1);
    ws.send(packet);
  }
  private async sendVideo() {
    for (const [id, receiver] of this.receivers)
      if (performance.now() - receiver.lastSeen > 5000)
        this.state(id, 'Waiting for peer connection');
    if (performance.now() - this.lastHeartbeat > 1000) {
      this.lastHeartbeat = performance.now();
      this.send(4, new Uint8Array());
    }
    if (this.painting || !this.video || !this.routes.size) return;
    const track = this.stream.getVideoTracks()[0];
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    if (!track?.enabled || track.readyState !== 'live') {
      // Also clear remote pictures when the camera is muted.
      this.send(3, new Uint8Array());
      return;
    }
    if (
      this.video.readyState < 2 ||
      performance.now() < this.nextVideoAt ||
      this.video.currentTime === this.lastVideoTime ||
      (this.socket?.bufferedAmount || 0) > 8192
    )
      return;
    this.lastVideoTime = this.video.currentTime;
    const started = performance.now();
    this.painting = true;
    try {
      ctx.drawImage(this.video, 0, 0, 320, 180);
      const blob = await new Promise<Blob | null>((resolve) =>
        this.canvas.toBlob(resolve, 'image/jpeg', 0.55),
      );
      if (blob && blob.size <= 48 * 1024)
        this.send(2, new Uint8Array(await blob.arrayBuffer()));
    } finally {
      this.painting = false;
      this.nextVideoAt =
        performance.now() + Math.max(0, performance.now() - started - 33);
    }
  }
  private receiver(id: string) {
    let receiver = this.receivers.get(id);
    if (!receiver) {
      const audio = this.context!.createMediaStreamDestination();
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 180;
      canvas.getContext('2d')!.fillRect(0, 0, 320, 180);
      const video = canvas.captureStream(30);
      receiver = {
        audio,
        canvas,
        stream: new MediaStream([
          ...audio.stream.getAudioTracks(),
          ...video.getVideoTracks(),
        ]),
        nextAudio: 0,
        queued: new Set(),
        painting: false,
        lastSeen: performance.now(),
      };
      this.receivers.set(id, receiver);
    }
    return receiver;
  }
  private receive(data: ArrayBuffer) {
    if (
      data.byteLength < 37 ||
      data.byteLength > 48 * 1024 + 37 ||
      !this.context
    )
      return;
    const bytes = new Uint8Array(data);
    const id = new TextDecoder().decode(bytes.subarray(0, 36));
    if (!this.routes.has(id)) return;
    const receiver = this.receiver(id),
      kind = bytes[36];
    receiver.lastSeen = performance.now();
    if (kind === 1 && data.byteLength === 677) {
      const ctx = this.context;
      if (ctx.state !== 'running') {
        this.state(id, 'Host relay · enable sound');
        return;
      }
      const pcm = new DataView(data, 37),
        buffer = ctx.createBuffer(1, 320, 16000),
        channel = buffer.getChannelData(0);
      for (let i = 0; i < 320; i++)
        channel[i] = pcm.getInt16(i * 2, true) / 32768;
      if (
        receiver.nextAudio < ctx.currentTime ||
        receiver.nextAudio > ctx.currentTime + 0.25
      ) {
        for (const source of receiver.queued) {
          source.stop();
          source.disconnect();
        }
        receiver.queued.clear();
        receiver.nextAudio = ctx.currentTime + 0.06;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(receiver.audio);
      receiver.queued.add(source);
      source.onended = () => {
        receiver.queued.delete(source);
        source.disconnect();
      };
      source.start(receiver.nextAudio);
      receiver.nextAudio += buffer.duration;
      this.state(id, 'Connected · host relay');
    } else if (kind === 2 && !receiver.painting) {
      receiver.painting = true;
      const generation = this.generation;
      void createImageBitmap(
        new Blob([bytes.subarray(37)], { type: 'image/jpeg' }),
      )
        .then((image) => {
          if (
            !this.stopped &&
            generation === this.generation &&
            this.receivers.get(id) === receiver &&
            image.width <= 320 &&
            image.height <= 180
          ) {
            receiver.canvas.getContext('2d')!.drawImage(image, 0, 0, 320, 180);
            this.state(id, 'Connected · host relay');
          }
          image.close();
        })
        .catch(() => {})
        .finally(() => {
          receiver.painting = false;
        });
    } else if (kind === 3)
      receiver.canvas.getContext('2d')!.fillRect(0, 0, 320, 180);
    else if (kind === 4)
      this.state(
        id,
        this.context.state === 'running'
          ? 'Connected · host relay'
          : 'Host relay · click to enable sound',
      );
  }
  remove(peer: string) {
    this.requested.delete(peer);
    this.routes.delete(peer);
    const receiver = this.receivers.get(peer);
    if (receiver) {
      for (const source of receiver.queued) {
        source.stop();
        source.disconnect();
      }
      receiver.audio.disconnect();
      receiver.stream.getTracks().forEach((track) => track.stop());
      this.receivers.delete(peer);
    }
  }
  resume() {
    void this.context?.resume().catch(() => {});
  }
  close() {
    this.stopped = true;
    this.generation++;
    document.removeEventListener('pointerdown', this.activate);
    document.removeEventListener('keydown', this.activate);
    clearTimeout(this.retry);
    clearInterval(this.videoTimer);
    this.socket?.close();
    this.audioSource?.disconnect();
    this.encoder?.port.postMessage('stop');
    this.encoder?.port.close();
    this.encoder?.disconnect();
    this.silent?.disconnect();
    this.video?.pause();
    if (this.video) this.video.srcObject = null;
    for (const id of this.receivers.keys()) this.remove(id);
    // The playback context belongs to the studio and is reused across joins.
  }
}
