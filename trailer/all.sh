#!/bin/sh
# Render every deliverable: node + ffmpeg; see trailer/README.md.
set -e
cd "$(dirname "$0")/.."
for cut in 16x9 9x16; do
  node trailer/render.mjs $cut --jobs 3
  node trailer/audio.mjs $cut
  node trailer/assemble.mjs $cut
done
node trailer/render.mjs loop --jobs 1 && node trailer/assemble.mjs loop
node trailer/render.mjs poster --jobs 1 && node trailer/assemble.mjs poster
