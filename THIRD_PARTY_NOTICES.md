# Third-party dependency inventory

Generated from package-lock.json. Exact versions, including optional platform packages, are included. This inventory does not replace licenses distributed with installed packages. The application bundles @shiguredo/rnnoise-wasm 2025.1.5 (Apache-2.0 wrapper) and its RNNoise WASM/default model (BSD-3-Clause, upstream revision 70f1d256acd4b34a572f999a05c87bf00b67730d). A documented build-time environment-guard patch permits AudioWorklet execution; preserve the notices below. No third-party fonts or media are bundled. Reviewed tooling exceptions: Lightning CSS is MPL-2.0; sharp/libvips platform binaries include LGPL-3.0-or-later. They are development dependencies of Vite/Wrangler, not libraries imported by the static application. The project does not vendor or redistribute these binaries. Anyone distributing a development-toolchain image must preserve the upstream licenses, corresponding source/relinking rights and notices applicable to those binaries. Keep this distinction in release audits. Packaged desktop builds also include the official Electron/Chromium runtime and its codec libraries. Preserve its LICENSE and LICENSES.chromium.html in addition to this original project MIT license and ws license. The runtime package MIT declaration does not replace bundled third-party notices. Desktop packages include a separate minimal FFmpeg CLI (LGPL-2.1-or-later), with its exact source archive, license, compiler metadata and configure/build instructions under vendor/ffmpeg. This executable is not linked into the original MIT application. The 0.4 FFmpeg utility statically includes OpenH264 2.7.0 (BSD-2-Clause) for H.264 export; its source archive, license and build metadata are included under vendor/ffmpeg alongside the FFmpeg source. OpenH264 is built from source rather than using Cisco-distributed prebuilt binaries; preserve its terms and notices. ngrok is downloaded privately by the host from its vendor and is not redistributed with the app. Toolchain binaries may contain additional bundled notices; inspect upstream notices before redistributing them.

