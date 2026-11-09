#!/usr/bin/env bash
# Run the headless policy sweep: ./balance.sh [seeds] [rna|dna] [trace|-] [loud|quiet|pull]
set -euo pipefail
cd "$(dirname "$0")"
esbuild src/balance.ts --bundle --platform=node --format=esm \
  --outfile=dist/balance.mjs >/dev/null
node dist/balance.mjs "${1:-200}" "${2:-rna}" "${3:-}" "${4:-}"
