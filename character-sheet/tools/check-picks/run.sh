#!/bin/sh
# Runs every pick through the sheet's own code against a DM database export: each choice a class, subclass, feat,
# species, background or option gives must save when made, stay listed with its source, be changeable, and (spells)
# come back the same after a D&D Beyond import. Usage: tools/check-picks/run.sh path/to/database.json
set -e
cd "$(dirname "$0")"
for t in spells skills options species-background subclass-change; do node "$t.mjs" "$1"; done
