#!/bin/sh
# npm run render:3d <tripId>: export the scene JSON, then build and render it
# headless in Blender. Writes data/warehouse/3d/<tripId>.{json,png,blend}.
set -e
trip="$1"
if [ -z "$trip" ]; then echo "usage: npm run render:3d <tripId>" >&2; exit 1; fi
blender="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
npx tsx scripts/export-3d.ts "$trip"
out="$(pwd)/data/warehouse/3d/$trip"
"$blender" --background --factory-startup --python scripts/blender/build_scene.py -- "$out.json" "$out.png" "$out.blend"