| Package                               | Version           | Declared license                         | Scope       |
| ------------------------------------- | ----------------- | ---------------------------------------- | ----------- |
| @babel/code-frame                     | 7.29.17           | MIT                                      | development |
| @babel/compat-data                    | 7.29.17           | MIT                                      | development |
| @babel/core                           | 7.29.17           | MIT                                      | development |
| @babel/generator                      | 7.29.17           | MIT                                      | development |
| @babel/helper-compilation-targets     | 7.29.17           | MIT                                      | development |
| @babel/helper-globals                 | 7.29.17           | MIT                                      | development |
| @babel/helper-module-imports          | 7.29.17           | MIT                                      | development |
| @babel/helper-module-transforms       | 7.29.17           | MIT                                      | development |
| @babel/helper-string-parser           | 7.29.17           | MIT                                      | development |
| @babel/helper-validator-identifier    | 7.29.17           | MIT                                      | development |
| @babel/helper-validator-option        | 7.29.17           | MIT                                      | development |
| @babel/helpers                        | 7.29.17           | MIT                                      | development |
| @babel/parser                         | 7.29.17           | MIT                                      | development |
| @babel/template                       | 7.29.17           | MIT                                      | development |
| @babel/traverse                       | 7.29.17           | MIT                                      | development |
| @babel/types                          | 7.29.17           | MIT                                      | development |
| @cacheable/memory                     | 2.2.0             | MIT                                      | development |
| @cacheable/utils                      | 2.5.0             | MIT                                      | development |
| @cloudflare/kv-asset-handler          | 0.5.1             | MIT OR Apache-2.0                        | development |
| @cloudflare/unenv-preset              | 2.16.2            | MIT OR Apache-2.0                        | development |
| @cloudflare/workerd-darwin-64         | 1.20261129.1      | Apache-2.0                               | development |
| @cloudflare/workerd-darwin-arm64      | 1.20261129.1      | Apache-2.0                               | development |
| @cloudflare/workerd-linux-64          | 1.20261129.1      | Apache-2.0                               | development |
| @cloudflare/workerd-linux-arm64       | 1.20261129.1      | Apache-2.0                               | development |
| @cloudflare/workerd-windows-64        | 1.20261129.1      | Apache-2.0                               | development |
| @cloudflare/workers-types             | 5.20261201.1      | MIT OR Apache-2.0                        | development |
| @cloudflare/workers-utils             | 0.60.0            | MIT OR Apache-2.0                        | development |
| @cspotcode/source-map-support         | 0.8.1             | MIT                                      | development |
| @electron-internal/extract-zip        | 1.0.11            | MIT                                      | development |
| @electron/get                         | 5.0.0             | MIT                                      | development |
| @emnapi/runtime                       | 1.11.3            | MIT                                      | development |
| @esbuild/aix-ppc64                    | 0.28.2            | MIT                                      | development |
| @esbuild/android-arm                  | 0.28.2            | MIT                                      | development |
| @esbuild/android-arm64                | 0.28.2            | MIT                                      | development |
| @esbuild/android-x64                  | 0.28.2            | MIT                                      | development |
| @esbuild/darwin-arm64                 | 0.28.2            | MIT                                      | development |
| @esbuild/darwin-x64                   | 0.28.2            | MIT                                      | development |
| @esbuild/freebsd-arm64                | 0.28.2            | MIT                                      | development |
| @esbuild/freebsd-x64                  | 0.28.2            | MIT                                      | development |
| @esbuild/linux-arm                    | 0.28.2            | MIT                                      | development |
| @esbuild/linux-arm64                  | 0.28.2            | MIT                                      | development |
| @esbuild/linux-ia32                   | 0.28.2            | MIT                                      | development |
| @esbuild/linux-loong64                | 0.28.2            | MIT                                      | development |
| @esbuild/linux-mips64el               | 0.28.2            | MIT                                      | development |
| @esbuild/linux-ppc64                  | 0.28.2            | MIT                                      | development |
| @esbuild/linux-riscv64                | 0.28.2            | MIT                                      | development |
| @esbuild/linux-s390x                  | 0.28.2            | MIT                                      | development |
| @esbuild/linux-x64                    | 0.28.2            | MIT                                      | development |
| @esbuild/netbsd-arm64                 | 0.28.2            | MIT                                      | development |
| @esbuild/netbsd-x64                   | 0.28.2            | MIT                                      | development |
| @esbuild/openbsd-arm64                | 0.28.2            | MIT                                      | development |
| @esbuild/openbsd-x64                  | 0.28.2            | MIT                                      | development |
| @esbuild/openharmony-arm64            | 0.28.2            | MIT                                      | development |
| @esbuild/sunos-x64                    | 0.28.2            | MIT                                      | development |
| @esbuild/win32-arm64                  | 0.28.2            | MIT                                      | development |
| @esbuild/win32-ia32                   | 0.28.2            | MIT                                      | development |
| @esbuild/win32-x64                    | 0.28.2            | MIT                                      | development |
| @eslint-community/eslint-utils        | 4.10.1            | MIT                                      | development |
| @eslint-community/regexpp             | 4.12.4            | MIT                                      | development |
| @eslint/config-array                  | 0.23.7            | Apache-2.0                               | development |
| @eslint/config-helpers                | 0.7.0             | Apache-2.0                               | development |
| @eslint/core                          | 1.2.1             | Apache-2.0                               | development |
| @eslint/js                            | 10.0.1            | MIT                                      | development |
| @eslint/object-schema                 | 3.0.5             | Apache-2.0                               | development |
| @eslint/plugin-kit                    | 0.7.3             | Apache-2.0                               | development |
| @humanfs/core                         | 0.19.2            | Apache-2.0                               | development |
| @humanfs/node                         | 0.16.8            | Apache-2.0                               | development |
| @humanfs/types                        | 0.15.0            | Apache-2.0                               | development |
| @humanwhocodes/module-importer        | 1.0.1             | Apache-2.0                               | development |
| @humanwhocodes/retry                  | 0.4.3             | Apache-2.0                               | development |
| @img/colour                           | 1.1.0             | MIT                                      | development |
| @img/sharp-darwin-arm64               | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-darwin-x64                 | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-freebsd-wasm32             | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-libvips-darwin-arm64       | 1.3.4             | LGPL-3.0-or-later                        | development |
| @img/sharp-libvips-darwin-x64         | 1.3.4             | LGPL-3.0-or-later                        | development |
| @img/sharp-libvips-linux-arm          | 1.3.4             | LGPL-3.0-or-later                        | development |
| @img/sharp-libvips-linux-arm64        | 1.3.4             | LGPL-3.0-or-later                        | development |
| @img/sharp-libvips-linux-ppc64        | 1.3.4             | LGPL-3.0-or-later                        | development |
| @img/sharp-libvips-linux-riscv64      | 1.3.4             | LGPL-3.0-or-later                        | development |
| @img/sharp-libvips-linux-s390x        | 1.3.4             | LGPL-3.0-or-later                        | development |
| @img/sharp-libvips-linux-x64          | 1.3.4             | LGPL-3.0-or-later                        | development |
| @img/sharp-libvips-linuxmusl-arm64    | 1.3.4             | LGPL-3.0-or-later                        | development |
| @img/sharp-libvips-linuxmusl-x64      | 1.3.4             | LGPL-3.0-or-later                        | development |
| @img/sharp-linux-arm                  | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-linux-arm64                | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-linux-ppc64                | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-linux-riscv64              | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-linux-s390x                | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-linux-x64                  | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-linuxmusl-arm64            | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-linuxmusl-x64              | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-wasm32                     | 0.35.5            | Apache-2.0 AND LGPL-3.0-or-later AND MIT | development |
| @img/sharp-webcontainers-wasm32       | 0.35.5            | Apache-2.0                               | development |
| @img/sharp-win32-arm64                | 0.35.5            | Apache-2.0 AND LGPL-3.0-or-later         | development |
| @img/sharp-win32-ia32                 | 0.35.5            | Apache-2.0 AND LGPL-3.0-or-later         | development |
| @img/sharp-win32-x64                  | 0.35.5            | Apache-2.0 AND LGPL-3.0-or-later         | development |
| @isaacs/nonrecursive-glob-match       | 1.1.0             | BlueOak-1.0.0                            | development |
| @jridgewell/gen-mapping               | 0.3.13            | MIT                                      | development |
| @jridgewell/remapping                 | 2.3.5             | MIT                                      | development |
| @jridgewell/resolve-uri               | 3.1.3             | MIT                                      | development |
| @jridgewell/sourcemap-codec           | 1.6.0             | MIT                                      | development |
| @jridgewell/trace-mapping             | 0.3.31            | MIT                                      | development |
| @jridgewell/trace-mapping             | 0.3.9             | MIT                                      | development |
| @keyv/bigmap                          | 1.3.1             | MIT                                      | development |
| @keyv/serialize                       | 1.1.1             | MIT                                      | development |
| @oxc-project/types                    | 0.160.0           | MIT                                      | development |
| @playwright/test                      | 1.65.2            | Apache-2.0                               | development |
| @poppinss/colors                      | 4.1.6             | MIT                                      | development |
| @poppinss/dumper                      | 0.6.5             | MIT                                      | development |
| @poppinss/exception                   | 1.2.3             | MIT                                      | development |
| @rolldown/binding-android-arm-eabi    | 1.3.4             | MIT                                      | development |
| @rolldown/binding-android-arm64       | 1.3.4             | MIT                                      | development |
| @rolldown/binding-darwin-arm64        | 1.3.4             | MIT                                      | development |
| @rolldown/binding-darwin-x64          | 1.3.4             | MIT                                      | development |
| @rolldown/binding-freebsd-x64         | 1.3.4             | MIT                                      | development |
| @rolldown/binding-linux-arm-gnueabihf | 1.3.4             | MIT                                      | development |
| @rolldown/binding-linux-arm64-gnu     | 1.3.4             | MIT                                      | development |
| @rolldown/binding-linux-arm64-musl    | 1.3.4             | MIT                                      | development |
| @rolldown/binding-linux-ppc64-gnu     | 1.3.4             | MIT                                      | development |
| @rolldown/binding-linux-s390x-gnu     | 1.3.4             | MIT                                      | development |
| @rolldown/binding-linux-x64-gnu       | 1.3.4             | MIT                                      | development |
| @rolldown/binding-linux-x64-musl      | 1.3.4             | MIT                                      | development |
| @rolldown/binding-openharmony-arm64   | 1.3.4             | MIT                                      | development |
| @rolldown/binding-wasm32-wasi         | 1.3.4             | MIT                                      | development |
| @rolldown/binding-win32-arm64-msvc    | 1.3.4             | MIT                                      | development |
| @rolldown/binding-win32-x64-msvc      | 1.3.4             | MIT                                      | development |
| @rolldown/pluginutils                 | 1.1.1             | MIT                                      | development |
| @shiguredo/rnnoise-wasm               | 2025.1.5          | Apache-2.0                               | runtime     |
| @sindresorhus/is                      | 7.2.0             | MIT                                      | development |
| @speed-highlight/core                 | 1.2.24            | CC0-1.0                                  | development |
| @types/chai                           | 5.2.3             | MIT                                      | development |
| @types/deep-eql                       | 4.0.2             | MIT                                      | development |
| @types/esrecurse                      | 4.3.1             | MIT                                      | development |
| @types/estree                         | 1.0.11            | MIT                                      | development |
| @types/json-schema                    | 7.0.15            | MIT                                      | development |
| @types/node                           | 18.19.130         | MIT                                      | development |
| @types/node                           | 24.19.4           | MIT                                      | development |
| @types/node                           | 26.6.11           | MIT                                      | development |
| @types/node-fetch                     | 2.6.13            | MIT                                      | development |
| @types/react                          | 19.3.3            | MIT                                      | runtime     |
| @types/react-dom                      | 19.3.0            | MIT                                      | development |
| @types/ws                             | 8.18.2            | MIT                                      | development |
| @types/yargs                          | 17.0.24           | MIT                                      | development |
| @types/yargs-parser                   | 21.0.3            | MIT                                      | development |
| @typescript-eslint/eslint-plugin      | 8.74.0            | MIT                                      | development |
| @typescript-eslint/parser             | 8.74.0            | MIT                                      | development |
| @typescript-eslint/project-service    | 8.74.0            | MIT                                      | development |
| @typescript-eslint/scope-manager      | 8.74.0            | MIT                                      | development |
| @typescript-eslint/tsconfig-utils     | 8.74.0            | MIT                                      | development |
| @typescript-eslint/type-utils         | 8.74.0            | MIT                                      | development |
| @typescript-eslint/types              | 8.74.0            | MIT                                      | development |
| @typescript-eslint/typescript-estree  | 8.74.0            | MIT                                      | development |
| @typescript-eslint/utils              | 8.74.0            | MIT                                      | development |
| @typescript-eslint/visitor-keys       | 8.74.0            | MIT                                      | development |
| @vitest/mocker                        | 5.1.2             | MIT                                      | development |
| @vitest/spy                           | 5.1.2             | MIT                                      | development |
| abort-controller                      | 3.0.0             | MIT                                      | development |
| acorn                                 | 8.19.0            | MIT                                      | development |
| acorn-jsx                             | 5.3.2             | MIT                                      | development |
| agentkeepalive                        | 4.6.0             | MIT                                      | development |
| ajv                                   | 6.15.0            | MIT                                      | development |
| assertion-error                       | 2.0.1             | MIT                                      | development |
| asynckit                              | 0.4.0             | MIT                                      | development |
| balanced-match                        | 4.0.4             | MIT                                      | development |
| baseline-browser-mapping              | 2.11.41           | Apache-2.0                               | development |
| brace-expansion                       | 5.1.2             | MIT                                      | development |
| browserslist                          | 4.29.6            | MIT                                      | development |
| cacheable                             | 2.5.0             | MIT                                      | development |
| call-bind-apply-helpers               | 1.0.2             | MIT                                      | development |
| caniuse-lite                          | 1.0.30001829      | CC-BY-4.0                                | development |
| chai                                  | 6.3.0             | MIT                                      | development |
| chalk                                 | 5.3.0             | MIT                                      | development |
| cloudflare                            | 5.2.0             | Apache-2.0                               | development |
| combined-stream                       | 1.0.8             | MIT                                      | development |
| convert-source-map                    | 2.0.0             | MIT                                      | development |
| cookie                                | 1.1.1             | MIT                                      | development |
| cross-spawn                           | 7.1.2             | MIT                                      | development |
| csstype                               | 3.2.4             | MIT                                      | runtime     |
| debug                                 | 4.4.3             | MIT                                      | development |
| deep-is                               | 0.1.4             | MIT                                      | development |
| delayed-stream                        | 1.0.0             | MIT                                      | development |
| detect-libc                           | 2.1.2             | Apache-2.0                               | development |
| devtools-protocol                     | 0.0.1182435       | BSD-3-Clause                             | development |
| dotenv                                | 16.3.1            | BSD-2-Clause                             | development |
| dunder-proto                          | 1.0.1             | MIT                                      | development |
| electron                              | 45.6.0            | MIT                                      | development |
| electron-to-chromium                  | 1.5.497           | ISC                                      | development |
| env-paths                             | 3.0.0             | MIT                                      | development |
| error-stack-parser-es                 | 1.0.5             | MIT                                      | development |
| es-define-property                    | 1.0.1             | MIT                                      | development |
| es-errors                             | 1.3.0             | MIT                                      | development |
| es-module-lexer                       | 2.3.2             | MIT                                      | development |
| es-object-atoms                       | 1.1.2             | MIT                                      | development |
| es-set-tostringtag                    | 2.1.0             | MIT                                      | development |
| esbuild                               | 0.28.2            | MIT                                      | development |
| escalade                              | 3.2.0             | MIT                                      | development |
| escape-string-regexp                  | 4.0.0             | MIT                                      | development |
| eslint                                | 10.16.0           | MIT                                      | development |
| eslint-plugin-react-hooks             | 7.1.1             | MIT                                      | development |
| eslint-scope                          | 9.1.2             | BSD-2-Clause                             | development |
| eslint-visitor-keys                   | 3.4.3             | Apache-2.0                               | development |
| eslint-visitor-keys                   | 5.0.1             | Apache-2.0                               | development |
| espree                                | 11.2.0            | BSD-2-Clause                             | development |
| esquery                               | 1.7.0             | BSD-3-Clause                             | development |
| esrecurse                             | 4.3.0             | BSD-2-Clause                             | development |
| estraverse                            | 5.3.0             | BSD-2-Clause                             | development |
| estree-walker                         | 3.0.3             | MIT                                      | development |
| esutils                               | 2.0.3             | BSD-2-Clause                             | development |
| event-target-shim                     | 5.0.1             | MIT                                      | development |
| expect-type                           | 1.4.0             | Apache-2.0                               | development |
| fast-deep-equal                       | 3.1.3             | MIT                                      | development |
| fast-json-stable-stringify            | 2.1.0             | MIT                                      | development |
| fast-levenshtein                      | 2.0.6             | MIT                                      | development |
| fdir                                  | 6.5.0             | MIT                                      | development |
| file-entry-cache                      | 11.1.5            | MIT                                      | development |
| find-up                               | 5.0.0             | MIT                                      | development |
| flat-cache                            | 6.1.23            | MIT                                      | development |
| flatted                               | 3.5.1             | ISC                                      | development |
| form-data                             | 4.0.6             | MIT                                      | development |
| form-data-encoder                     | 1.7.2             | MIT                                      | development |
| formdata-node                         | 4.4.1             | MIT                                      | development |
| fsevents                              | 2.3.3             | MIT                                      | development |
| function-bind                         | 1.1.2             | MIT                                      | development |
| gensync                               | 1.0.0-beta.2      | MIT                                      | development |
| get-intrinsic                         | 1.3.0             | MIT                                      | development |
| get-proto                             | 1.0.1             | MIT                                      | development |
| glob-parent                           | 6.0.2             | ISC                                      | development |
| globals                               | 17.15.0           | MIT                                      | development |
| gopd                                  | 1.2.0             | MIT                                      | development |
| graceful-fs                           | 4.2.12            | BlueOak-1.0.0                            | development |
| has-symbols                           | 1.1.0             | MIT                                      | development |
| has-tostringtag                       | 1.0.2             | MIT                                      | development |
| hashery                               | 1.5.1             | MIT                                      | development |
| hasown                                | 2.0.4             | MIT                                      | development |
| hermes-estree                         | 0.25.1            | MIT                                      | development |
| hermes-parser                         | 0.25.1            | MIT                                      | development |
| hookified                             | 1.15.1            | MIT                                      | development |
| hookified                             | 2.2.0             | MIT                                      | development |
| humanize-ms                           | 1.2.1             | MIT                                      | development |
| ignore                                | 5.3.2             | MIT                                      | development |
| ignore                                | 7.0.17            | MIT                                      | development |
| imurmurhash                           | 0.1.4             | MIT                                      | development |
| is-extglob                            | 2.1.1             | MIT                                      | development |
| is-glob                               | 4.0.3             | MIT                                      | development |
| isexe                                 | 2.0.0             | ISC                                      | development |
| js-tokens                             | 4.0.0             | MIT                                      | development |
| jsesc                                 | 3.1.0             | MIT                                      | development |
| json-schema-traverse                  | 0.4.1             | MIT                                      | development |
| json-stable-stringify-without-jsonify | 1.0.1             | MIT                                      | development |
| json5                                 | 2.2.3             | MIT                                      | development |
| keyv                                  | 5.6.0             | MIT                                      | development |
| kleur                                 | 4.1.5             | MIT                                      | development |
| levn                                  | 0.4.1             | MIT                                      | development |
| lightningcss                          | 1.33.0            | MPL-2.0                                  | development |
| lightningcss-android-arm64            | 1.33.0            | MPL-2.0                                  | development |
| lightningcss-darwin-arm64             | 1.33.0            | MPL-2.0                                  | development |
| lightningcss-darwin-x64               | 1.33.0            | MPL-2.0                                  | development |
| lightningcss-freebsd-x64              | 1.33.0            | MPL-2.0                                  | development |
| lightningcss-linux-arm-gnueabihf      | 1.33.0            | MPL-2.0                                  | development |
| lightningcss-linux-arm64-gnu          | 1.33.0            | MPL-2.0                                  | development |
| lightningcss-linux-arm64-musl         | 1.33.0            | MPL-2.0                                  | development |
| lightningcss-linux-x64-gnu            | 1.33.0            | MPL-2.0                                  | development |
| lightningcss-linux-x64-musl           | 1.33.0            | MPL-2.0                                  | development |
| lightningcss-win32-arm64-msvc         | 1.33.0            | MPL-2.0                                  | development |
| lightningcss-win32-x64-msvc           | 1.33.0            | MPL-2.0                                  | development |
| locate-path                           | 6.0.0             | MIT                                      | development |
| lru-cache                             | 5.1.1             | ISC                                      | development |
| lucide-react                          | 1.87.0            | ISC                                      | runtime     |
| magic-string                          | 1.4.5             | MIT                                      | development |
| math-intrinsics                       | 1.1.0             | MIT                                      | development |
| mime-db                               | 1.52.0            | MIT                                      | development |
| mime-types                            | 2.1.35            | MIT                                      | development |
| miniflare                             | 5.20261129.0-beta | MIT                                      | development |
| minimatch                             | 11.0.10           | BlueOak-1.0.0                            | development |
| ms                                    | 2.1.3             | MIT                                      | development |
| nanoid                                | 3.3.20            | MIT                                      | development |
| napi-windows-process-start-time       | 0.1.0             | MIT                                      | development |
| natural-compare                       | 1.4.0             | MIT                                      | development |
| node-domexception                     | 1.0.0             | MIT                                      | development |
| node-fetch                            | 2.7.0             | MIT                                      | development |
| node-releases                         | 2.0.67            | MIT                                      | development |
| obug                                  | 3.0.0             | MIT                                      | development |
| optionator                            | 0.9.4             | MIT                                      | development |
| p-limit                               | 3.1.0             | MIT                                      | development |
| p-locate                              | 5.0.0             | MIT                                      | development |
| path-exists                           | 4.0.0             | MIT                                      | development |
| path-key                              | 3.1.1             | MIT                                      | development |
| path-to-regexp                        | 6.3.0             | MIT                                      | development |
| pathe                                 | 2.0.3             | MIT                                      | development |
| picocolors                            | 1.1.1             | ISC                                      | development |
| picomatch                             | 4.0.7             | MIT                                      | development |
| playwright                            | 1.65.2            | Apache-2.0                               | development |
| playwright-core                       | 1.65.2            | Apache-2.0                               | development |
| postcss                               | 8.5.34            | MIT                                      | development |
| prelude-ls                            | 1.2.1             | MIT                                      | development |
| prettier                              | 3.10.2            | MIT                                      | development |
| progress                              | 2.0.3             | MIT                                      | development |
| punycode                              | 2.3.1             | MIT                                      | development |
| qified                                | 0.10.1            | MIT                                      | development |
| react                                 | 19.3.1            | MIT                                      | runtime     |
| react-dom                             | 19.3.1            | MIT                                      | runtime     |
| rolldown                              | 1.3.4             | MIT                                      | development |
| scheduler                             | 0.28.0            | MIT                                      | runtime     |
| semver                                | 6.3.2             | ISC                                      | development |
| semver                                | 7.8.6             | ISC                                      | development |
| semver                                | 7.8.6             | ISC                                      | development |
| semver                                | 7.8.6             | ISC                                      | development |
| sharp                                 | 0.35.5            | Apache-2.0                               | development |
| shebang-command                       | 2.0.0             | MIT                                      | development |
| shebang-regex                         | 3.0.0             | MIT                                      | development |
| source-map-js                         | 1.3.0             | BSD-3-Clause                             | development |
| std-env                               | 4.3.0             | MIT                                      | development |
| sumchecker                            | 3.0.1             | Apache-2.0                               | development |
| supports-color                        | 10.2.2            | MIT                                      | development |
| tinybench                             | 6.2.5             | MIT                                      | development |
| tinyexec                              | 1.4.0             | MIT                                      | development |
| tinyglobby                            | 0.2.17            | MIT                                      | development |
| tr46                                  | 0.0.3             | MIT                                      | development |
| ts-api-utils                          | 2.5.0             | MIT                                      | development |
| tslib                                 | 2.9.1             | 0BSD                                     | development |
| type-check                            | 0.4.0             | MIT                                      | development |
| typescript                            | 6.0.3             | Apache-2.0                               | development |
| typescript-eslint                     | 8.74.0            | MIT                                      | development |
| undici                                | 7.30.2            | MIT                                      | development |
| undici-types                          | 5.26.5            | MIT                                      | development |
| undici-types                          | 7.24.6            | MIT                                      | development |
| undici-types                          | 8.9.0             | MIT                                      | development |
| unenv                                 | 2.0.0-rc.24       | MIT                                      | development |
| update-browserslist-db                | 1.4.0             | MIT                                      | development |
| uri-js                                | 4.4.1             | BSD-2-Clause                             | development |
| vite                                  | 8.4.1             | MIT                                      | development |
| vitest                                | 5.1.2             | MIT                                      | development |
| web-streams-polyfill                  | 4.0.0-beta.3      | MIT                                      | development |
| webidl-conversions                    | 3.0.1             | BSD-2-Clause                             | development |
| whatwg-url                            | 5.0.0             | MIT                                      | development |
| which                                 | 2.0.2             | ISC                                      | development |
| why-is-node-running                   | 3.2.1             | MIT                                      | development |
| word-wrap                             | 1.2.5             | MIT                                      | development |
| workerd                               | 1.20261129.1      | Apache-2.0                               | development |
| wrangler                              | 4.170.0           | MIT OR Apache-2.0                        | development |
| ws                                    | 8.23.0            | MIT                                      | runtime     |
| yallist                               | 3.1.1             | ISC                                      | development |
| yocto-queue                           | 0.1.0             | MIT                                      | development |
| youch                                 | 4.1.0-beta.10     | MIT                                      | development |
| youch-core                            | 0.3.3             | MIT                                      | development |
| zod                                   | 4.6.7             | MIT                                      | development |
| zod-validation-error                  | 4.0.2             | MIT                                      | development |

