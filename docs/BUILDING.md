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

Build prerequisites: Bash, make, tar, pkg-config, GCC/G++, and Python 3.11+. Linux distribution packaging also needs `binutils`, `desktop-file-utils`, and `librsvg2-bin` (or ImageMagick). The script downloads checksum-pinned nFPM, appimagetool and AppImage runtime tools into `build/linux-packaging-tools`. Linux-to-Windows cross-compilation also needs MinGW GCC/G++. Windows x64 setup generation needs NSIS (`makensis` on PATH or `STUDIO_NSIS` pointing to it). A Wine-hosted NSIS wrapper is supported on Linux.

Outputs under `release/`:

- `open-studio-<version>-linux-<arch>/open-studio`
- `open-studio_<version>-1_amd64.deb` for Ubuntu/Debian.
- `open-studio-<version>-1.x86_64.rpm` for Fedora.
- `open-studio-<version>-1-x86_64.pkg.tar.zst` for Arch Linux.
- `Open-Studio-<version>-x86_64.AppImage` for portable use, with the Open Studio icon embedded.
- `open-studio-<version>-windows-<arch>/open-studio.exe`
- `Open-Studio-<version>-Setup-x64.exe` and its SHA-256 sidecar.

Each distribution package gets a SHA-256 sidecar. Native Linux packages install under `/opt/open-studio`, add the `open-studio` command, desktop entry and icons, and declare distro-specific runtime dependencies. Package removal does not delete the user's profile or recordings. Upgrades use the stable `open-studio` package name. Copy whole portable directories. Recognized previous portable outputs are archived when rebuilding; remove old `release/archive/` copies when no longer needed. x64 is the CI default. `STUDIO_BUILD_ARCH=arm64` selects ARM64 names/binaries when the matching portable input and compiler are available; ARM64 distributions are not CI-tested. There is no macOS distribution workflow yet.

The Linux baseline is glibc 2.35: Ubuntu 22.04+, Debian 12+, and current Fedora/Arch releases. Packaging scans bundled ELF files and refuses newer glibc/libstdc++ requirements rather than producing misleadingly compatible files. Build on the Ubuntu 22.04 workflow for this baseline. Merely repackaging a newer binary as `.deb`, `.rpm` or AppImage cannot lower its library requirements.

Install the appropriate downloaded package:

```sh
sudo apt install ./open-studio_*-1_amd64.deb             # Ubuntu / Debian
sudo dnf install ./open-studio-*-1.x86_64.rpm           # Fedora
sudo pacman -U ./open-studio-*-1-x86_64.pkg.tar.zst      # Arch
chmod +x Open-Studio-*-x86_64.AppImage                  # Portable
./Open-Studio-*-x86_64.AppImage
```

AppImage includes `.DirIcon`, a 512px PNG and the same radio-mark SVG as the native launchers. It still requires compatible system libraries and a kernel that permits Chromium sandboxing. Native packages include the root-owned setuid sandbox helper. AppImages cannot rely on that helper inside a mounted image; on systems restricting unprivileged user namespaces (including some Ubuntu AppArmor configurations), use the native package. If FUSE is unavailable, `APPIMAGE_EXTRACT_AND_RUN=1 ./Open-Studio-*-x86_64.AppImage` provides the runtime's extraction fallback. No launcher disables Chromium's sandbox.

Packages include Electron, required runtime dependencies, and a minimal LGPL FFmpeg CLI with statically built OpenH264, exact source archives, notices, and build records. Windows packaging audits PE imports for missing non-system DLLs. Linux still depends on compatible distribution system libraries. Preserve all vendor licenses and sources when redistributing. ngrok is downloaded privately in-app and is not bundled.

The Windows installer updates in place under the same user account without deleting profile data or external recordings. Builds are unsigned unless signing is configured; see [Windows signing](WINDOWS_SIGNING.md). Building an EXE and checking DLL imports does not establish real-device or installer compatibility.

## GitHub builds

`Release Windows Installer` and `Release Linux App` run on pushes to `main`, `v*` tags, or manually from the repository’s **Actions** tab. Once these workflows are merged into the default branch, use **Run workflow** to build a selected branch without creating a release.

Download the installer or a Linux format from the completed run's **Artifacts** section. Linux artifacts are separated into `deb`, `rpm`, `arch`, `appimage`, and `portable` downloads, each with a SHA-256 sidecar. All include the app, bundled FFmpeg and its vendor sources/licenses. AppImage also includes its runtime notices and corresponding runtime/libfuse sources. The portable archive preserves executable permissions; extract it and run `open-studio` inside the extracted directory.

Version-tag runs attach all formats to the corresponding GitHub Release after installation checks pass. Ordinary pushes and manual runs produce workflow artifacts. Linux builds use Ubuntu 22.04, cache pinned tools, run checks, and call the same `./build.sh --linux` used locally. Container checks install the actual packages with apt, dnf and pacman on Ubuntu 22.04/24.04, Debian 12, current Fedora and Arch, then load Electron and FFmpeg. AppImage is checked without FUSE and its embedded icon is verified. These checks do not replace physical desktop/audio/video testing on each distro.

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
