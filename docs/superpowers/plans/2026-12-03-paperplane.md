# Paper Plane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A calm, astonishingly pretty three.js game: fly a paper-plane love letter from an apartment window across a golden-hour-to-blue-hour city, riding wind, toward the woman it's meant for.

**Architecture:** Vite + vanilla ES modules. A small shared `core/` (config, seeded RNG, route spline, distance→palette, event bus) is built first, together with `main.js` (renderer, loop, state machine) wired to **stub** modules that already have the final interfaces. Six subsystems (world, flight, atmosphere, story, ui, audio) then replace their stubs in parallel. Each owns one directory and touches nothing outside it. Integration and tuning come last.

**Tech Stack:** three.js (latest r17x+), Vite, Vitest (pure logic only), Web Audio API, DOM/CSS overlay for UI.

**Spec:** `docs/superpowers/specs/2026-12-03-paperplane-design.md` (every implementer reads it first).

## Global Constraints

- All visuals and audio generated in code. No downloaded models, textures, audio or fonts. (Google Fonts are not allowed; use CSS font stacks such as `"Snell Roundhand", "Segoe Script", cursive` for handwriting and `Georgia, serif` for HUD.)
- 60 fps target on an Apple Silicon laptop's integrated GPU. Use instancing, merged geometry, chunk streaming and few draw calls (budget about 250 per frame).
- Y is up, meters. The route starts at s=0 at the apartment and heads roughly toward −Z.
- Her distance is `HER_DISTANCE = 2000` m along the path. The final-approach assist starts at `APPROACH_START = 1950`.
- Same city every run: `SEED = 1207`. Per-run randomness only for birds, cars, pedestrians, lit windows, petals and vignette variant (use `Math.random`-seeded `rngFor('run', Date.now())`).
- Palette and sky are driven by `progress = clamp(s / HER_DISTANCE, 0, 1)` only, never by time.
- Calm: no flashing, no screen shake beyond a soft nudge, no harsh sounds.
- Letters and captions live in `src/content/letters.js` and `src/content/captions.js` (plain exported arrays/objects).
- Each parallel task edits only files inside its own directory (plus its own tests). `main.js` and `core/` belong to Tasks 1–2 and Task 9.
- No git commits unless the user asks. Tasks end with "tests pass + build passes" instead.

## Review Focus

1. **Large frame gaps** (tab switched away and back, debugger pause): physics must not explode or tunnel through buildings. `dt` is clamped to 1/20 s in `main.js`, and `stepGlider` substeps any dt > 1/60. Test in Task 4.
2. **Audio before user gesture:** creating or using audio before the first click must not throw or log errors. `unlock()` is idempotent. Test in Task 8.
3. **localStorage missing, blocked or corrupt** (private mode, garbage JSON): progress loads as `{best:0, delivered:false}` and saving never throws. Test in Task 7.
4. **"Keep flying" past 2 km:** the palette stays at blue hour, the world keeps streaming, the delivery doesn't re-trigger, and distance keeps counting. Tests in Task 1 (palette clamp), Task 3 (chunks beyond 2000), Task 9 (state machine).
5. **Window resize and high-DPI:** canvas, composer and UI scale correctly, and pixel ratio is capped at 2. Covered in Task 5 (`resize`) and verified in Task 10.

---

### Task 1: Scaffold + shared core

**Files:**
- Create: `package.json`, `vite.config.js`, `index.html`, `src/core/config.js`, `src/core/rng.js`, `src/core/path.js`, `src/core/palette.js`, `src/core/events.js`
- Test: `tests/core/rng.test.js`, `tests/core/path.test.js`, `tests/core/palette.test.js`

