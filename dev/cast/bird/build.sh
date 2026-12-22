#!/bin/sh
# dev/cast/bird/build.sh pigeon|robin   (needs python with numpy + pillow, and gltfpack 1.3 from npm; paths via PY, GLTFPACK)
set -e
here=$(cd "$(dirname "$0")" && pwd); out="$here/../../../public/cast"; tmp=$(mktemp -d)
${PY:-python3} "$here/build.py" "$1" "$tmp"
${GLTFPACK:-gltfpack} -i "$tmp/$1-raw.glb" -o "$out/$1.glb" -cc -kn -ke -km -kv -vp 14 -vtf -vn 8 -at 24 -ar 16
${PY:-python3} - "$tmp" "$out" "$1" <<'P'
import sys
from PIL import Image
t, o, n = sys.argv[1:]
for k, size, q in (('body', 1024, 82), ('body-n', 1024, 80), ('feather', 1024, 84), ('feather-n', 512, 80)):
    im = Image.open(f'{t}/{n}-{k}.png')
    if im.size[0] != size: im = im.resize((size, size), Image.LANCZOS)
    im.save(f'{o}/{n}-{k}.webp', quality=q, method=6)
P
ls -l "$out" | grep "$1"
rm -r "$tmp"
