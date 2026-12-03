# Paper Plane — Design

*2026-12-03 · status: approved by the author*

## Intent

A calm, beautiful three.js browser game that the author plays for themself. You fly a paper-plane love letter, thrown from an apartment window, across an endless city at golden hour, riding the wind and trying to reach the woman it was written for. The point is the feeling: a slow, lovely, quietly emotional flight. The visuals should be **detailed, lovely and astonishing** (the author's words). Score (distance) is a personal-best motivator, not a competitive one.

## Goals

- Simple controls and calm pacing; a run feels like a breath, not a test.
- Visual richness: a dense, lived-in city, beautiful light, atmosphere, and a sky that changes from golden hour to blue hour as you fly farther.
- An emotional arc with a payoff. Most runs end with a small witty vignette where the letter lands; the rare full-distance run ends with the letter landing in her bag and a warm note.
- Distance-based score, with a best distance saved locally.

## Non-goals

- Leaderboards, accounts, backend, monetization, multiplayer.
- Mobile-first. Desktop browser first; touch steering is nice-to-have.
- Realistic flight simulation (stalls, spins).

## Anti-goals (a failure even if it works)

- Stressful or twitchy: fast obstacles, harsh crashes, flashing UI, loud SFX.
- A generic, flat, "programmer-art" look: untextured boxes, default lighting, no atmosphere.
- A cluttered HUD.
- A mix of mismatched styles.

## Constraints

- three.js, vanilla JS (ES modules), built with Vite. Runs locally with `npm run dev`; `npm run build` produces a static site.
- **All visuals and audio are generated in code.** No downloaded models, textures, or audio files. Procedural textures (canvas or shader) are fine. Web fonts are optional; a self-contained handwriting-style fallback is acceptable.
- 60 fps target on a recent laptop (Apple Silicon MacBook, integrated GPU). Use instancing, merged geometry, chunk streaming, and LOD to keep draw calls low.
- The letter texts live in one editable plain file (`src/content/letters.js` or similar) so the author can rewrite them.

## Approaches considered

- **A. Plain three.js, everything procedural (chosen).** One coherent style; the golden-to-blue fade is controlled through one palette; no licensing; splits cleanly into modules. Trade-off: characters are stylized, not detailed-realistic.
- B. three.js + free CC0 model packs. More detailed props up front, but mismatched styles and palettes, plus downloads to approve.
- C. React Three Fiber. Adds a layer the game doesn't need; it's mostly rendering and physics with minimal UI.

The author picked A.

## Experience, start to finish

### 1. Launch cinematic (~6 s, skippable by click on replays)
- Golden hour. The camera drifts toward an open apartment window: curtains moving in the breeze, a potted plant on the sill, warm interior light.
- A stylized character (simple, readable shapes, no detailed face; clothing and hair suggested by form) folds the last crease, pauses, then throws.
- The camera swings behind the plane and control hands over smoothly, with no cut.
- The first run shows a one-line hint (e.g. "move the mouse to steer · find the wind") that fades out.

### 2. Flight
- **Controls:** mouse position steers (pitch/yaw, with bank following yaw). Arrow keys/WASD are an alternative. Smoothed and forgiving.
- **Physics (arcade glider):** always slowly sinking; diving trades height for speed, climbing trades speed for height; no stalls. A clean throw with no wind help glides ~15–20 s.
- **Wind (what keeps you aloft):**
  - *Updrafts* over rooftops, vents and chimneys: shimmering columns with rising dust motes. They lift the plane.
  - *Wind streams* along streets: soft glowing ribbons with leaves and paper scraps that push you forward.
  - *Crosswinds* in gaps between tall buildings: gentle sideways nudges, shown by fluttering laundry and flags.
  - All wind must be readable at a glance. You learn to read the air.
- **World:** an endless, procedurally generated city (fixed seed, same every run) in streamed chunks along a gently winding path. Varied stretches: dense blocks, open parks, a river with a bridge, rooftop gardens, a plaza. Gentle obstacles: buildings, clotheslines, water towers, cranes, string lights, slow birds, trees. Spacing gets a bit tighter with distance, but never punishing.
- **Detail ("lived-in" city):** windows with varied interiors and curtains, some lit; balconies with plants and laundry; AC units; rooftop water tanks, antennas, solar panels; awnings; streetlights; slow cars; tiny pedestrian silhouettes; birds; drifting petals and leaves; clouds. Detail density goes up close to the camera.
- **Sky and light change with distance, not time:** peach/gold near the start → rose → violet → indigo blue hour near her, with lit windows, streetlights and string lights glowing more as it darkens. One palette system drives sky, sun, fog, ambient, building tints, window glow and post-processing.
- **HUD:** almost empty. Distance in a corner in a soft serif or handwritten style, and a faint warm glow on the horizon where she is.

### 3. Ending: short of her (most runs)
- Touching the ground or hitting something ends the run. The plane crumples softly and drifts down; no harsh crash.
- Where it lands decides a small witty vignette (camera eases to it): e.g. onto a sleeping dog, snatched by a pigeon, into a fountain, stuck to a window someone is cleaning, on a café table, in a tree. Each gets a one-line witty caption ("The pigeon read it. He's flattered, but it's not him.").
- Then a quiet card: this distance, best distance, distance remaining to her, and "fly again".
- Captions also live in the editable content file.

### 4. Ending: reaching her (the true ending)
- She's a fixed distance from the start (**~2 km**, about 2–3 minutes of good flying), on a bench or café table under string lights at blue hour.
- As the plane nears her, guidance gets gentler: a warm glow and a soft final updraft.
- The letter glides into her open tote bag. She notices, unfolds it and smiles. The note appears full-screen as handwriting on paper. It's one of several warm, witty notes, picked at random, from the editable content file.
- The music swells gently. The best distance is recorded, plus a small "delivered" marker on the title screen.

### 5. Sound
- Generated in the browser with Web Audio: soft wind bed (louder with speed), faint city ambience, a gentle generative piano/music-box loop that grows warmer and fuller with distance, paper rustle when banking, a soft "fwip" in updrafts.
- Starts on the first click (browser autoplay rules). Mute toggle.

## Visual direction ("astonishing")

- Stylized, soft, painterly 3D: clean low-to-mid poly shapes with rich lighting rather than flat boxes. Gradient/bevelled building forms, window grids via shader or instancing, ambient occlusion feel, warm rim light from the low sun.
- Atmospheric depth: height fog and distance fog tinted by the palette; layered silhouettes into the haze; volumetric-looking sun shafts at golden hour.
- Post-processing: tone mapping (ACES/AgX), gentle bloom (sun, windows, string lights, wind ribbons), subtle vignette, light film grain, optional subtle depth of field in cinematics.
- The plane: crisp folded-paper geometry with visible creases and faint handwriting lines; it flutters slightly; a faint trail in strong wind.
- Camera: smooth chase camera with lag, gentle FOV widening with speed, slight roll with banks.

## Decided by the author

- Genre and feel: calm, for themself.
- Steering: the player steers the plane; wind is environmental.
- Ending structure: witty vignettes when short, her bag as the true ending.
- Launch: short cinematic.
- Look: golden hour fading to blue hour with distance.
- Tech: plain three.js, everything procedural.
- **Same city every run:** one fixed seed for layout, buildings and wind placement, so routes and winds can be learned and the final approach to her can be hand-crafted. Small random touches per run: birds, cars, pedestrians, lit windows, petals, which vignette variant plays.
- **Difficulty:** once comfortable, a player reaches her about 1 run in 5; rarely in the first few tries. Wind density, updraft strength, obstacle spacing and the final-approach assist are tuned to that target.

## Calls made by Claude (correctable)

- ~2 km to her; the sky is mapped to 0–2 km progress and stays at blue hour past that.
- Reaching her is about distance, not precision aiming: if the plane is still aloft when it gets within her final approach (~1.95 km), a gentle assist curves it into her bag. A calm game shouldn't fail you on a last-second aim.
- After the note, the card offers "fly again" and "keep flying". "Keep flying" continues the endless night city from there, so distance can keep growing past her.
- **Flight path:** the city is a gently winding corridor (an avenue/river route) that streams along a spline. Yaw is limited (about ±35° from the path), and soft "edge winds" gently turn you back if you drift toward the sides. Distance is measured along the path. Her glow sits on the path ahead.
- **Contact:** only the ground, or a head-on hit with a building wall or large solid object, ends the run. Glancing touches (laundry lines, string lights, leaves, birds, building edges at a shallow angle) deflect and slow the plane with a paper flutter and sound, and you recover.
- Mouse steering primary, keys secondary.
- Letter and caption texts in one editable JS file; Claude writes the first drafts.
- Best distance in `localStorage`.
- Vite + vanilla JS; no TypeScript to keep it light.

## Left to the builder

- Exact physics constants, chunk sizes, generation rules, and tuning.
- Shader and post-processing specifics, within the visual direction above.
- Module boundaries and file layout.
- Which specific vignettes are built first (at least 5).
- Performance fallbacks (quality tiers).

---

## Addendum 1 — Street grid, journey bar, richer detail (2026-12-03, after first playable) — approved by the author

Author feedback on the first playable build: (1) more granular detail everywhere: world, characters, props; "more mesmerizing"; (2) show progress toward her; (3) fly over buildings, switch between streets, take turns. The author chose **A: a street grid you navigate** (over "single route with corners" and "keep as is").

### Done already
- Journey bar: a hairline at the top with a tiny paper plane moving from a window mark to a sealed envelope; it fades after 2 km.
- Characters, plane and vignette props: a detail pass is in progress.

### The street grid (replaces the single winding corridor)
- **Fixed city grid in world space.** Streets run along the world X and Z axes. Blocks are roughly 90 × 60 m, streets at least 22 m wide (room to fly calmly), alleys optional. Same seed every run.
- **Guide route to her:** an abstract staircase of straight runs with large rounded corners (radius ≥ 160 m), heading generally −Z, with a 90° corner about every 450–600 m, alternating right and left. It continues procedurally past 2 km for "keep flying". The guide is not a street; it defines progress, districts, the sky palette and where she is.
- **Playable band:** ±140 m either side of the guide, about two to three streets on each side. Past it, soft edge winds turn you back; no walls.
- **Steering:** no ±35° clamp. You can turn freely into cross streets (90°). Only when heading more than ~110° away from the guide do gentle winds ease you back around. Steering stays calm and floaty.
- **Over the rooftops:** strong rooftop updrafts (chimneys, vents, sun-warmed roofs) let you climb over a block and drop into the next street. Building heights vary per street, so some streets are low and easy, others tall canyons. Touching down on a roof still ends the run (roof vignette).
- **Wind per street:** streams run along streets that point toward her, crosswinds blow through cross streets, updrafts sit at intersections and on roofs. Each street has its own character (steady breeze vs. busy updrafts), so choosing a route matters.
- **Turns:** at each guide corner the streets toward her turn 90°. Cutting the corner diagonally over rooftops is a valid, rewarded short cut.
- **Distance / score:** progress = arc length of the guide at the plane's projection (max reached). The journey bar and palette use the same number.
- **Her glow** on the horizon is the compass. It sits in her actual world direction.
- **Districts** follow guide progress as before (residential → old town → park and river with bridges on every street → downtown → café quarter → her plaza at 2000 m → night mix after). The river crosses the grid; the park spans several blocks.
- **Difficulty:** still about 1 in 5 deliveries for a comfortable player, rarely in the first few tries.
- **Performance:** a wider visible area, so world tiles stream by distance, with level of detail: near tiles get full detail, far tiles get simplified massing with the window shader. Still a median under 16.7 ms and ≤ 250 draw calls.

### Richer world detail (author item 1)
More granular, lived-in detail, densest near the camera:
- **Facades:** shopfronts with awnings and painted signs, doorways and stoops, cornices and window lintels, fire escapes, flower boxes, shutters, AC units, drainpipes, balcony plants and laundry, varied brick, stucco and stone.
- **Rooftops:** gardens, chimneys with heat shimmer, skylights, water tanks, antennas, solar panels, pigeons.
- **Street level:** café tables and umbrellas, bikes, benches, bus stops, lamp posts, hydrants, planters, crosswalks, manholes, newspaper stands, market stalls in old town; at dusk, puddle reflections and lit shop windows.
- **Nature and life:** blossom trees shedding petals, park lawns with paths and a pond, boats on the river, birds, pedestrians, cars and a slow tram.
- Everything stays palette-driven, procedural and instanced.

### Calls made by Claude (correctable)
- Block and street sizes, a corner every 450–600 m, the ±140 m band, the ~110° turn-back threshold.
- World tiles with near and far detail levels, instead of chunks along the path.
- The guide route uses large-radius corners so "progress" is unambiguous inside the band.

### Wind, mechanics and design (author item 4, added during the grid rework)
The author asked for better wind mechanics and design. These are Claude's proposals (correctable):
- **Living air:** a shared breeze field (direction plus slow gusts over time, with gentle turbulence) that the plane feels and the city shows. Flags, laundry, awnings, tree crowns, chimney smoke and drifting petals all lean and flutter with the same air, so you can *read* wind from the world, not only from effects.
- **Wind types with clear roles:**
  - *Street breezes* run along streets and carry you forward. The air moves faster where tall buildings squeeze the street (a venturi effect), so canyons are fast but narrow.
  - *Rooftop thermals* are warm rising columns over sunlit roofs and chimneys. They're strong enough to lift you over a block, and fade as dusk cools the city (fewer and weaker late, balanced by more street breezes).
  - *Gusts* are occasional soft pushes that sweep down a street. They're visible ahead as a wave in the ribbons and petals, and they reward a timely turn.
  - *Downdrafts* are gentle sinking air in the shade behind tall towers, shown by falling leaves. They're a soft hazard to steer around, and never a trap.
  - *Crosswinds* blow through cross streets and nudge you sideways at intersections.
- **Feel:** entering wind eases in, not as a step, with momentum so the air carries you a moment after you leave it. Riding a stream gives a slight speed gain and a soft paper "sing" plus a brightening ribbon. Strong lift gives a gentle camera float. All smooth and calm.
- **Visual design:** delicate flowing ribbon lines that follow the streets and curve around corners, swirling motes, petals and leaves; thermals as rising heat shimmer with dust and the odd lifted paper scrap; downdrafts as slowly falling leaves; a subtle airflow streak along the plane's wings while in wind. No white smoke pillars. Everything is palette-tinted and fades with distance.
- **Difficulty:** still about 1 in 5 deliveries. The wind mix should make route choice meaningful (a safe steady street vs. a fast canyon vs. a rooftop thermal hop).

### Paper map (author request, added during the grid rework)
- A small hand-drawn map in a lower corner, like ink on folded, slightly creased paper, in the same warm-paper palette as the UI.
- It shows the streets around the plane (from the world grid), the plane as a tiny folded-plane glyph, and a soft dotted line along the way toward her (the guide route ahead, including the next corner). Her location is a small sealed-envelope mark, or an edge arrow when it's off the map.
- Heading-up: it turns so "up" is always where you're flying.
- Quiet by default: low opacity while flying straight along the route. It brightens gently when a corner is within ~150 m, when you're heading more than ~60° away from her direction, or near the band edge, then fades back. It's visible only during flight and approach. No hard cuts.
- Cheap: a 2D canvas redrawn at ≤ 20 Hz from cached street geometry, with no per-frame allocations and no draw calls in WebGL.