**Interfaces (Produces):**
- `config.js`: `SEED=1207`, `HER_DISTANCE=2000`, `APPROACH_START=1950`, `CHUNK_LENGTH=80`, `CHUNKS_AHEAD=8`, `CHUNKS_BEHIND=2`, `CORRIDOR_HALF_WIDTH=55`, `LAUNCH_HEIGHT=28`, `MAX_YAW_FROM_PATH=35*Math.PI/180`.
- `rng.js`: `mulberry32(seed:number) => () => number` in [0,1); `rngFor(...keys:(string|number)[]) => () => number` (hashes keys + SEED); `range(r, a, b)`, `irange(r, a, b)`, `pick(r, arr)`, `chance(r, p)`.
- `path.js`: `pathFrame(s) => {point:Vector3 (y=0), tangent:Vector3 (unit, xz), right:Vector3 (unit)}`; `pathPoint(s)`; `projectToPath(pos:Vector3, hintS:number) => {s:number, lateral:number}` (lateral + is to the right). Heading θ(s) = sum of 2–3 slow sinusoids (max turn about 25° over 300 m). Integrate into a 1 m lookup table, extended lazily as s grows (supports s up to at least 20000).
- `palette.js`: `progressFromDistance(s) => number`; `paletteAt(progress) => Palette` interpolating 4 keyframes (0 golden, 0.35 warm rose, 0.7 violet dusk, 1 blue hour). `Palette` fields (all THREE.Color unless noted): `skyTop, skyHorizon, skyGround, sunColor, sunIntensity:number, sunElevation:number (rad, 0.18→-0.05), sunAzimuth:number, fogColor, fogDensity:number, hemiSky, hemiGround, hemiIntensity:number, buildingTint, windowGlow:number (0→1), streetLights:number (0→1), windRibbon, exposure:number, bloomStrength:number, starAlpha:number`. Returns fresh objects (no shared mutation).
- `events.js`: `on(name, fn) => unsubscribe`, `emit(name, payload)`. Event names: `run:launch`, `run:handover`, `run:contact {severity:'soft'|'hard', point}`, `run:end {reason:'ground'|'wall', position:Vector3, surface:string}`, `run:approach`, `run:delivered`, `wind:enter {type}`, `ui:again`, `ui:keep`, `audio:mute {muted}`.

- [ ] **Step 1:** `npm init -y`; install `three`, devDeps `vite vitest`. Scripts: `dev`, `build`, `test` (`vitest run`). `index.html` has `<canvas id="game">`, `<div id="ui">`, a full-bleed black body, and loads `/src/main.js`.
- [ ] **Step 2: Write failing tests**
  - `rng`: same seed gives identical first 5 values; `rngFor('a',1)` ≠ `rngFor('a',2)`; all values in [0,1).
  - `path`: `pathFrame(0).point` ≈ (0,0,0) and tangent ≈ (0,0,−1); `|pathPoint(s+1)−pathPoint(s)|` ≈ 1 ± 0.01 for s in {10, 1000, 15000}; `projectToPath(pathPoint(500) + right*12, 495)` gives `{s≈500 ±0.5, lateral≈12 ±0.3}`; tangent direction never changes more than 30° across any 100 m window (sample 0..5000).
  - `palette`: `paletteAt(-1)` equals `paletteAt(0)`; `paletteAt(5)` equals `paletteAt(1)` (Review Focus 4); `windowGlow` is monotonic non-decreasing over 0..1; `paletteAt(0).sunElevation > 0` and `paletteAt(1).sunElevation < 0`; mutating a returned color doesn't affect the next call.
- [ ] **Step 3:** `npm test`: FAIL (modules missing).
- [ ] **Step 4:** Implement the modules to the interfaces above. Palette keyframe colors are your call, within the spec (peach/gold → rose → violet → indigo).
- [ ] **Step 5:** `npm test`: PASS.

### Task 2: main.js, state machine, stubs

**Files:**
- Create: `src/main.js`, `src/game/state.js`, `src/content/captions.js` (keys `dog, pigeon, fountain, windowCleaner, cafeTable, tree`, one placeholder line each; Task 7 writes the real text), `src/content/letters.js` (one placeholder), dev query `?start=<meters>` to begin flight at a given s, stubs: `src/world/index.js`, `src/flight/index.js`, `src/atmosphere/index.js`, `src/story/index.js`, `src/ui/index.js`, `src/audio/index.js`
- Test: `tests/game/state.test.js`