Review required: none under the declared-license allowlist.

# Application library licenses

## react

MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## react-dom

MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## scheduler

MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## lucide-react

ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## ws

Copyright (c) 2011 Einar Otto Stangvik <einaros@gmail.com>
Copyright (c) 2013 Arnout Kazemier and contributors
Copyright (c) 2016 Luigi Pinca and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## @shiguredo/rnnoise-wasm

Apache License
Version 2.0, January 2004
http://www.apache.org/licenses/

TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

1.  Definitions.

    "License" shall mean the terms and conditions for use, reproduction,
    and distribution as defined by Sections 1 through 9 of this document.

    "Licensor" shall mean the copyright owner or entity authorized by
    the copyright owner that is granting the License.

    "Legal Entity" shall mean the union of the acting entity and all
    other entities that control, are controlled by, or are under common
    control with that entity. For the purposes of this definition,
    "control" means (i) the power, direct or indirect, to cause the
    direction or management of such entity, whether by contract or
    otherwise, or (ii) ownership of fifty percent (50%) or more of the
    outstanding shares, or (iii) beneficial ownership of such entity.

    "You" (or "Your") shall mean an individual or Legal Entity
    exercising permissions granted by this License.

    "Source" form shall mean the preferred form for making modifications,
    including but not limited to software source code, documentation
    source, and configuration files.

    "Object" form shall mean any form resulting from mechanical
    transformation or translation of a Source form, including but
    not limited to compiled object code, generated documentation,
    and conversions to other media types.

    "Work" shall mean the work of authorship, whether in Source or
    Object form, made available under the License, as indicated by a
    copyright notice that is included in or attached to the work
    (an example is provided in the Appendix below).

    "Derivative Works" shall mean any work, whether in Source or Object
    form, that is based on (or derived from) the Work and for which the
    editorial revisions, annotations, elaborations, or other modifications
    represent, as a whole, an original work of authorship. For the purposes
    of this License, Derivative Works shall not include works that remain
    separable from, or merely link (or bind by name) to the interfaces of,
    the Work and Derivative Works thereof.

    "Contribution" shall mean any work of authorship, including
    the original version of the Work and any modifications or additions
    to that Work or Derivative Works thereof, that is intentionally
    submitted to Licensor for inclusion in the Work by the copyright owner
    or by an individual or Legal Entity authorized to submit on behalf of
    the copyright owner. For the purposes of this definition, "submitted"
    means any form of electronic, verbal, or written communication sent
    to the Licensor or its representatives, including but not limited to
    communication on electronic mailing lists, source code control systems,
    and issue tracking systems that are managed by, or on behalf of, the
    Licensor for the purpose of discussing and improving the Work, but
    excluding communication that is conspicuously marked or otherwise
    designated in writing by the copyright owner as "Not a Contribution."

    "Contributor" shall mean Licensor and any individual or Legal Entity
    on behalf of whom a Contribution has been received by Licensor and
    subsequently incorporated within the Work.

