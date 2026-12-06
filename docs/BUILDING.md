# Building and development

Requires Node.js 24+, npm, and network access for dependencies and official runtime/source downloads. Linux development also needs a graphical desktop or Xvfb and Electron’s GTK/NSS/audio/system libraries.

```sh
npm ci
npm run desktop
```

The app is Electron plus a React guest interface. Normal hosting uses the embedded native server; no Cloudflare account is required. `npm run dev` is the frontend development server. `./run.sh` rebuilds and launches on Linux, checking for an already running project instance first.

## Distributable builds

```sh
./build.sh --linux
./build.sh --windows
./build.sh --all
```

Build prerequisites: Bash, make, tar, pkg-config, GCC/G++, and Python 3.11+. Linux-to-Windows cross-compilation also needs MinGW GCC/G++. Windows x64 setup generation needs NSIS (`makensis` on PATH or `STUDIO_NSIS` pointing to it). A Wine-hosted NSIS wrapper is supported on Linux.

Outputs under `release/`:

- `open-studio-<version>-linux-<arch>/open-studio`
- `open-studio-<version>-windows-<arch>/open-studio.exe`
- `Open-Studio-<version>-Setup-x64.exe` and its SHA-256 sidecar.

Copy whole portable directories. Recognized previous outputs are archived when rebuilding; remove old `release/archive/` copies when no longer needed. x64 is the default. `STUDIO_BUILD_ARCH=arm64` selects portable ARM64 builds; the installer currently targets x64. There is no macOS distribution workflow yet.

Packages include Electron, required runtime dependencies, and a minimal LGPL FFmpeg CLI with statically built OpenH264, exact source archives, notices, and build records. Windows packaging audits PE imports for missing non-system DLLs. Linux still depends on compatible distribution system libraries. Preserve all vendor licenses and sources when redistributing. ngrok is downloaded privately in-app and is not bundled.

The Windows installer updates in place under the same user account without deleting profile data or external recordings. Builds are unsigned unless signing is configured; see [Windows signing](WINDOWS_SIGNING.md). Building an EXE and checking DLL imports does not establish real-device or installer compatibility.

## GitHub builds

`Release Windows Installer` and `Release Linux App` run on pushes to `main`, `v*` tags, or manually from the repository’s **Actions** tab. Once these workflows are merged into the default branch, use **Run workflow** to build a selected branch without creating a release.

Download the installer or Linux archive from the completed run’s **Artifacts** section. Linux builds produce `open-studio-<version>-linux-x64.tar.gz` and a SHA-256 sidecar. Extract the archive and run `open-studio` inside the extracted directory; the archive preserves executable permissions and includes FFmpeg and vendor sources/licenses.

Version-tag runs also attach the downloads to the corresponding GitHub Release. Ordinary pushes and manual runs produce workflow artifacts. Linux builds use Ubuntu 24.04; older distributions still need compatible system libraries. The Linux workflow caches pinned media tools, verifies dependencies, runs checks, and calls the same `./build.sh --linux` used locally.

## Useful commands

```sh
npm run typecheck
npm run lint
npm test
npm run build:desktop
npm run audit:licenses
```

Native/browser tests require Chromium, FFmpeg/ffprobe for applicable fixtures, and an interactive desktop or Xvfb:

```sh
npx playwright install chromium
xvfb-run -a npx playwright test --config playwright.desktop.config.ts tests/desktop/media-ui.spec.ts
xvfb-run -a npx playwright test --config playwright.desktop.config.ts tests/desktop/obs.spec.ts
```

To test a packaged Linux app, set `STUDIO_DESKTOP_EXECUTABLE` to its absolute executable path. Native tests use temporary profiles, local ports, and synthetic media. They do not replace physical Windows, phone, OBS/CEF, long-session, or separate-network testing.

## Guest backup recovery

Close the host before merging a downloaded guest backup:

```sh
python3 scripts/recover-pending.py guest.ospack --recordings /path/to/recordings
```

Use `--interrupted` only for a crash-interrupted take still marked recording, after closing the host. Recovery checks participant/session identity, package order and integrity, and refuses overwrites. Keep originals. Compile afterward using the app or the per-take compilation script.