**Interfaces (Produces): the contract every parallel task implements exactly.**

```js
// world/index.js
createWorld(scene) => {
  update(playerS, palette, dt),             // stream chunks, animate cars/birds/laundry, set glow uniforms
  getWindSources() => WindSource[],         // for loaded chunks
  collide(pos, radius) => null | {kind:'solid'|'soft', normal:Vector3, point:Vector3},
  groundHeight(x, z) => number,             // 0 = street, water surface −0.6, park +0.2
  surfaceAt(pos) => 'street'|'park'|'water'|'roof'|'tree'|'fountain'|'cafe'|'balcony',
  apartmentAnchor() => {windowPos:Vector3, facing:Vector3},   // window at s=0, height LAUNCH_HEIGHT
  herAnchor() => {benchPos:Vector3, bagPos:Vector3, facing:Vector3}, // plaza at s=HER_DISTANCE
}
// WindSource:
//  {type:'updraft', center:Vector3, radius, top, strength}
//  {type:'stream',  s0, s1, lateral, height, radius, strength}   // pushes along path tangent
//  {type:'cross',   center:Vector3, halfSize:Vector3, dir:Vector3, strength}
//  {type:'edge'}    // implied; flight computes edge winds from lateral

// flight/index.js
createFlight(scene, camera, world, events) => {
  plane: Object3D,
  start(pose:{position, quaternion, velocity}),
  update(dt, palette, input) => FlightState,
  setAssistTarget(Vector3|null),
  setCameraMode('chase'|'free'),            // 'free' = story controls the camera
}
// FlightState: {position, velocity, speed, s, lateral, alive:boolean, inWind:null|'updraft'|'stream'|'cross', bank:number}
// input: {pitch:-1..1, yaw:-1..1} from flight/input.js createInput(canvas) => {read() => input}

// atmosphere/index.js
createAtmosphere(renderer, scene, camera) => { update(palette, focusPos, dt), render(dt), resize(w, h) }

// story/index.js
createStory(scene, camera, world, flight) => {
  playLaunch({skip:boolean}) => Promise<pose>,          // cinematic; resolves with handover pose
  playVignette({position, surface}) => Promise<vignetteId>,
  playDelivery() => Promise<void>,                      // plane into bag, she reads
  update(dt, palette),
}

// ui/index.js
createUI(root, events) => {
  showTitle({best, delivered}) => Promise<void>,         // resolves on click
  showHint(text), setDistance(m, remainingToHer),
  showEndCard({distance, best, remaining, caption}) => Promise<'again'>,
  showNote({text}) => Promise<'again'|'keep'>,
  hideAll(),
}
// ui/storage.js: loadProgress() => {best, delivered}; saveRun({distance, delivered}) => {best, delivered}

// audio/index.js
createAudio(events) => { unlock(), update({speed, progress, inWind, bank}), cue(name), setMuted(b) }
// cue names: 'throw','rustle','updraft','crumple','delivered','note'
```

State machine (`game/state.js`): pure `nextState(state, event, ctx) => state`. States: `title → launch → flight → ending → title`, `flight → approach → delivered → note → (again: title | keep: flight)`. `ctx.deliveredThisRun` stops re-entering `approach` after `keep`.

