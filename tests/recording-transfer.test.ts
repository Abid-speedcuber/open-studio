import { it, expect, vi } from 'vitest';
import { receiveRecordingChannel } from '../packages/recording/src/receive';
import {
  RECORDING_CHUNK_SIZE,
  RECORDING_PACKET_LIMIT,
} from '../packages/protocol/src/recording';
import type { DesktopBridge } from '../packages/platform/src/index';

class Channel extends EventTarget {
  readyState = 'open';
  binaryType = 'arraybuffer';
  sent: { type: string }[] = [];
  send(value: string) {
    this.sent.push(JSON.parse(value));
  }
  close() {
    this.readyState = 'closed';
    this.dispatchEvent(new Event('close'));
  }
  message(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
it('assembles bounded fragments and acknowledges only after native persistence, allowing reuse for another take', async () => {
  const channel = new Channel();
  let persist!: () => void;
  const disk = new Promise<void>((resolve) => {
    persist = resolve;
  });
  const receiveRecording = vi.fn<DesktopBridge['receiveRecording']>(
    async (_peer, _token, request) => {
      if (request.type === 'package') {
        await disk;
        return { type: 'ack', kind: 'audio', sequence: 0 };
      }
      return { type: 'ready' };
    },
  );
  const report = vi.fn();
  const close = receiveRecordingChannel(
    channel as unknown as RTCDataChannel,
    'guest',
    { receiveRecording },
    report,
  );
  channel.message(JSON.stringify({ type: 'auth', token: 'a'.repeat(64) }));
  await tick();
  const packet = new Uint8Array(RECORDING_CHUNK_SIZE + 7);
  channel.message(JSON.stringify({ type: 'package', bytes: packet.length }));
  channel.message(packet.slice(0, RECORDING_CHUNK_SIZE).buffer);
  expect(receiveRecording).toHaveBeenCalledTimes(1);
  channel.message(packet.slice(RECORDING_CHUNK_SIZE).buffer);
  expect(receiveRecording).toHaveBeenCalledWith('guest', 'a'.repeat(64), {
    type: 'package',
    bytes: packet.buffer,
  });
  expect(channel.sent.some((reply) => reply.type === 'ack')).toBe(false);
  persist();
  await tick();
  expect(channel.sent.at(-1)).toMatchObject({ type: 'ack' });
  channel.message(JSON.stringify({ type: 'auth', token: 'a'.repeat(64) }));
  await tick();
  expect(channel.sent.at(-1)).toMatchObject({ type: 'ready' });
  expect(report).not.toHaveBeenCalled();
  close();
});
it.each([
  'unauthenticated',
  'oversized package',
  'oversized fragment',
  'concurrent command',
])('rejects %s without persisting a package', async (mode) => {
  const channel = new Channel();
  const receiveRecording = vi.fn<DesktopBridge['receiveRecording']>(
    async () => ({ type: 'ready' }),
  );
  const report = vi.fn();
  receiveRecordingChannel(
    channel as unknown as RTCDataChannel,
    'guest',
    { receiveRecording },
    report,
  );
  if (mode !== 'unauthenticated') {
    channel.message(JSON.stringify({ type: 'auth', token: 'b'.repeat(64) }));
    await tick();
  }
  if (mode === 'oversized package')
    channel.message(
      JSON.stringify({ type: 'package', bytes: RECORDING_PACKET_LIMIT + 1 }),
    );
  else if (mode === 'unauthenticated') channel.message(new ArrayBuffer(10));
  else {
    channel.message(
      JSON.stringify({ type: 'package', bytes: RECORDING_CHUNK_SIZE + 10 }),
    );
    channel.message(
      mode === 'oversized fragment'
        ? new ArrayBuffer(RECORDING_CHUNK_SIZE + 1)
        : JSON.stringify({ type: 'status' }),
    );
  }
  expect(channel.readyState).toBe('closed');
  expect(report).toHaveBeenCalledOnce();
  expect(
    receiveRecording.mock.calls.some(
      ([, , request]) => request.type === 'package',
    ),
  ).toBe(false);
});
