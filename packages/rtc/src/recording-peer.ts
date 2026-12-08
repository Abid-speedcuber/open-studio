import { Peer } from './index';
import type { RecordingSignal } from '../../protocol/src/recording';

/** A separate data-only peer keeps capture transfers alive through call/device changes. */
export class RecordingPeer {
  private peer?: Peer;
  private channel?: RTCDataChannel;
  private connection = '';
  private retired = new Set<string>();
  private retry?: ReturnType<typeof setTimeout>;
  private attempts: number[] = [];
  private closed = false;
  private waiters = new Set<{
    resolve: (channel: RTCDataChannel) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();
  private readonly owner: boolean;
  constructor(
    self: string,
    remote: string,
    private config: RTCConfiguration,
    private signal: (value: RecordingSignal) => void,
    private incoming: (channel: RTCDataChannel) => void,
    private error: (error: unknown) => void,
  ) {
    this.owner = self.localeCompare(remote) < 0;
    if (this.owner) this.create(crypto.randomUUID());
  }
  private create(connection: string) {
    if (this.closed) return;
    if (this.connection) this.retired.add(this.connection);
    if (this.retired.size > 32)
      this.retired.delete(this.retired.values().next().value!);
    this.connection = connection;
    this.channel = undefined;
    this.peer?.close();
    this.peer = new Peer(
      !this.owner,
      new MediaStream(),
      this.config,
      (signal) => {
        if (!this.closed && this.connection === connection)
          this.signal({ connection, signal });
      },
      () => {},
      (state) => {
        if (this.connection === connection && state === 'failed')
          this.restart();
      },
      this.error,
      {
        dataOnly: true,
        onDataChannel: (channel) => {
          if (this.closed || this.connection !== connection || this.channel) {
            channel.close();
            return;
          }
          this.channel = channel;
          channel.binaryType = 'arraybuffer';
          const ready = () => {
            if (this.channel !== channel || this.closed) return;
            clearTimeout(this.retry);
            this.retry = undefined;
            for (const waiter of this.waiters) {
              clearTimeout(waiter.timer);
              waiter.resolve(channel);
            }
            this.waiters.clear();
          };
          channel.addEventListener('open', ready);
          channel.addEventListener('error', () => {
            if (this.channel === channel) channel.close();
          });
          channel.addEventListener('close', () => {
            if (this.channel !== channel || this.closed) return;
            this.channel = undefined;
            this.restart();
          });
          this.incoming(channel);
          if (channel.readyState === 'open') ready();
        },
      },
    );
  }
  receive(value: RecordingSignal) {
    if (this.closed) return;
    if ('restart' in value) {
      if (this.owner) this.restart();
      return;
    }
    if (this.retired.has(value.connection)) return;
    if (value.connection !== this.connection) {
      if (this.owner) return;
      this.create(value.connection);
    }
    this.peer?.receive(value.signal);
  }
  private restart() {
    if (this.closed || this.retry) return;
    const now = Date.now();
    this.attempts = this.attempts.filter((time) => now - time < 60000);
    if (this.attempts.length >= 3) {
      this.error(
        new Error(
          'Recording connection unavailable. Check the network or configure TURN; media never falls back to the tunnel.',
        ),
      );
      return;
    }
    this.attempts.push(now);
    this.retry = setTimeout(() => {
      this.retry = undefined;
      if (this.closed) return;
      if (this.owner) this.create(crypto.randomUUID());
      else this.signal({ restart: true });
    }, 1000);
  }
  open(): Promise<RTCDataChannel> {
    if (this.closed)
      return Promise.reject(new Error('Recording connection closed'));
    if (this.channel?.readyState === 'open')
      return Promise.resolve(this.channel);
    if (
      this.peer &&
      ['failed', 'closed', 'connected'].includes(
        this.peer.pc.connectionState,
      ) &&
      !this.channel
    )
      this.restart();
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters.delete(waiter);
          this.restart();
          reject(
            new Error(
              'Waiting for a WebRTC recording connection. Configure TURN if this network blocks direct connections.',
            ),
          );
        }, 10000),
      };
      this.waiters.add(waiter);
    });
  }
  close() {
    this.closed = true;
    clearTimeout(this.retry);
    this.channel = undefined;
    this.peer?.close();
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('Recording connection closed'));
    }
    this.waiters.clear();
  }
}