2.  Grant of Copyright License. Subject to the terms and conditions of
    this License, each Contributor hereby grants to You a perpetual,
    worldwide, non-exclusive, no-charge, royalty-free, irrevocable
    copyright license to reproduce, prepare Derivative Works of,
    publicly display, publicly perform, sublicense, and distribute the
    Work and such Derivative Works in Source or Object form.

3.  Grant of Patent License. Subject to the terms and conditions of
    this License, each Contributor hereby grants to You a perpetual,
    worldwide, non-exclusive, no-charge, royalty-free, irrevocable
    (except as stated in this section) patent license to make, have made,
    use, offer to sell, sell, import, and otherwise transfer the Work,
    where such license applies only to those patent claims licensable
    by such Contributor that are necessarily infringed by their
    Contribution(s) alone or by combination of their Contribution(s)
    with the Work to which such Contribution(s) was submitted. If You
    institute patent litigation against any entity (including a
    cross-claim or counterclaim in a lawsuit) alleging that the Work
    or a Contribution incorporated within the Work constitutes direct
    or contributory patent infringement, then any patent licenses
    granted to You under this License for that Work shall terminate
    as of the date such litigation is filed.

4.  Redistribution. You may reproduce and distribute copies of the
    Work or Derivative Works thereof in any medium, with or without
    modifications, and in Source or Object form, provided that You
    meet the following conditions:

    (a) You must give any other recipients of the Work or
    Derivative Works a copy of this License; and

    (b) You must cause any modified files to carry prominent notices
    stating that You changed the files; and

    (c) You must retain, in the Source form of any Derivative Works
    that You distribute, all copyright, patent, trademark, and
    attribution notices from the Source form of the Work,
    excluding those notices that do not pertain to any part of
    the Derivative Works; and

    (d) If the Work includes a "NOTICE" text file as part of its
    distribution, then any Derivative Works that You distribute must
    include a readable copy of the attribution notices contained
    within such NOTICE file, excluding those notices that do not
    pertain to any part of the Derivative Works, in at least one
    of the following places: within a NOTICE text file distributed
    as part of the Derivative Works; within the Source form or
    documentation, if provided along with the Derivative Works; or,
    within a display generated by the Derivative Works, if and
    wherever such third-party notices normally appear. The contents
    of the NOTICE file are for informational purposes only and
    do not modify the License. You may add Your own attribution
    notices within Derivative Works that You distribute, alongside
    or as an addendum to the NOTICE text from the Work, provided
    that such additional attribution notices cannot be construed
    as modifying the License.

    You may add Your own copyright statement to Your modifications and
    may provide additional or different license terms and conditions
    for use, reproduction, or distribution of Your modifications, or
    for any such Derivative Works as a whole, provided Your use,
    reproduction, and distribution of the Work otherwise complies with
    the conditions stated in this License.

