import { it, expect, vi, afterEach } from 'vitest';
import { IncomingRecorder } from '../packages/recording/src/incoming';
import type { DesktopBridge } from '../packages/platform/src/index';
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function fixture(failStart = false, kind = 'audio') {
  const encoders: FakeRecorder[] = [];
  class FakeRecorder {
    static isTypeSupported() {
      return true;
    }
    state = 'inactive';
    onstop?: () => void;
    ondataavailable?: (event: { data: Blob }) => void;
    constructor() {
      encoders.push(this);
    }
    start() {
      if (failStart) throw new Error('Encoder start failure');
      this.state = 'recording';
    }
    requestData() {
      this.emit();
    }
    emit(size = 3) {
      this.ondataavailable?.({ data: new Blob([new Uint8Array(size)]) });
    }
    pause() {
      this.state = 'paused';
    }
    resume() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.emit();
      this.onstop?.();
    }
  }
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('MediaStream', class {});
  const bridge = {
    writeSegment: vi.fn(async () => ({ bytes: 3, segments: 1 })),
    failRecording: vi.fn(async () => {}),
    recordEvent: vi.fn(async () => {}),
    finishRecording: vi.fn(async () => ({
      state: 'saved',
      bytes: 3,
      segments: 1,
    })),
  };
  const clone = { kind, readyState: 'live', enabled: true, stop: vi.fn() };
  const track = {
    kind,
    readyState: 'live',
    enabled: true,
    clone: vi.fn(() => clone),
  };
  const report = vi.fn();
  const recorder = new IncomingRecorder(
    bridge as unknown as DesktopBridge,
    'session',
    [
      {
        participantId: 'peer',
        stream: {
          getTracks: () => [track],
        } as unknown as MediaStream,
      },
    ],
    report,
    vi.fn(),
  );
  return { recorder, bridge, encoders, report, track, clone };
}
it('settles finalization after an encoder start failure instead of hanging', async () => {
  const { recorder, bridge } = fixture(true);
  recorder.start();
  expect(recorder.state).toBe('error');
  await recorder.stop();
  expect(bridge.finishRecording).toHaveBeenCalledOnce();
  expect(bridge.finishRecording).toHaveBeenCalledWith('Encoder start failure');
});
it('keeps one encoder alive across twenty seconds and emits ordered continuous fragments', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const { recorder, bridge, encoders, report } = fixture();
  recorder.start();
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(1000);
    encoders[0].emit();
  }
  await recorder.stop();
  expect(report).toHaveBeenLastCalledWith(
    expect.objectContaining({ state: 'Saved to the host folder' }),
  );
  expect(encoders).toHaveLength(1);
  const calls = bridge.writeSegment.mock.calls as unknown as [
    { sequence: number; container: string },
  ][];
  expect(calls.map((c) => c[0].sequence)).toEqual(
    Array.from({ length: 21 }, (_, i) => i),
  );
  expect(calls.every((c) => c[0].container === 'webm-stream')).toBe(true);
  expect(bridge.failRecording).not.toHaveBeenCalled();
});
it('pauses and resumes the same encoder, retaining sequence and excluding pause time', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const { recorder, bridge, encoders } = fixture();
  recorder.start();
  await vi.advanceTimersByTimeAsync(1000);
  await recorder.pause();
  const paused = recorder.timeMs();
  await vi.advanceTimersByTimeAsync(2000);
  expect(recorder.timeMs()).toBe(paused);
  await recorder.resume();
  await vi.advanceTimersByTimeAsync(1000);
  await recorder.stop();
  expect(encoders).toHaveLength(1);
  const calls = bridge.writeSegment.mock.calls as unknown as [
    { sequence: number; startMs: number; endMs: number },
  ][];
  expect(calls.map((c) => c[0].sequence)).toEqual([0, 1]);
  expect(calls[1][0].startMs).toBeCloseTo(1000, 0);
  expect(calls[1][0].endMs).toBeCloseTo(2000, 0);
  expect(recorder.state).toBe('saved');
});
it('external microphone failure preserves final media and marks the take incomplete', async () => {
  const { recorder, bridge } = fixture();
  recorder.start();
  await recorder.abort(new Error('Host microphone disconnected'));
  expect(bridge.writeSegment).toHaveBeenCalledOnce();
  expect(bridge.finishRecording).toHaveBeenCalledWith(
    expect.stringContaining('Host microphone disconnected'),
  );
  expect(bridge.finishRecording).toHaveBeenCalledOnce();
  expect(recorder.state).toBe('error');
});
it('marks an oversized encoder package incomplete instead of dropping it silently', async () => {
  const { recorder, bridge, encoders } = fixture();
  recorder.start();
  encoders[0].emit(8 * 1024 * 1024 + 1);
  await recorder.stop();
  expect(bridge.finishRecording).toHaveBeenCalledWith(
    expect.stringContaining('cannot keep up'),
  );
  expect(recorder.state).toBe('error');
});

it('isolates camera recording from call adaptation and immediately mirrors camera mute', async () => {
  const { recorder, track, clone } = fixture(false, 'video');
  recorder.start();
  expect(track.clone).toHaveBeenCalledOnce();
  recorder.setVideoEnabled(false);
  expect(clone.enabled).toBe(false);
  recorder.setVideoEnabled(true);
  expect(clone.enabled).toBe(true);
  await recorder.stop();
  expect(clone.stop).toHaveBeenCalledOnce();
});

it('allows finalization to be retried after a transient native save failure without restarting capture', async () => {
  const { recorder, bridge, encoders, report } = fixture();
  recorder.start();
  bridge.finishRecording.mockRejectedValueOnce(
    new Error('Disk temporarily unavailable'),
  );
  await expect(recorder.stop()).rejects.toThrow('Disk temporarily unavailable');
  expect(recorder.saveFailed).toBe(true);
  expect(report).toHaveBeenLastCalledWith(
    expect.objectContaining({ state: 'Saving failed; retry' }),
  );
  const writes = bridge.writeSegment.mock.calls.length;
  await recorder.stop();
  expect(recorder.saveFailed).toBe(false);
  expect(recorder.state).toBe('saved');
  expect(encoders).toHaveLength(1);
  expect(bridge.writeSegment.mock.calls).toHaveLength(writes);
});
