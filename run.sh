#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
node scripts/check-studio-running.mjs
printf '%s\n' 'Building and launching the current workspace…'
exec npm run desktop