5.  Submission of Contributions. Unless You explicitly state otherwise,
    any Contribution intentionally submitted for inclusion in the Work
    by You to the Licensor shall be under the terms and conditions of
    this License, without any additional terms or conditions.
    Notwithstanding the above, nothing herein shall supersede or modify
    the terms of any separate license agreement you may have executed
    with Licensor regarding such Contributions.

6.  Trademarks. This License does not grant permission to use the trade
    names, trademarks, service marks, or product names of the Licensor,
    except as required for reasonable and customary use in describing the
    origin of the Work and reproducing the content of the NOTICE file.

7.  Disclaimer of Warranty. Unless required by applicable law or
    agreed to in writing, Licensor provides the Work (and each
    Contributor provides its Contributions) on an "AS IS" BASIS,
    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
    implied, including, without limitation, any warranties or conditions
    of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
    PARTICULAR PURPOSE. You are solely responsible for determining the
    appropriateness of using or redistributing the Work and assume any
    risks associated with Your exercise of permissions under this License.

8.  Limitation of Liability. In no event and under no legal theory,
    whether in tort (including negligence), contract, or otherwise,
    unless required by applicable law (such as deliberate and grossly
    negligent acts) or agreed to in writing, shall any Contributor be
    liable to You for damages, including any direct, indirect, special,
    incidental, or consequential damages of any character arising as a
    result of this License or out of the use or inability to use the
    Work (including but not limited to damages for loss of goodwill,
    work stoppage, computer failure or malfunction, or any and all
    other commercial damages or losses), even if such Contributor
    has been advised of the possibility of such damages.

