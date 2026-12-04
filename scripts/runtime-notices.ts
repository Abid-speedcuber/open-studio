import { readFileSync } from 'node:fs';
/** Exact notices shipped beside both static guest assets and the portable desktop app. */
export function runtimeNotices() {
  let result = '# Application library licenses\n';
  for (const name of [
    'react',
    'react-dom',
    'scheduler',
    'lucide-react',
    'ws',
    '@shiguredo/rnnoise-wasm',
  ]) {
    let found = false;
    for (const filename of ['LICENSE', 'LICENSE.md', 'LICENSE.txt']) {
      try {
        result += `\n## ${name}\n\n${readFileSync(`node_modules/${name}/${filename}`, 'utf8').trim()}\n`;
        found = true;
        break;
      } catch {
        /* Try conventional upstream notice names. */
      }
    }
    if (!found) throw new Error(`Runtime license missing: ${name}`);
  }
  result +=
    '\n## Embedded RNNoise WASM and default model (BSD-3-Clause)\n\n' +
    readFileSync('docs/licenses/RNNoise-COPYING.txt', 'utf8');
  result +=
    '\nRNNoise wrapper 2025.1.5: Copyright 2021-2025 Takeru Ohta and Shiguredo Inc. (Apache-2.0).\nBuild modification: Open Studio adds AudioWorklet to the generated module environment guard. DSP/model code is unchanged.\n';
  return result;
}
