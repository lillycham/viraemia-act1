#!/usr/bin/env bash
# Serve the prototype and rebuild the bundle on change.
set -euo pipefail
cd "$(dirname "$0")"

esbuild src/main.ts --bundle --format=esm --target=es2022 --sourcemap \
  --outfile=public/main.js

esbuild src/main.ts --bundle --format=esm --target=es2022 --sourcemap \
  --outfile=public/main.js --watch=forever &
WATCH_PID=$!
trap 'kill "$WATCH_PID" 2>/dev/null || true' EXIT

exec node server.mjs