9.  Accepting Warranty or Additional Liability. While redistributing
    the Work or Derivative Works thereof, You may choose to offer,
    and charge a fee for, acceptance of support, warranty, indemnity,
    or other liability obligations and/or rights consistent with this
    License. However, in accepting such obligations, You may act only
    on Your own behalf and on Your sole responsibility, not on behalf
    of any other Contributor, and only if You agree to indemnify,
    defend, and hold each Contributor harmless for any liability
    incurred by, or claims asserted against, such Contributor by reason
    of your accepting any such warranty or additional liability.

END OF TERMS AND CONDITIONS

## Embedded RNNoise WASM and default model (BSD-3-Clause)

Copyright (c) 2007-2017, 2024 Jean-Marc Valin
Copyright (c) 2023 Amazon
Copyright (c) 2017, Mozilla
Copyright (c) 2005-2017, Xiph.Org Foundation
Copyright (c) 2003-2004, Mark Borgerding

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

- Redistributions of source code must retain the above copyright
  notice, this list of conditions and the following disclaimer.

- Redistributions in binary form must reproduce the above copyright
  notice, this list of conditions and the following disclaimer in the
  documentation and/or other materials provided with the distribution.

- Neither the name of the Xiph.Org Foundation nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
``AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE FOUNDATION
OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

RNNoise wrapper 2025.1.5: Copyright 2021-2025 Takeru Ohta and Shiguredo Inc. (Apache-2.0).
Build modification: Open Studio adds AudioWorklet to the generated module environment guard. DSP/model code is unchanged.