- [ ] **Step 1: Failing tests** for `nextState`: title+click→launch; launch+handover→flight; flight+end→ending; flight+approach (s≥1950, alive)→approach; approach+delivered→delivered; note+keep→flight with `deliveredThisRun` true; flight+approach when `deliveredThisRun`→flight (Review Focus 4); ending+again→title.
- [ ] **Step 2:** `npm test`: FAIL.
- [ ] **Step 3:** Implement `state.js`. Implement stubs with the exact signatures: a world of gray boxes along the path, a flight stub that's a white triangle on a simple glider, an atmosphere stub with plain fog + `renderer.render`, story promises that resolve immediately, ui with plain text, audio no-ops. Implement `main.js`: renderer (`antialias`, `outputColorSpace` sRGB, pixel ratio `min(devicePixelRatio, 2)`), resize handler, loop with `dt = min(clock.getDelta(), 1/20)`, wiring everything through the state machine, and best-distance saving.
- [ ] **Step 4:** `npm test` PASS; `npm run build` succeeds; `npm run dev` shows a playable gray-box loop (click → fly → crash → end card → again).

### Tasks 3–8 run in parallel (one subagent each, own directory only)

Each implementer: read the spec and this plan; keep the Task 2 interface exactly; use `paletteAt`/`rngFor`/`pathFrame` from core; verify with `npm test` and `npm run build`. For a visual check, run `npx vite --port <task port>` (3: 5173, 4: 5174, 5: 5175, 6: 5176, 7: 5177, 8: 5178) and screenshot if a browser tool is available. "Lovely and astonishing" is the bar: detail and light over polygon count.

### Task 3: World — the city (`src/world/`)

**Files:** `src/world/index.js`, `chunks.js`, `buildings.js`, `props.js`, `districts.js`, `windSources.js`, `materials.js`, `landmarks.js` (apartment + her plaza); Test: `tests/world/*.test.js`

- [ ] **Step 1: Failing tests:** (a) `generateChunk(i)` is deterministic: two calls give equal building footprints and wind sources; (b) no building footprint overlaps the flight corridor core (|lateral| < 14 m) except as deliberate obstacles flagged `obstacle:true` with a top below 30 m; (c) chunks at i=40 (s≈3200, beyond her) generate fine (Review Focus 4); (d) every chunk with buildings has ≥1 updraft; streams cover ≥40 % of path length in 0–2000; (e) chunks overlapping s∈[1900,2050] contain the plaza and no tall buildings within 25 m of `herAnchor().benchPos`; (f) `collide()` returns `'soft'` for laundry/string-light/tree volumes and `'solid'` for walls.
- [ ] **Step 2:** Run: FAIL.
- [ ] **Step 3:** Implement. Districts along s: residential mid-rise (0–500), old town with laundry lines and string lights (500–900), park + river + bridge (900–1250), downtown taller towers with crosswind gaps (1250–1700), café quarter (1700–2000), her plaza at 2000, then a repeating night mix. Buildings: varied mass (setbacks, bevel trims, cornices, rooftop water tanks, antennas, AC units, balconies with plants); a window shader on instanced facades (curtains, interior variation, per-window lit chance driven by `palette.windowGlow`, warm emissive for bloom); streetlights and string lights whose emissive scales with `palette.streetLights`; trees (instanced, layered foliage); slow cars and pedestrian silhouettes; birds flocks; drifting petals. Apartment at s=0: open window, curtains, sill plant, warm interior. Hit the draw-call budget with InstancedMesh + merged geometry per chunk; dispose chunks behind.
- [ ] **Step 4:** Tests PASS; build passes; screenshot of a few districts.

### Task 4: Flight — plane, physics, wind, camera (`src/flight/`)

**Files:** `index.js`, `physics.js`, `wind.js`, `windVisuals.js`, `planeMesh.js`, `chaseCamera.js`, `input.js`; Test: `tests/flight/*.test.js`

**Interfaces (Produces, internal pure):** `stepGlider(state, input, windVec, dt) => state` (substeps if dt>1/60); `sampleWind(sources, pos, pathInfo:{s,lateral}) => Vector3`.

