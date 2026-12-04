import type { Plugin } from 'vite';
/** Upstream's web/worker guard excludes AudioWorklet despite using compatible WASM APIs. */
export function rnnoiseWorkletCompatibility(): Plugin {
  return {
    name: 'rnnoise-audioworklet-environment',
    transform(code, id) {
      if (
        !id
          .replaceAll('\\', '/')
          .endsWith('/@shiguredo/rnnoise-wasm/dist/rnnoise.js')
      )
        return;
      const guard =
        'typeof window == "object" || typeof WorkerGlobalScope < "u"';
      if (!code.includes(guard))
        throw new Error(
          'RNNoise environment guard changed; review the AudioWorklet patch',
        );
      return {
        code: code.replace(
          guard,
          guard + ' || typeof registerProcessor === "function"',
        ),
        map: null,
      };
    },
  };
}
