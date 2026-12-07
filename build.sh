#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
case "${1:---help}" in
  --linux) targets=(--linux) ;;
  --windows) targets=(--windows) ;;
  --all) targets=(--linux --windows) ;;
  --help|-h) printf '%s\n' 'Usage: ./build.sh --linux | --windows | --all' 'Requires Node 24+, npm, bash/make/tar/pkg-config/GCC/G++, and Python 3.11+ for cross-platform Electron extraction. Linux packaging also needs binutils, desktop-file-utils, and librsvg2-bin (or ImageMagick). Linux-to-Windows builds also need MinGW GCC/G++.' 'Linux outputs: portable folder, .deb, .rpm, .pkg.tar.zst, and AppImage. Windows outputs: portable folder and setup wizard (NSIS required). Outputs are under release/.'; exit 0 ;;
  *) printf '%s\n' 'Unknown target. Use --linux, --windows, or --all.' >&2; exit 2 ;;
esac
node -e 'if(Number(process.versions.node.split(".")[0])<24)throw new Error("Node 24+ required")'
if [[ ! -d node_modules ]]; then npm ci; fi
npm run setup:desktop
npm run build:desktop
npm run audit:licenses
for target in "${targets[@]}"; do
  node scripts/prepare-ffmpeg.mjs "$target"
  node scripts/package-desktop.mjs "$target"
  if [[ "$target" == "--linux" ]]; then npm run package:linux; fi
  if [[ "$target" == "--windows" && "${STUDIO_BUILD_ARCH:-x64}" == "x64" ]]; then npm run package:windows-installer; fi
done