- [ ] **Step 1: Failing tests:** (a) no input + no wind from LAUNCH_HEIGHT at about 11 m/s lands in 14–22 s (simulate); (b) pitch down raises speed and pitch up lowers it, but speed stays ≥ 5 m/s (no stall); (c) inside an updraft (strength 1) the vertical speed is ≥ +0.5 m/s; (d) `sampleWind` returns an edge wind pushing back toward the path when |lateral| > CORRIDOR_HALF_WIDTH−10; (e) one `stepGlider` call with dt=1.0 equals ≈ 60 calls of 1/60 (±5 %) and never moves more than speed×dt (Review Focus 1); (f) yaw is clamped to ±MAX_YAW_FROM_PATH relative to the path tangent.
- [ ] **Step 2:** Run: FAIL.
- [ ] **Step 3:** Implement. Folded-paper plane (true crease geometry, two-tone faces, faint handwriting lines via canvas texture, subtle flutter). Mouse-position steering with smoothing, plus WASD/arrows and touch drag. Bank follows yaw rate. Collision via `world.collide`: soft hits slow the plane by 30 %, deflect it, emit `run:contact`; solid hits head-on (dot(vel, −normal) > 0.6) or the ground end the run with `run:end`. Assist: when the target is set, blend velocity toward it over about 2 s. Wind visuals: shimmer columns and rising motes for updrafts, glowing ribbons (palette.windRibbon) with leaves for streams, fluttering flags for crosswinds. Chase camera: lag, FOV 60→68 with speed, slight roll with bank.
- [ ] **Step 4:** Tests PASS; build; screenshot of flying through an updraft.

### Task 5: Atmosphere — sky, light, post (`src/atmosphere/`)

**Files:** `index.js`, `sky.js`, `clouds.js`, `lights.js`, `post.js`, `shaders/*.js`; Test: `tests/atmosphere/sky.test.js`

- [ ] **Step 1: Failing test:** `sunDirection(palette)` is a unit vector with y = sin(sunElevation); `resize(w,h)` calls composer/setSize with the same values (mock) (Review Focus 5).
- [ ] **Step 2:** Run: FAIL.
- [ ] **Step 3:** Implement. Gradient sky dome shader (top/horizon/ground, sun disk + halo, stars fade in with `starAlpha`, subtle noise for banding). Layered soft clouds (instanced billboards or shader planes) lit by the sun color. FogExp2 driven by palette, plus a height-fog feel. A sun directional light with soft shadows on a tight frustum following `focusPos`; hemisphere light. Post-processing: RenderPass → UnrealBloom (palette.bloomStrength) → god rays or a cheap radial light-scatter pass during golden hour → OutputPass with AgX/ACES tone mapping and palette exposure → a final vignette + fine film grain pass. Quality auto-drop if the average frame time stays above 20 ms (bloom resolution, shadows).
- [ ] **Step 4:** Tests PASS; build; screenshots at progress 0, 0.5 and 1.

### Task 6: Story — characters, launch, vignettes, delivery (`src/story/`)

**Files:** `index.js`, `characters.js` (stylized procedural people: thrower, her), `launch.js`, `vignettes.js`, `delivery.js`, `cameraPaths.js`; Test: `tests/story/vignettes.test.js`

- [ ] **Step 1: Failing tests:** `chooseVignette(surface, rand) => id` returns an id present in `captions.js` keys for every surface value; same rand gives the same id; at least 6 distinct ids exist (`dog`, `pigeon`, `fountain`, `windowCleaner`, `cafeTable`, `tree`, plus any more).
- [ ] **Step 2:** Run: FAIL.
- [ ] **Step 3:** Implement. Stylized characters from capsules and lathe shapes: no detailed face, readable silhouette, hair and clothes by form, soft colors, simple procedural animation (fold, pause, throw arm arc; her: sitting, noticing, unfolding, smile via head tilt). Launch: about 6 s camera dolly to the window via `world.apartmentAnchor()`, fold → hesitate → throw, camera swings behind the plane, resolves a pose; `skip` jumps to the handover. Vignettes: small props built at the landing spot (sleeping dog, pigeon that hops off with the letter, fountain splash rings, window cleaner, café table with cups, branch catch), camera eases to a framed shot, resolves id. Delivery at `world.herAnchor()`: she sits on a bench under string lights with an open tote, the plane glides in (flight assist already set by main), a small paper settle, she notices and unfolds, camera close-up. Use `flight.setCameraMode('free')` while running.
- [ ] **Step 4:** Tests PASS; build; screenshots of the launch and one vignette.

