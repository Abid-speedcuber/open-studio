import { it, expect, vi, afterEach } from 'vitest';
import { defaultVoice } from '../packages/audio/src/settings';
const mock = vi.hoisted(() => ({
  process: vi.fn(),
  destroy: vi.fn(),
  load: vi.fn(),
}));
vi.mock('@shiguredo/rnnoise-wasm', () => ({ Rnnoise: { load: mock.load } }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.clearAllMocks();
});
it('adapts 128-sample render quanta to 480-sample RNNoise frames with correct PCM scaling and cleanup', async () => {
  mock.load.mockResolvedValue({
    frameSize: 480,
    createDenoiseState: () => ({
      processFrame: mock.process,
      destroy: mock.destroy,
    }),
  });
  const post = vi.fn(),
    close = vi.fn();
  class Base {
    port = {
      postMessage: post,
      close,
      onmessage: undefined as ((event: { data: unknown }) => void) | undefined,
    };
  }
  let create:
    | (new () => Base & {
        process: (input: Float32Array[][], output: Float32Array[][]) => boolean;
      })
    | undefined;
  vi.stubGlobal('sampleRate', 48000);
  vi.stubGlobal('AudioWorkletProcessor', Base);
  vi.stubGlobal('registerProcessor', (_name: string, ctor: typeof create) => {
    create = ctor;
  });
  await import('../packages/audio/src/voice.worklet');
  const node = new create!();
  node.port.onmessage!({
    data: {
      type: 'configure',
      id: 1,
      settings: {
        ...defaultVoice,
        expander: false,
        compressor: false,
        limiter: false,
        gainDb: 0,
      },
    },
  });
  await vi.waitFor(() =>
    expect(post).toHaveBeenCalledWith({
      type: 'configured',
      id: 1,
      denoise: 'rnnoise',
    }),
  );
  const outputs: number[] = [];
  for (let n = 0; n < 20; n++) {
    const input = new Float32Array(128).fill(0.25),
      output = new Float32Array(128);
    node.process([[input]], [[output]]);
    outputs.push(...output);
  }
  expect(mock.process).toHaveBeenCalled();
  expect(mock.process.mock.calls[0][0][0]).toBe(8192);
  expect(outputs.slice(0, 720).every((x) => x === 0)).toBe(true);
  expect(outputs.slice(720).every((x) => Math.abs(x - 0.25) < 1e-6)).toBe(true);
  node.port.onmessage!({ data: { type: 'destroy' } });
  expect(mock.destroy).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(
    node.process([[new Float32Array(128)]], [[new Float32Array(128)]]),
  ).toBe(false);
});
