import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function fixture(rate = 48000) {
  let Processor: new () => {
    port: { onmessage: (event: { data: ArrayBuffer | string }) => void };
    process: (inputs: unknown[], outputs: Float32Array[][]) => boolean;
  };
  class Base {
    port = {
      onmessage: (event: unknown) => {
        void event;
      },
    };
  }
  const source = ts.transpileModule(
    readFileSync('packages/rtc/src/playback.worklet.ts', 'utf8'),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    },
  ).outputText;
  vm.runInNewContext(source, {
    exports: {},
    AudioWorkletProcessor: Base,
    registerProcessor: (_name: string, constructor: typeof Processor) =>
      (Processor = constructor),
    sampleRate: rate,
    ArrayBuffer,
    Float32Array,
    DataView,
    Math,
  });
  const node = new Processor!();
  let sequence = 0;
  const send = () => {
    const packet = new ArrayBuffer(640),
      view = new DataView(packet);
    for (let i = 0; i < 320; i++)
      view.setInt16(
        i * 2,
        Math.round(
          0.2 * 32767 * Math.sin(2 * Math.PI * 440 * (sequence++ / 16000)),
        ),
        true,
      );
    node.port.onmessage({ data: packet });
  };
  return { node, send };
}
it('plays continuous speech through bounded packet jitter, then recovers from an outage without an unbounded catch-up queue', () => {
  const { node, send } = fixture();
  let zeroBlocks = 0,
    blocks = 0,
    peak = 0;
  // 12 seconds of audio, alternating packet bursts up to 80 ms apart.
  for (let block = 0; block < 4500; block++) {
    const now = (block * 128) / 48;
    if (block === 0) for (let n = 0; n < 6; n++) send();
    if (block > 0 && block % 30 === 0) for (let n = 0; n < 4; n++) send();
    const output = new Float32Array(128);
    node.process([], [[output]]);
    if (now > 500) {
      blocks++;
      if (Math.max(...output.map(Math.abs)) < 0.0001) zeroBlocks++;
    }
    peak = Math.max(peak, ...output.map(Math.abs));
  }
  expect(peak).toBeGreaterThan(0.19);
  expect(zeroBlocks / blocks).toBeLessThan(0.01);
  // Simulate a 2-second network outage, then a large TCP catch-up burst.
  for (let n = 0; n < 750; n++) node.process([], [[new Float32Array(128)]]);
  for (let n = 0; n < 100; n++) send();
  let recovered = 0;
  for (let n = 0; n < 100; n++) {
    const output = new Float32Array(128);
    node.process([], [[output]]);
    recovered = Math.max(recovered, ...output.map(Math.abs));
  }
  expect(recovered).toBeGreaterThan(0.1);
  node.port.onmessage({ data: 'stop' });
  expect(node.process([], [[new Float32Array(128)]])).toBe(false);
}, 30000);
