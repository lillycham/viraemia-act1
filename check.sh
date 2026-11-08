#!/usr/bin/env bash
# Typecheck, then build the bundle once.
set -euo pipefail
cd "$(dirname "$0")"
tsc --noEmit
esbuild src/main.ts --bundle --format=esm --target=es2022 \
  --outfile=public/main.js
echo "ok: public/main.js"
