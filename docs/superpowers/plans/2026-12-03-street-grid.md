# Street Grid + Rich Detail: Implementation Plan

> For agentic workers: implement your task only. The spec addendum ("Addendum 1", end of `docs/superpowers/specs/2026-12-03-paperplane-design.md`) is the authority. No git, no commits.

**Goal:** Replace the single winding corridor with a navigable world-space street grid (rooftop crossings, 90° turns, free steering), and make the city far more detailed, without breaking the game loop, performance or the calm feel.

**Architecture:** `core/path.js` becomes the *guide route*: a staircase of straight runs with large rounded corners. It keeps its API (`pathFrame`, `pathPoint`, `projectToPath`) so progress, palette, her glow and the journey bar keep working. The world switches from chunks-along-the-path to **world-space tiles** with near/far LOD. Flight drops the ±35° clamp for soft turn-back winds.

## Global constraints
- Same city every run (`SEED`), all procedural, palette-driven, calm.
- Median frame < 16.7 ms, ≤ 250 draw calls per frame (now about 100), no frame hitches over ~4 ms from world building (time-sliced, `BUILD_BUDGET_MS`).
- The existing contracts in `src/main.js` stay unchanged: `createWorld(scene)` and its methods (`update`, `getWindSources`, `collide`, `groundHeight`, `surfaceAt`, `roofAt` if used, `apartmentAnchor`, `herAnchor`), `createFlight` and its methods, `FlightState.s` = progress.
- `HER_DISTANCE = 2000`; she is at the guide's s=2000. The apartment is at s=0, origin, facing −Z.
- Another agent is editing `src/story/**` and `src/flight/planeMesh.js` right now. Nobody else touches those.

## Shared values (controller set these in `src/core/config.js` before dispatch)
- `CORRIDOR_HALF_WIDTH = 140` (playable band either side of the guide).
- `TURN_BACK_ANGLE = 110°` (heading away from the guide beyond this gets eased back).
- `GRID = { blockA: 90, blockB: 60, street: 24 }` (m; blockA runs along the dominant guide direction).
- `MAX_YAW_FROM_PATH` is deprecated; flight stops using it.

## Task G-Flight: steering for the grid (owner: src/flight/** except planeMesh.js, tests/flight)
- Remove the hard yaw clamp. Free turning, so a 90° turn into a cross street is comfortable at calm rates.
- Turn-back: when |heading − guide tangent| > TURN_BACK_ANGLE, a gentle yaw bias (wind-like, not a snap) eases the plane back. Edge winds start at |lateral| > CORRIDOR_HALF_WIDTH − 20 and grow smoothly.
- Progress: `FlightState.s` = guide projection with the hint, never jumping across a corner (monotone search near the last s). Main keeps max-reached distance.
- Chase camera: with free turning, look-ahead follows the plane's heading, not the guide.
- Update tests: drop the ±35° clamp test; add turn-back, edge-wind-at-140 and "90° turn completes within ~3–5 s at full input" tests.

## Task G-Layout: grid world (owner: src/core/path.js + tests/core/path.test.js, and src/world/{index,chunks→tiles,districts,windSources,landmarks}.js, tests/world)
- `path.js`: a staircase guide toward −Z with 90° corners every 450–600 m, alternating right and left, radius ≥ 160 m, continuing procedurally past 2 km. Same exports. Update the path tests (the old "≤30° per 100 m" test is replaced by "corner radius ≥160 m" and "projection unique within ±140 m").
- The grid is axis-aligned in world space and snapped so the apartment street and her plaza sit on streets. Tiles (e.g. one block or 100 m squares) stream by distance from the plane, generated deterministically from (tileX, tileZ, SEED). District = `districtAt(s of the tile center's guide projection)`. Only tiles within the band (plus a scenery margin) get buildings; beyond that, far skyline massing only.
- LOD: near tiles (< ~250 m) get full detail; mid tiles get massing + the window shader; far tiles get the skyline. Swap LOD with the existing time-sliced generator approach; don't rebuild every frame.
- Wind sources per tile: streams along streets roughly parallel to the guide, crosswinds in cross streets, updrafts at intersections and on roofs (strong enough to clear the local block height). Street character varies (steady vs. busy).
- Landmarks: the apartment at the origin on a street facing −Z (keep `apartmentAnchor()` values and the room), her plaza at guide s=2000 on an intersection (keep `herAnchor()` and its layout), the river crossing the grid near s≈1080 with a bridge on every street, and the park spanning several blocks (fountain inside).
- Collisions and `surfaceAt`/`roofAt` keep their semantics (roofs return an upward normal and 'roof').
- Uses the detail agent's renderers (next task) for buildings and street props. Emit placements in the contract format below.

