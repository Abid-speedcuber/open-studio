import type { DesktopBridge } from '../../platform/src/index';
import {
  RECORDING_CHUNK_SIZE,
  RECORDING_PACKET_LIMIT,
  type RecordingRequest,
} from '../../protocol/src/recording';

/** Reassembles one bounded package; only a durable native disk write produces ACK. */
export function receiveRecordingChannel(
  channel: RTCDataChannel,
  peer: string,
  bridge: Pick<DesktopBridge, 'receiveRecording'>,
  reportError: (error: unknown) => void,
) {
  let closed = false,
    processing = false,
    token = '';
  let packet: Uint8Array<ArrayBuffer> | undefined,
    offset = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    packet = undefined;
    channel.removeEventListener('message', message);
    channel.removeEventListener('close', close);
    if (channel.readyState !== 'closed') channel.close();
  };
  const fail = (value: unknown) => {
    if (closed) return;
    const error =
      value instanceof Error ? value : new Error('Recording transfer rejected');
    if (channel.readyState === 'open')
      channel.send(
        JSON.stringify({ type: 'error', message: error.message.slice(0, 200) }),
      );
    reportError(error);
    close();
  };
  const native = async (request: RecordingRequest) => {
    processing = true;
    try {
      const reply = await bridge.receiveRecording(peer, token, request);
      if (!closed && channel.readyState === 'open')
        channel.send(JSON.stringify(reply));
    } catch (error) {
      fail(error);
    } finally {
      processing = false;
    }
  };
  function message(event: MessageEvent) {
    if (closed) return;
    try {
      if (processing)
        throw new Error('Only one recording package may be in flight');
      if (typeof event.data === 'string') {
        if (event.data.length > 1024 || packet)
          throw new Error('Invalid recording control message');
        const control = JSON.parse(event.data);
        if (control.type === 'auth') {
          if (
            typeof control.token !== 'string' ||
            !/^[a-f0-9]{64}$/.test(control.token)
          )
            throw new Error('Authenticate the recording connection first');
          token = control.token;
          void native({ type: 'auth' });
          return;
        }
        if (!token)
          throw new Error('Authenticate the recording connection first');
        if (control.type === 'status') {
          void native({ type: 'status' });
          return;
        }
        if (control.type === 'done' && typeof control.takeId === 'string') {
          void native({ type: 'done', takeId: control.takeId });
          return;
        }
        if (
          control.type !== 'package' ||
          !Number.isSafeInteger(control.bytes) ||
          control.bytes < 5 ||
          control.bytes > RECORDING_PACKET_LIMIT
        )
          throw new Error('Invalid recording package size');
        packet = new Uint8Array(control.bytes);
        offset = 0;
        timer = setTimeout(
          () => fail(new Error('Recording package transfer timed out')),
          30000,
        );
        channel.send(JSON.stringify({ type: 'package-ready' }));
      } else {
        if (
          !token ||
          !packet ||
          !(event.data instanceof ArrayBuffer) ||
          event.data.byteLength < 1 ||
          event.data.byteLength > RECORDING_CHUNK_SIZE ||
          offset + event.data.byteLength > packet.length
        )
          throw new Error('Invalid recording fragment');
        packet.set(new Uint8Array(event.data), offset);
        offset += event.data.byteLength;
        clearTimeout(timer);
        if (offset === packet.length) {
          const bytes = packet.buffer;
          packet = undefined;
          void native({ type: 'package', bytes });
        } else
          timer = setTimeout(
            () => fail(new Error('Recording package transfer timed out')),
            30000,
          );
      }
    } catch (error) {
      fail(error);
    }
  }
  channel.binaryType = 'arraybuffer';
  channel.addEventListener('message', message);
  channel.addEventListener('close', close);
  return close;
}