### Task 7: UI + content + storage (`src/ui/`, `src/content/`)

**Files:** `src/ui/index.js`, `src/ui/styles.css`, `src/ui/storage.js`, `src/content/letters.js`, `src/content/captions.js`; Test: `tests/ui/storage.test.js`, `tests/content/content.test.js`

- [ ] **Step 1: Failing tests:** storage: missing key → `{best:0, delivered:false}`; garbage JSON → same; `localStorage.setItem` throwing → `saveRun` returns the computed value without throwing (Review Focus 3); best only increases; delivered sticks. Content: ≥5 letters, each ≤ 90 words; captions has an entry for every vignette id listed in Task 6 (`dog, pigeon, fountain, windowCleaner, cafeTable, tree`) with ≥2 variants each.
- [ ] **Step 2:** Run: FAIL.
- [ ] **Step 3:** Implement. Use the frontend-design skill for direction. Title: the game name hand-lettered in CSS over the live scene, "click to throw", best distance, a small sealed-envelope mark if delivered, mute toggle. HUD: distance in a quiet serif corner, plus a subtle "to her: 1.2 km" line. End card: a soft paper card fading in with the caption, distance, best, remaining, "fly again". Note: a full-screen paper sheet with the letter in handwriting script, written on with a CSS reveal, buttons "fly again" / "keep flying". Everything fades; no hard cuts. Write warm, witty first drafts of letters and captions (the pigeon line from the spec included).
- [ ] **Step 4:** Tests PASS; build.

### Task 8: Audio (`src/audio/`)

**Files:** `index.js`, `music.js`, `ambience.js`, `sfx.js`; Test: `tests/audio/audio.test.js`

- [ ] **Step 1: Failing tests** (with no `AudioContext` defined in node): `createAudio()`, `update()`, `cue('throw')` and `setMuted(true)` don't throw before `unlock()` (Review Focus 2); calling `unlock()` twice creates one context (mock AudioContext).
- [ ] **Step 2:** Run: FAIL.
- [ ] **Step 3:** Implement. Generative piano/music-box loop (additive-synth plucks with soft envelopes, a pentatonic progression, convolver reverb from generated noise IR) that adds layers and warmth with `progress`. Wind bed (filtered noise, gain/cutoff follow speed), faint city hum, paper rustle on bank changes, soft "fwip" on updraft enter, gentle crumple, delivered swell. Master compressor; mute via `audio:mute`.
- [ ] **Step 4:** Tests PASS; build.

### Task 9: Integration

**Files:** Modify: `src/main.js`, `src/game/state.js` (only if wiring needs it)

- [ ] **Step 1:** Remove the leftover stub code paths; wire the real modules. Set the flight assist target to `herAnchor().bagPos` on `approach`; `ui.setDistance` each frame; `audio.update` each frame; save progress on `ending` and `delivered`.
- [ ] **Step 2:** `npm test` all PASS; `npm run build` OK; no console errors through: title → launch → flight → crash → vignette → end card → again; and with a dev cheat `?start=1900`, approach → delivery → note → keep flying → distance > 2000, with no second delivery.

### Task 10: Tune + verify in browser

- [ ] **Step 1:** Play-test in the browser pane. Tune glide time (14–22 s unassisted), updraft density so a careful player reaches her about 1 in 5, and the palette transitions. Check frame time (target < 16.7 ms) and draw calls (`renderer.info.render.calls` ≤ 250).
- [ ] **Step 2:** Resize the window and check the canvas/UI (Review Focus 5); hide the tab for 10 s and return (Review Focus 1).
- [ ] **Step 3:** Screenshots at the launch, early flight, mid dusk, delivery and the note, for the user.
