#!/usr/bin/env bash
# Print the behaviour digests of the headless runs: ./digest.sh [seeds]
# Run it before and after a refactor. The same lines mean the same behaviour.
set -euo pipefail
cd "$(dirname "$0")"
for family in rna dna; do
  for style in loud quiet pull; do
    echo "$family $style: $(./balance.sh "${1:-6}" "$family" - "$style" | grep digest | tr -s ' ' | tr '\n' ' ')"
  done
done