## Task G-Detail: rich facades and street props (owner: src/world/{buildings,materials,builder,props,life}.js and a new src/world/streetProps.js; tests in tests/world/detail*.test.js)
- `buildBuilding(b, F, P, C)` keeps its signature and current spec fields. Add optional fields, each with a sensible default when absent: `b.shopfront` (bool; ground floor with awnings, painted signs, lit windows at dusk), `b.roofKind` ('garden' | 'tanks' | 'chimneys' | 'skylights' | 'solar' | 'plain'), `b.fireEscape` (bool), `b.flowerBoxes` (0..1), `b.material` ('brick' | 'stucco' | 'stone' | 'glass').
- Facade detail by distance tier (`b.row` or a new `b.lod`: 0 near, 1 mid, 2 far): cornices, lintels, shutters, drainpipes, AC units, doorways and stoops, balcony plants and laundry, brick/stucco texture variation via the facade shader (cheap procedural, palette-tinted).
- Street props: `streetProps.js` exports `STREET_PROP_KINDS` and `buildStreetProp(kind, placement, P, C, pools)`, where `placement = { x, y, z, rotY, variant }`. Kinds: cafeSet, bike, bench, busStop, lamp, hydrant, planter, manhole, newsStand, marketStall, puddle (dusk reflections), boat, tramStop, mailbox, signpost. Instance or merge everything; the per-tile draw calls must stay flat.
- Life (`life.js`): pedestrians with variety (some with umbrellas or bags), cyclists, a slow tram on one avenue, boats on the river, pigeons on roofs that scatter when the plane passes close, petals from blossom trees. Keep it cheap.
- Rooftops: gardens with planters and string lights, chimney heat shimmer (a small additive sprite), skylights glowing at dusk.

## Contract between G-Layout and G-Detail
- Layout fills `b` with the existing fields plus the optional ones above, and fills `tile.streetProps = [{ kind, x, y, z, rotY, variant }]`.
- Detail renders whatever it gets and ignores unknown kinds safely.
- Both write tests only in their own test files. If a field is missing on either side, defaults keep things working. Add an "Integration notes" section to your report for anything the other side should know.

## Task G-Tune (after the three above): controller integration
- Retune with the bot (`scripts/` from the earlier tuning; update the bot for grid navigation: it may choose streets and climb rooftop updrafts it can see within 120 m) to a 10–25 % delivery rate and a median of 600–1200 m.
- Browser check of the whole loop; perf numbers; screenshots.

## Wind rework (spec section "Wind, mechanics and design")
- **G-Flight** owns `src/core/breeze.js` (the stub with the final signature is in place: `breezeAt(x, z, t, out)` → `{dir, strength, gust}`) and implements it: slow gust waves travelling along the dominant guide direction plus gentle noise turbulence. Flight also owns the new wind mechanics in `flight/wind.js` and `physics.js`: eased entry/exit with momentum, the venturi factor (a source field `squeeze` 0..1 from layout), thermals that weaken with `progress`, downdrafts, gusts from `breezeAt`, the stream speed gain. All wind visuals live in `flight/windVisuals.js`: delicate ribbons that follow the street wind source polylines (`points`) around corners, thermal shimmer with dust and paper scraps, falling leaves in downdrafts, gust waves, and an airflow streak on the plane (attach it as a sibling or child object; don't edit planeMesh.js). Tests: easing and momentum, venturi, downdraft bounded (it can never force a crash from above about 8 m on its own), thermal fade with progress, `breezeAt` deterministic and allocation-free with `out`.
- **G-Layout** emits wind sources in the new shapes:
  - `{type:'stream', points:[Vector3...], radius, strength, squeeze}` (a polyline along a street; may turn corners),
  - `{type:'thermal', center, radius, top, strength}` (sunlit roofs and chimneys; also accept the legacy `'updraft'`),
  - `{type:'cross', center, halfSize, dir, strength}`,
  - `{type:'downdraft', center, radius, top, strength}` (in the lee of towers, never over the only route through).
  Flight must accept both the legacy `{s0, s1, lateral, height}` stream and the new `points` stream during the transition.
- **G-Detail:** flags, laundry, awnings, tree crowns, chimney smoke and petals animate from `breezeAt(x, z, t)` in their shaders or in life.js (pass time as a uniform; evaluate the breeze in the vertex shader via a GLSL port, or per instance on the CPU at a low rate). Keep it cheap.
