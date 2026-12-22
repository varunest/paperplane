# Paper Plane trailer

Every frame and every sound in the trailer comes from the game itself: the real
world, atmosphere, flight physics, chase camera, characters, vignettes, the game's
HUD (distance, journey bar, paper map) and its Web Audio synth. Nothing is stock,
nothing is AI-generated.

## Deliverables (`trailer/out/`)

| file | what |
|---|---|
| `paperplane-trailer-16x9.mp4` | 1920×1080, 60 fps, H.264 CRF 16 + AAC, ~43 s. Website, YouTube, X. |
| `paperplane-trailer-9x16.mp4` | 1080×1920, 60 fps, ~25 s. Reels, TikTok, Shorts (reframed shots, type inside the safe area). |
| `paperplane-trailer-newyork.mp4` | 1920×1080, 60 fps, 52.5 s: New York, for X. Its own shots and score. |
| `paperplane-trailer-16x9-share.mp4` / `-9x16-share.mp4` | the same cuts at CRF ~21 (the lowest CRF from 21 that fits < 60 MB / < 35 MB), same audio, for uploads and messaging. |
| `paperplane-trailer-web.mp4` / `.webm` | silent seamless 12 s hero loop, 1920×1080, 30 fps (H.264 and VP9). |
| `poster.jpg` | 1920×1080 still with the title and the call to action. |
| `stills/` | representative stills. |

Use the loop as `<video autoplay muted loop playsinline poster="poster.jpg">` with
the `.webm` source first, then the `.mp4`.

## Re-render

```sh
./trailer/all.sh                       # everything (about 15–25 min on an M-series Mac)

node trailer/render.mjs 16x9 --jobs 3  # one cut's picture, shot by shot -> trailer/frames/16x9/NN_shot.mkv
node trailer/audio.mjs 16x9            # its soundtrack -> trailer/frames/16x9/soundtrack.wav
node trailer/assemble.mjs 16x9         # join + loudness (-14 LUFS) + encode -> trailer/out/

node trailer/render.mjs 16x9 --only thermal,turn   # re-render just some shots, then assemble again
node trailer/render.mjs 9x16 --stills              # 3 quick JPEG stills per shot (trailer/frames/9x16/stills)
python3 trailer/sheet.py sheet.jpg trailer/frames/9x16/stills/*.jpg   # contact sheet
```

Cuts: `16x9`, `9x16`, `newyork`, `loop`, `poster`. Delete `trailer/frames/` afterwards (large).
`trailer/scout.mjs` (stills from any camera) and `trailer/eval.mjs` (run an
expression against `window.__trailer`, e.g. `T.sim("turn")` for a gameplay shot's
flight path or `T.winds(x, z)` for nearby wind) help when changing shots.

**The URL** lives in one place: `src/trailer/config.js` (`PLAY_URL`).

## How it works

- `trailer.html` + `src/trailer/**` is a dev-only Vite page (not in the build inputs
  in `vite.config.js`, so it never ships). An inline script makes time and
  randomness deterministic before any game module loads: `performance.now`/`Date.now`
  follow a virtual clock that advances exactly 1/60 s per frame, and `Math.random`
  is seeded. Time-budgeted work in the game (tile streaming, map bakes) therefore
  always completes within the frame: no pop-in.
- `src/trailer/main.js` builds the game's real systems (world, flight, atmosphere at
  full quality with the auto-drop disabled, story, UI) and renders frame `i` on demand.
- `src/trailer/shots.js` is the shot list, one list for all cuts with per-aspect
  framing, plus the title cards and the sound plan. Shot kinds (`rig.js`):
  `play` (the real flight physics with a scripted hand on the stick and the game's
  chase camera and HUD), `kin` (a scripted plane path and camera), `launch` (the
  game's launch cinematic) and `vignette` (the game's short-landing scenes).
- `trailer/render.mjs` (Playwright + the cached Chromium) opens a fresh page per shot
  (so a shot looks the same rendered alone or in the cut), screenshots every frame
  and pipes PNGs into ffmpeg (lossless-ish segments).
- `src/trailer/audio.js` renders the soundtrack offline (OfflineAudioContext) with
  `src/audio`'s music box, wind bed, city hum and paper one-shots, wired as in the
  game, driven by the edit: the music's "progress" and the wind bed's flight state
  per shot, the cues (throw, rustle, updraft, stream, crosswind, the delivery
  swell under the title) at their frames, and a mix curve. `assemble.mjs`
  normalises it to −14 LUFS.
- `src/trailer/cards.js` draws the title cards as DOM over the canvas, in the
  game's type (its hand-drawn lettering for "Paper Plane"; the story lines in
  Georgia italic, off-white on a soft wide dark glow for >= 4.5:1 contrast; Georgia
  ink on the warm paper of the end card), with per-frame fades.

## The New York cut

`src/trailer/newyork.js` holds its shots, cards and sound plan; the page is opened with
`?city=newyork`. `src/trailer/score.js` is its music: an original waltz at 72 beats a
minute, one bar = 2.5 s, synthesised in Web Audio (no samples). Every shot is a whole or
half number of bars, so if a shot changes length, change `BARS` and `LEVEL` with it.
`window.__trailer.clearance(shot, 'newyork')` lists where a scripted plane or camera
would pass through something solid.

Without a GPU (a cloud machine): install Georgia or its metric twin Gelasio, then

```sh
export CHROMIUM=/opt/pw-browsers/chromium
node trailer/render.mjs newyork --jpeg --jobs 3   # about half an hour on 4 cores
node trailer/audio.mjs newyork && node trailer/assemble.mjs newyork
```

## Shot list (16:9)

| # | shot | kind | what |
|---|---|---|---|
| 1 | hook | kin | the letter leaves the open window into the golden avenue (frame 1 is the hook) |
| 2 | fold | launch | the launch cinematic seen from just outside the open window: his face, the letter in his hands, the room behind — *"He wrote it a hundred times."* |
| 3 | throw | launch | the throw, out of the window — *"Folded it once."* |
| 4 | glide | play | handover: gliding down the avenue, weaving; HUD, journey bar and map fade in |
| 5 | thermal | play | riding a street breeze into a corner thermal, pulling up and rising |
| 6 | turn | play | a deliberate bank, 90° into a cross street |
| 7 | river | kin | low over the river, toward a bridge |
| 8 | oldtown | kin | through old town |
| 9 | fountain | kin | over the park fountain |
| 10 | tram | kin | above the tram on the avenue |
| 11 | pigeon | vignette | the pigeon and the letter (wordless) |
| 12 | ducks | vignette | the letter adrift on the pond, the ducks paddling over |
| 13 | bluehour | kin | the café quarter at blue hour — *"Across the city, she has no idea."* |
| 14 | her | kin | a slow medium push on her on the bench under the lanterns (her face and bag) |
| 15 | approach | kin | the letter drifting toward her; cut before it lands |
| 16 | end | paper | *"Paper Plane"*, then *"Play free in your browser"* + URL, held |

The vertical cut uses the same shots, shorter and reframed (no glide, oldtown,
fountain, tram, ducks).
