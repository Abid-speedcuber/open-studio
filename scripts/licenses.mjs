import { readFileSync, writeFileSync } from 'node:fs';
import { runtimeNotices } from './runtime-notices.ts';
import { format } from 'prettier';
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const allowed =
  /^(MIT|ISC|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|0BSD|CC0-1\.0|Unlicense|BlueOak-1\.0\.0|Python-2\.0|CC-BY-4\.0|\(MIT OR Apache-2\.0\)|\(Apache-2\.0 OR MIT\)|\(MIT AND Zlib\))$/;
const rows = [],
  problems = [];
const reviewedTooling = (name, license, p) =>
  p.dev &&
  (((name === 'lightningcss' || name.startsWith('lightningcss-')) &&
    license === 'MPL-2.0') ||
    (name.startsWith('@img/sharp-') &&
      [
        'LGPL-3.0-or-later',
        'Apache-2.0 AND LGPL-3.0-or-later AND MIT',
        'Apache-2.0 AND LGPL-3.0-or-later',
      ].includes(license)));
for (const [path, p] of Object.entries(lock.packages)) {
  if (!path.includes('node_modules/') || p.link) continue;
  const name = path.split('node_modules/').at(-1);
  const license = p.license || 'UNKNOWN';
  rows.push(
    `| ${name} | ${p.version} | ${license.replaceAll('|', '/')} | ${p.dev ? 'development' : 'runtime'} |`,
  );
  if (
    !allowed.test(license) &&
    license !== 'MIT OR Apache-2.0' &&
    !reviewedTooling(name, license, p)
  )
    problems.push(`${name}@${p.version}: ${license}`);
}
const output = `# Third-party dependency inventory\n\nGenerated from package-lock.json. Exact versions, including optional platform packages, are included. This inventory does not replace licenses distributed with installed packages. The application bundles @shiguredo/rnnoise-wasm 2025.1.5 (Apache-2.0 wrapper) and its RNNoise WASM/default model (BSD-3-Clause, upstream revision 70f1d256acd4b34a572f999a05c87bf00b67730d). A documented build-time environment-guard patch permits AudioWorklet execution; preserve the notices below. No third-party fonts or media are bundled. Reviewed tooling exceptions: Lightning CSS is MPL-2.0; sharp/libvips platform binaries include LGPL-3.0-or-later. They are development dependencies of Vite/Wrangler, not libraries imported by the static application. The project does not vendor or redistribute these binaries. Anyone distributing a development-toolchain image must preserve the upstream licenses, corresponding source/relinking rights and notices applicable to those binaries. Keep this distinction in release audits. Packaged desktop builds also include the official Electron/Chromium runtime and its codec libraries. Preserve its LICENSE and LICENSES.chromium.html in addition to this original project MIT license and ws license. The runtime package MIT declaration does not replace bundled third-party notices. Desktop packages include a separate minimal FFmpeg CLI (LGPL-2.1-or-later), with its exact source archive, license, compiler metadata and configure/build instructions under vendor/ffmpeg. This executable is not linked into the original MIT application. The 0.4 FFmpeg utility statically includes OpenH264 2.7.0 (BSD-2-Clause) for H.264 export; its source archive, license and build metadata are included under vendor/ffmpeg alongside the FFmpeg source. OpenH264 is built from source rather than using Cisco-distributed prebuilt binaries; preserve its terms and notices. ngrok is downloaded privately by the host from its vendor and is not redistributed with the app. Toolchain binaries may contain additional bundled notices; inspect upstream notices before redistributing them.\n\n| Package | Version | Declared license | Scope |\n| --- | --- | --- | --- |\n${rows.sort().join('\n')}\n\nReview required: ${problems.length ? problems.join('; ') : 'none under the declared-license allowlist'}.\n`;
writeFileSync(
  'THIRD_PARTY_NOTICES.md',
  await format(output + '\n' + runtimeNotices(), { parser: 'markdown' }),
);
console.log(
  `Inventoried ${rows.length} dependency entries; ${problems.length} require review.`,
);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
