# 3D map: research and plan

Research and planning only, 2026-12-30. Nothing in the repo was changed. Prototypes live in
[prototypes/](prototypes/) next to this file (section 7 says what each one is and how to run it).

**Where this fits:** the research behind [docs/spec/map-3d.md](../../spec/map-3d.md), copied into the repo on
2026-12-30. The spec wins where the two differ; [README.md](README.md) lists the differences and how to pick the work up.

Kenny's ask (2026-12-30): "3D map ... We will go with a web assembly module to build this. The player
should be able to enter first person mode, with line of sight working, and a minimal (which is the
normal map) in the corner. We need assets, and the 2D map should be what generates the 3D one."
("Minimal" read as minimap: the existing 2D map, small, in a corner of the first-person view.)

---

## 1. The recommendation, in short

**Build it as a small Rust module compiled to WebAssembly (call it `map3d`), with three.js doing the
drawing.**

- **What the WASM module does:** turns the map a player already gets (walls, doors, raised areas,
  roofs, stairs, lights, placed things) into 3D shapes; paints the player's fog and light into
  textures; keeps the walking camera out of walls; later, finds paths for tap-to-walk. It is tiny
  (the prototype is 41 KB, 16 KB compressed) and builds in under 2 seconds.
- **What stays JavaScript:** the page, the server and every rule. Sight, heights, moves, privacy:
  all still come from `packages/shared/src` and the server, exactly as for the 2D map. The 3D view
  asks the same rules the same questions.
- **What draws:** three.js, which the app already ships for the deluxe dice (313 KB compressed,
  already cached for anyone who rolled deluxe dice).
- **The minimap is the real 2D map**, shrunk into a corner, centred on your token and turned to
  face where you look. No second minimap to build.
- **Line of sight works the same way as in 2D:** the 3D view paints every surface through the
  player's 2D fog (worked out by the shared rules from the camera's eye), and the server still
  decides which tokens a player gets. The 3D can never show a token the 2D wouldn't.
- **Assets:** CC0 only, as now. Every one of the 356 asset keys gets a 3D look from day one (a
  "tabletop piece": a box of the right size with the asset's own 2D drawing on top), and real
  models replace them over time, starting with the 58 Poly Haven models already on Kenny's PC and
  the 40 or so most-used keys.

**Fallback:** if three.js turns out wrong on a phone, the same `map3d` module grows its own small
WebGL2 renderer in Rust (the `glow` crate). The scene data stays the same, so nothing else changes.
A full engine (Bevy) is the last resort: it works on WebGL2, but a minimal Bevy 3D scene measured
**24.7 MB (5.5 MB compressed)** against 16 KB for `map3d`.

**The honest trade-off:** WebAssembly makes the number-crunching about 2 times faster (measured: a
fog update in 0.9 ms against 1.6 ms in plain JavaScript), but those parts were already fast, and the
frame rate is decided by the graphics chip, which gets the same work whichever language prepares it.
A JavaScript-only version would be simpler to change (one language, no Rust, no build step). The
WASM module still earns its place: it is tiny, it keeps all the 3D geometry in one tested box that
Node runs unchanged in tests, and it is the natural home for heavier jobs later. I planned with it,
as asked.

### What the prototypes showed

- A generated dungeon, village, forest, tavern, graveyard and cave rendered in first person in
  headless Chrome, through the repo's own shared rules (`playerFogMask`, `lightPolygons`, `eyeOf`,
  `designToMap`), the WASM scene builder and three.js. Screenshots in
  [prototypes/screenshots/](prototypes/screenshots/).
- **The app's current Content-Security-Policy blocks WebAssembly.** Chrome refuses to compile it
  ("violates the following Content Security policy directive because 'unsafe-eval' is not an allowed
  source"). Adding `'wasm-unsafe-eval'` to `script-src` fixes it (tested with the app's policy word
  for word). This is a required one-line change in `packages/server/src/app.js`.
- **The server would not even serve a `.wasm` or `.glb` file today:** `serveWebPage` in `app.js`
  skips any file whose extension isn't in `CONTENT_TYPES`.
- Scene building: 1 to 1.6 ms per map in the browser (worst 60 x 60 map: 6,166 triangles of walls,
  floors, raised areas and roofs, at most 9 draw calls).
- The fog self-check (the fix for the old "fog drew nothing on the phone" problem) worked in every
  run: the texel under the player's own token read 255 (seen) on the CPU and again from the GPU.
- Fog update per step: shared sight rules 0.4 to 1.5 ms on average (worst 11 ms in the dark), WASM
  painting 0.3 to 0.9 ms, on this container's processor. A weak phone is maybe 3 to 5 times slower:
  still fine a few times a second.
- Phone-sized view (412 x 915) with 799 props: 22 ms a frame on SwiftShader (a software renderer
  with no graphics chip, so only useful for comparisons; a real phone GPU is much faster at this).
- A phone check page (Stage 0) works and reports everything the 3D view needs, in one tap.

### The stages (each one ships on its own)

0. **Groundwork and the phone check page**: CSP and file types, the `map3d` crate and its build, a
   public `/3d-check` page Kenny opens on his phone.
1. **Look around in 3D**: walls, doors, floors, heights, roofs, fog, lights, sky, the minimap; the
   player looks from their token's eyes, the DM flies freely.
2. **Walk**: keyboard and mouse, phone joystick, moves sent through the server's checks, doors,
   other tokens as standing cards, pings, loot and links.
3. **Assets**: real CC0 models for the most-used things, tabletop pieces for the rest, plant cards,
   per-asset heights in the creator, a per-map 3D settings box.
4. **Mood and comfort**: weather, water and lava, flickering light, quality levels, comfort
   settings, the DM's 3D "view as" a player.
5. **Later, optional**: seeing over walls from above (a rule change that helps 2D too), sharper
   floors, GPU-compressed textures if phones need them, spell shapes in 3D.

### Decisions for Kenny (defaults in brackets)

1. Let the page work out fog from the 3D camera, like it already does for a dragged token [yes].
2. Build the 3D on the page from a small player-safe description of the map [yes, rather than the
   server sending finished 3D shapes].
3. Realistic assets to match the 2D art [yes], or cartoony low-poly packs everywhere (lighter).
4. Send moves while walking every half second and when you stop [yes].
5. Attacks, spells and templates in 3D v1: a "switch to 2D" button [yes, 3D targeting later].
6. Commit the models to the repo like the 2D art (about 4 to 6 MB more) [yes].

### The biggest risks

- **Kenny's phone.** The 2D page-drawn fog once drew nothing on his phone and the cause was never
  found. The 3D view leans on the same kind of drawing. Stage 0's check page and the built-in
  self-check (refuse 3D rather than show everything) are the answer, but only a real phone test
  says it works.
- **Speed on the weakest phone** (a Galaxy A20e: Mali-G71 MP2, 3 GB, 720 x 1560). Unmeasured until
  the check page runs on it. Plan: lower resolution, few draw calls, models with few triangles.
- **Server traffic while walking.** Each move makes the server send whole map documents to everyone.
  Walking sends more moves than dragging. Hence the half-second rhythm.

---

## 2. Words used in this report

| Word | Meaning here |
|---|---|
| WebAssembly (WASM) | A compact program format browsers (and Node) run at near-native speed. Written in another language (here Rust) and compiled. It can't touch the page or WebGL by itself; JavaScript passes it numbers and reads numbers back. |
| WebGL2 | The browser's way to use the graphics chip (GPU). Every phone we care about has it (iOS since Safari 15). |
| WebGPU | WebGL's successor. Not on the Galaxy A20e (Chrome needs Android 12+ for it), so not usable here. |
| Triangle | 3D shapes are made of triangles. A box is 12. Phones can draw maybe 100,000 a frame comfortably. |
| Draw call | One "draw this batch" order to the GPU. Each costs time on the CPU, so phones want few (under about 60 a frame). |
| Instancing | Drawing many copies of the same thing (800 chairs) in one draw call. |
| Texture | A picture wrapped onto shapes. Also used as a lookup table (the fog texture: one byte per spot on the map). |
| Shader | The tiny program the GPU runs for every corner and every pixel. Ours looks up the fog and light for each pixel. |
| Frame time | How long one picture takes. 33 ms = 30 frames a second, 16.7 ms = 60. |
| LOD (level of detail) | Simpler versions of a model for when it's far away. |
| Frustum culling | Not drawing what is outside the camera's view. |
| Card (billboard) | A flat picture standing upright and turning to face you, like a cardboard standee. |
| glTF / .glb | The standard file format for 3D models (.glb is the one-file version). |
| meshopt | A way to squeeze model files (and to simplify models to fewer triangles). |
| KTX2 | A texture format that stays compressed on the GPU (uses less memory than a WebP once loaded), at the cost of a 204 KB decoder. |
| PBR | "Physically based" materials: colour plus extra maps (bumps, shininess) so light looks real. |
| CSP | Content-Security-Policy: the header that tells the browser what the page may run. |
| Pointer lock | The browser hides the mouse pointer so moving the mouse turns the view (like a game). Not on iPhones. |
| SwiftShader | A software stand-in for a GPU. The headless browser here used it, so its frame times only compare runs with each other. |

---

## 3. Findings, question by question

### 3.1 Which WebAssembly stack

#### What must run where

| Part | Where | Language | Why |
|---|---|---|---|
| Sight, heights, moves, who sees which token | server and shared rules | JavaScript (unchanged) | The rules already exist and the server's privacy decisions must stay the one source of truth. |
| The player's fog from the camera's eye | page, shared rules | JavaScript (`playerFogMask`) | The same code the 2D page uses for a dragged token. Two copies of the sight rules would drift. |
| Turning the map into 3D shapes | page (and Node in tests) | **WASM** | Pure geometry, no rules, no secrets. Fast, tiny, testable. |
| Painting fog and light into textures | page | **WASM** | Pixel loops: what WASM is best at. Fail-safe by design (starts hidden). |
| Camera collision (sliding along walls) | page | **WASM** | Small geometry job next to the walls it already holds. |
| Tap-to-walk path finding (Stage 2) | page | **WASM** | Grid search on the walls; the server still checks the move. |
| Drawing (GPU calls, models, textures) | page | JavaScript (three.js) | WebGL is reached through JavaScript anyway; three.js is in the repo and well known. |
| Controls, buttons, minimap, live updates | page | JavaScript | The page's own job; reuses `map/map.js`, SSE, `page/dom.js`. |

#### The options compared

| Option | Download (compressed) | Weak Android / iOS | Fit with the page | Upkeep by future sessions | Licence | Verdict |
|---|---|---|---|---|---|---|
| **A. Rust core (no crates, plain exports) + three.js draws** | 16 KB WASM + three.js 313 KB (often already cached) + GLTFLoader 22 KB | WebGL2 only; three.js is tuned for phones | Canvas inside the Map tab, page buttons over it, SSE untouched | Rust for one small crate; three.js very well known; committed `.wasm` so Kenny's PC never needs Rust | MIT / Apache-2.0 | **Recommended** |
| B. Rust + own WebGL2 renderer (`glow` 0.18, `web-sys` 0.3.108) | Probably 150 to 400 KB (not built) | Same GPU work as A, so the same speed | Good: draws into a canvas we hand it | We'd write and keep our own renderer (models, textures, picking): several times more code | MIT / Apache-2.0 | **Fallback** if Kenny wants the drawing in WASM too |
| C. `three-d` 0.19 (Rust renderer) | Not measured, a few hundred KB likely | Its README: breaking changes until 1.0, mobile not tested regularly | Owns more of the loop | Small community (about 1.7k stars) | MIT | No |
| D. Bevy 0.20.1 (WebGL2 feature) | **Measured: 24.7 MB raw, 5.5 MB brotli** for one box, a light and a camera | Works on WebGL2, but WebGPU is its main path; heavy start-up | The engine owns canvas, input and assets; map, fog and tokens would be pushed in through bindings | First build 8 min 17 s on 4 cores, 577 crates; slow for sessions with time limits | MIT / Apache-2.0 | No |
| E. Godot 4.6 web export | About 6.3 MB total for a test project (Godot-Web-LoadingTest) | WebGL2 "Compatibility" renderer; single-threaded export possible since 4.3 | A separate app inside a canvas; our rules, fog and buttons would be rebuilt or bridged | An editor project and export templates; long loads | MIT | No |
| F. C/C++ raylib or sokol (Emscripten) | sokol very small, raylib medium (not measured) | Fine on WebGL2 | Good, like B | C or C++ in a JavaScript repo (HANDOFF already advises against rewrites in C/C++); a second toolchain | zlib | No |
| G. Filament (npm `filament` 1.53.4) | Several MB (not measured) | Heavy PBR engine, hard on a Mali-G71 | Own loop | npm package last published August 2024 | Apache-2.0 | No |
| H. AssemblyScript 0.28 (TypeScript-like, built by npm) | Similar to A | Same as A | Same as A | No Rust: builds anywhere npm runs, even Termux; but a younger language that sessions know less well | Apache-2.0 | **Second choice for the core** if Kenny doesn't want Rust |
| I. JavaScript only (no WASM) | 0 | Same as A | Same as A | Simplest | n/a | Simpler, but Kenny chose WASM |

Notes behind the table:

- **Why the engines lose:** they all want to own the canvas, the input and the assets, so the
  map, fog, tokens and live updates would live twice (once in the page, once in the engine) and be
  kept in step through bindings. And the downloads: 5.5 MB for Bevy's empty scene, on a phone that
  may be on mobile data.
- **Why WASM drawing doesn't add speed:** in a browser, WASM can't call WebGL directly. Every GPU
  command still goes through JavaScript glue, and the GPU is the bottleneck on phones. Option B is
  about control, not frame rate.
- **WebGPU is out:** Chrome on Android needs Android 12+ and a supported GPU for it; the A20e tops
  out at Android 11 (One UI 3.1). Everything must work on WebGL2.
- **iOS:** WebGL2 since Safari 15, `'wasm-unsafe-eval'` since Safari 16, no pointer lock on iPhone
  (touch controls instead). The old iOS 14 instancing slowness (WebKit bug 218949) was fixed in iOS 15.
- **Threads, SharedArrayBuffer, COOP/COEP:** not needed. `map3d` is single-threaded and its jobs take
  about a millisecond. (The app already sends `Cross-Origin-Opener-Policy: same-origin`; full
  "cross-origin isolation" would also need `Cross-Origin-Embedder-Policy`, which we avoid.)
  If fog painting ever needs to move off the main thread, a plain Worker with transferred buffers
  works without any of this.
- **Plain exports, no `wasm-bindgen`:** the prototype exports C-style functions (`alloc`, `build`,
  `fog`, `light`, `walk`) and JavaScript reads the results straight out of the module's memory as
  typed arrays. No generated glue, so the same file loads in the browser and in Node tests.

#### Build, serve, test

- **Source:** `packages/map3d/` (a Rust crate: `Cargo.toml`, `src/lib.rs`, no dependencies) with a
  `build.mjs` that runs `cargo build --release --target wasm32-unknown-unknown`, then `wasm-opt -Oz`
  (the `binaryen` npm package, so no extra install), and copies the result to
  `packages/web/public/map/3d/map3d.wasm`.
- **The built `.wasm` is committed** (41 KB). Kenny's PC, laptop and phone never need Rust;
  `npm run restart` works as today. A test hashes `packages/map3d/src/` and compares it with a hash
  stored beside the `.wasm`, so a forgotten rebuild fails the tests instead of shipping stale code.
  Cloud sessions have `cargo` 1.100 (checked here); the WASM target installs with
  `rustup target add wasm32-unknown-unknown` in seconds.
- **The module reports its own version** (`abi_version()`), and the page refuses a mismatch, because
  Cloudflare keeps old `.js` for hours (HANDOFF gotcha) while it doesn't cache `.wasm` at all by
  default: a new `.wasm` with an old page script must fail safely, not draw nonsense.
- **Server changes:** add `'.wasm': 'application/wasm'` and `'.glb': 'model/gltf-binary'` to
  `CONTENT_TYPES` (otherwise `serveWebPage` silently skips the files); serve them compressed and
  cached like the art (`sendCached`); add `'wasm-unsafe-eval'` to `script-src`. That keyword allows
  compiling WebAssembly only; scripts still load only from the site itself. (The page's
  `pageVersion` fingerprint already hashes every file in `public/`, so a new `.wasm` counts as an
  update automatically.)
- **three.js add-ons:** `GLTFLoader.js` imports from the bare name `'three'`. The page can't use an
  import map (that's an inline script, which the CSP forbids), so the server serves the add-ons
  with that one import rewritten to `/vendor/three/three.module.js`, next to the existing
  `VENDOR_FILES`.
- **Cloudflare:** its default edge cache covers `.js`, `.css`, `.webp` and others but not `.wasm`,
  `.glb` or `.ktx2`; those come from Kenny's server with ETags (cheap 304 answers).

#### Licences

Rust and its standard library: MIT/Apache-2.0. three.js: MIT. binaryen: Apache-2.0. Nothing in the
recommended stack restricts a private or self-hosted app.

### 3.2 Generating the 3D from the 2D map

There is no 3D editor. The 3D is made from what the 2D map already holds, plus a few small
per-map and per-asset settings.

#### What the 3D is made from

| 3D part | Comes from | Notes |
|---|---|---|
| Ground | The map picture (imported maps) or a new **floor-only picture** (creator maps) | Creator maps' normal picture has walls, standing props, shadows and labels painted in. The server draws a second picture with only floors, paths and things lying on the floor (`drawDesign` with walls, layers 1 and 2, the look and labels turned off). |
| Walls | Player view `walls` (blocking lines) + new scene list (type and style) | Imported maps: kinds `wall` and `low` only, so a per-map wall style (default stone). |
| Doors | Player view `doors` (`open`, `locked`) | Door leaves are drawn separately so opening one never rebuilds the scene. |
| Raised areas, pits, bridges | Player view `raised` (`points`, `height`, `bridge`, `sheer`) | Pits are negative heights. |
| Stairs and ladders | Player view `climbs` | Built as steps or rails and rungs. |
| Roofs and ceilings | Player view `roofs` (`points`, `height`, `material`) and `map.ceiling` | |
| Lights | Player view `lights` through `lightPolygons` (already cut by walls) | Painted into a light texture; no shadow maps needed. |
| Placed things | New scene list (from the design, made player-safe) | Kind, place, size, turn, tint, layer, height. |
| Fog | `playerFogMask` (shared) from the camera's eye, `fog.explored` for memory | Section 3.3. |
| Tokens | Player view `tokens` (already filtered by the server) | Standing cards (section 3.4). |
| Mood | The design's `look.mood` (day, dusk, night, gloom) and `fog.dark` | Sky colours, sun, ambient light. |
| Weather | `map.weather` (rain, snow, mist) | Particles near the camera; mist as distance fog. |

#### Each feature, and how it is built

- **Walls with openings.** Each wall line becomes a thin box (1 ft thick in the prototype) from the
  ground to the wall's top (`wallTopAt`, `map.wall_height`, 10 ft by default). Openings are cut by
  type: a **door** leaves a lintel from 7 ft up; a **window** leaves a sill (0 to 3 ft) and a lintel
  (7 ft up); an **archway** leaves a lintel from 8 ft up; a **low wall or fence** is 3 ft. Curved walls
  (`arc`) arrive as several straight pieces (`wallPoints`). Styles (stone, brick, wood, cave,
  palisade, hedge, iron, ruin) pick the wall texture, tiled every 6 ft.
- **Swinging doors.** A closed door is a leaf in the doorway; an open one is swung 90 degrees from its
  hinge end. When a live update flips `open`, the leaf turns over about 0.4 s. Locked doors look the
  same (the server answers "It's locked." when you try).
- **Secret doors** are drawn as plain wall until the player's view includes them as a door. The
  builder cuts any door that appears in `view.doors` out of a straight wall it lies on, so a found
  secret door opens up in place without the scene ever marking it beforehand (section 3.8).
- **Raised areas:** a flat top at the height and sides down to the ground (the top shows the floor
  picture). **Pits:** the floor at the negative height with sides facing inwards, and a hole cut in
  the ground. **Bridges:** a 1 ft deck at the height with nothing underneath, so you can walk under.
  **Sheer** edges just look like cliffs; the rule effect is the server's.
- **Stairs:** steps about 0.75 ft high, 4 ft wide, from one end to the other. **Ladders:** two rails
  and rungs.
- **Roofs:** a slab at the roof height; four-cornered roofs get a gable (ridge at 0.45 of the short
  side). Inside a building you see the roof from below, which works as a ceiling. Roof materials
  (thatch, shingles, slate, clay tiles, stone) pick the texture. **Ceilings** (`map.ceiling`): one
  plane over the map; under a ceiling there's no sky, so hidden parts are black.
- **Water and lava:** v1 keeps them in the floor picture and adds a gentle moving shimmer on those
  squares (the shader knows which squares are water from a small mask). Later: a real water surface
  a little below the floor, lava glowing.
- **Paths** (roads, rivers, tracks): stay in the floor picture.
- **Placed things:** see section 3.6. Things lying on the floor (layer 0, 82 of the 356 keys) stay in
  the floor picture. Standing (238) and overhead (36) things become models, tabletop pieces or cards.
- **Lights and mood:** the light texture comes from the same `lightPolygons` the 2D night view uses,
  so any number of lights costs the same (this is how we avoid real-time shadows, which even Foundry's
  3D Canvas limits to 2 or 3 lights). Day: sky gradient and a soft sun. Dusk and gloom: warmer or
  greyer. Night or darkness: near-black ambient, light pools, darkvision in grey.
- **Weather:** rain streaks or snowflakes in a box of about 2,000 particles that follows the camera
  (one draw call); none under roofs or ceilings. Mist: distance fog in the sky's colour.
- **Multi-floor buildings:** the app already models these as separate connected maps joined by
  stairs links (`to`). The 3D shows one map at a time, like the 2D. A link shows as a glowing marker
  and does what the 2D link does. Showing the floor above and below at once (what Foundry needs the
  "Levels" module for) is out of scope.

#### Imported pictures

Walls, doors, raised areas, roofs and stairs are drawn on imported maps too, so they get real 3D
walls standing on the painted ones. Painted furniture stays flat on the floor. That's honest: the
picture has no heights. HANDOFF's parked idea (2026-10-07) of a small free depth-guessing AI (Depth
Anything V2 Small, on the server) could later lift painted furniture off the floor; it is not in
this plan.

#### Where the conversion runs, caching, and live changes

- **Recommended: on the page, in WASM**, from the player's view plus a small new "scene" list from
  the server. Building takes 1 to 2 ms, the download is small (the scene list is 10 to 90 KB), and a
  DM edit rebuilds instantly. This is drawing, not rules: it decides nothing about who sees what.
  (The alternative, the server running the same WASM in Node and sending finished shapes, fits the
  "clients are display-only" rule more literally but sends up to 450 KB of shapes per map. Decision 2.)
- **The scene list is cached per map version** on the server (hashed; ETag), per role (DM or player).
  The map's view carries the hash; when it changes, the page fetches the new list.
- **Live changes:** a DM edit to walls or the design changes the hash and the page rebuilds. Doors,
  lights and tokens don't touch the scene: a door flip just turns its leaf, a light change repaints
  the light texture, a token move moves its card.

#### Design format additions (small)

- `tall` (feet) on each built-in asset in `ASSETS` (shared), with sensible defaults (tables 3 ft,
  bookshelves 7 ft, oaks 25 ft...), and an optional `tall` on a placed asset to override it. The
  creator's asset panel gets a Height box. (Visual only at first; later the rules could use it for
  cover.) Poly Haven's own model sizes (already measured by `scripts/art/render-props.js` in
  `meta.json`: width, depth, height in metres) give true heights for the 58 models.
- A per-map `view3d` setting: 3D on or off (DM's choice), wall style for imported maps, sky (auto,
  day, dusk, night, none). Wall height and ceiling already exist (`map.wall_height`, `map.ceiling`).
- Nothing else. Everything else comes from the 2D map.

#### How big the scenes get (the repo's own generators)

Counted by running all 18 generators at their default size and at 60 x 60 (seed 7). Full table in
[prototypes/measurements/map-stats.tsv](prototypes/measurements/map-stats.tsv) and
[triangles.tsv](prototypes/measurements/triangles.tsv). No generator makes heights or roofs yet, so
the 60 x 60 runs add 150 synthetic raised areas and 150 roofs (about 3,600 triangles) as a worst case.

| Map | Size | Design walls | Wall pieces in the map | Placed things | Lights | Static triangles | Props drawn |
|---|---|---|---|---|---|---|---|
| Dungeon | 40 x 30 | 87 | 219 | 89 | 20 | 1,262 | 63 |
| Dungeon | 60 x 60 | 143 | 335 | 118 | 29 | 5,522 | 90 |
| Cave | 60 x 60 | 187 | 811 | 131 | 3 | 5,472 | 82 |
| Village | 40 x 30 | 80 | 184 | 153 | 11 | 982 | 148 |
| Tavern | 60 x 60 | 43 | 59 | 800 (the cap) | 36 | 4,212 | 799 |
| Forest | 60 x 60 | 0 | 44 | 800 | 0 | 3,602 | 783 |
| Graveyard | 60 x 60 | 15 | 1,335 | 642 | 4 | 3,782 | 393 |
| Mine | 60 x 60 | 249 | 321 | 332 | 63 | 6,166 | 308 |
| Castle | 44 x 36 | 69 (165 pieces) | 306 | 105 | 9 | 2,352 | 82 |

What this says: **walls, floors, heights and roofs are cheap** (at most about 6,000 triangles in 9
draw calls, built in about a millisecond). **Placed things are the whole cost:** up to 800 per map,
9 to 38 different kinds. 227 of the 356 keys appear in generated maps; the most used are tree
(1,077 across all maps), pine (713), birch (685), stool (376), tombstone (360), grave (359), chair
(320), bush (302), undergrowth (259), mine support (236) and rocks (195). Real models at 500
triangles each would make 400,000 triangles for 800 things, far too many for a phone, so: one draw
call per kind (instancing), simpler versions far away, cards for distant trees, nothing outside the
view or beyond the fog.

### 3.3 Line of sight in first person

#### How it works

1. The page works out the player's 2D fog from the **camera's eye** with the shared rules
   (`playerFogMask`, the same function the 2D page uses while a token is dragged).
2. `map3d` paints it into a map-sized texture, one byte per spot: 0 never seen, 96 seen before
   (memory), 160 glimpsed, 255 in sight. It **starts at 0**, so a failure to paint shows nothing,
   never everything.
3. Every surface's shader looks up its own spot on the map in that texture (nudged 0.6 ft out from
   the surface, so a wall face counts as the floor in front of it) and is drawn normally, dimmed
   (memory), or hidden. "Hidden" is painted the colour of the sky behind it in that direction, so
   unexplored parts simply vanish into the sky instead of looking like black cut-outs. Underground
   or in darkness, hidden is black, like the 2D.
4. The GPU's own depth test does the rest: a wall in front hides what's behind it, a cliff hides the
   ground below it.

```glsl
float seen = texture(fog_tex, (world.xz + normal.xz * 0.6) / map_size_ft).r;
vec3 hidden = sky_colour(view_dir);          // or black under a ceiling or in darkness
if (seen < 0.25) colour = hidden;            // never seen
else if (seen < 0.5) colour = mix(hidden, colour * 0.4, 0.75);   // seen before: dim memory
```

**It follows the DM's fog setting** (`fog.map`): `dark` hides unexplored parts as above, `grey`
draws them greyed and dimmed, `shown` draws them normally. Tokens outside sight are never sent in
any of the three.

#### The self-check (the phone lesson)

HANDOFF records that page-drawn fog once showed nothing on Kenny's phone and the cause was never
found. The 3D view checks itself before it shows anything:

- the fog texel under the player's own token must read 255 on the CPU, and
- a 1 x 1 test render on the GPU, reading that same texel through the real shader path, must read
  255 back.

If either fails, the 3D view says so and stays closed; the 2D map is untouched. Both checks passed in
every prototype run, and the phone check page runs the same probe.

#### Never more than allowed

- **Tokens:** only those in the player's view (the server's `canSeeToken`, hidden, invisibility,
  heights). On top of that, each token card also looks up the camera's fog, so a token the server
  sent for the token's last confirmed square but that the camera can't see right now stays hidden.
- **Static things** (walls, floors, props): players already get the whole picture and the wall
  layout (Kenny accepted that a determined player can see them in the browser), so the fog here is
  about the experience, not secrecy. Section 3.8 covers what the new scene list may contain.

#### Where 3D and the 2D rules disagree, and what wins

| Case | What the 2D rules say | What 3D would naturally show | v1 behaviour |
|---|---|---|---|
| Flying high over a 10 ft wall | Walls block sight at any height ("Not yet: seeing over walls from above") | You'd see over it | Rules win: beyond the wall stays hidden (looks like mist from above). Stage 5 offers the rule change, which fixes 2D too. |
| A tall tree or tower behind a wall | Its spot is hidden | Its top pokes over the wall | Hidden (vanishes into the sky). Roofs are the exception, as in 2D where roofs are drawn above the fog. |
| Raised areas and cliffs | `heightShadows` approximate what an edge hides | Real geometry hides it exactly | 3D skips `heightShadows` and lets the geometry hide the ground. Tokens are still filtered by the server with heights, so nothing extra can show. |
| A big prop that doesn't block in the rules | You see past it | It hides what's behind | 3D shows less (fine); the minimap still shows the token. |
| A prop that blocks in the rules (`blocks: wall`) | Hidden behind it | Thin things look see-through | Hidden; props are checked against the fog by points around their edge, so the prop itself stays visible. |
| Low walls and windows | Kind `low`: you see over and through; a flyer passes above 5 ft (`LOW_WALL_FT`) | A window has a solid wall above it | The camera may only go where both the 3D shapes and the server allow, so it never walks somewhere the server will refuse. A flyer can't slip over a window wall in 3D. |
| The camera ahead of the server | The server filters tokens for the token's confirmed square | The camera has walked on | Newly seen ground appears at once; newly seen tokens appear when the move is confirmed (a fraction of a second later). Never earlier than allowed. |

#### Explored memory, darkness, heights

- **Memory:** `fog.explored` (the server's 128-cell grid per player) paints the dim 96 level. The
  server updates it on confirmed moves, as now.
- **Darkness:** the fog already includes darkvision, blindsight and lit areas (`sightOf`). The light
  texture says where it is lit; seen-but-unlit spots (darkvision) are drawn grey and dimmer.
- **Eye height:** the camera sits exactly at `eyeOf(token)` (ground, plus elevation, plus the
  creature's eye height), the same number the rules use.

#### Speed (measured)

Warm runs in headless Chromium on this container, a 40 x 30 dungeon with 219 wall pieces and 20
lights, 20 places beside its doors:

| Step | Daylight | Darkness (darkvision and torches) |
|---|---|---|
| Shared sight rules (`playerFogMask`) | 0.4 to 0.6 ms on average, worst 2.1 ms | 1.3 to 1.5 ms on average, worst 8 to 11 ms |
| Painting the 1024-wide fog texture (WASM) | 0.35 ms | 0.90 ms |
| The same painting in plain JavaScript | 0.52 ms | 1.56 ms (same result, byte for byte) |
| Light texture (only when lights or doors change) | 3 to 23 ms | 15 ms |

A phone processor is maybe 3 to 5 times slower, so a fog update costs about 5 to 25 ms there. The
fog only changes when the eye moves (turning doesn't change it: the 2D fog is all-round), so
updating when the eye has moved a foot, at most about 8 times a second, keeps it well inside a
frame. (The first version of the WASM painter took 24 ms in the dark; limiting each shape to its own
rows and columns brought it to 5 ms in the browser and 0.9 ms warm.)

### 3.4 First-person play

#### Entering and leaving

- A **3D** button on the map bar (players: only when they have a token on this map; DM: always,
  unless the map's 3D is turned off). It opens the 3D view over the map stage, full screen on phones
  (`map/full-screen.js` already exists), with the 2D map shrinking into the corner.
- **Leave:** the **2D** button, `Esc` twice on a PC (the first releases the mouse), or tapping the
  minimap and choosing "Back to 2D".
- The 3D view remembers per map whether you were in it.

#### The DM

- **Free camera:** fly anywhere, no collision, everything visible (hidden tokens marked as on 2D,
  secret doors outlined).
- **3D view as a player:** the existing View as... (`GET .../maps/:mid?as=<id>`) gives exactly a
  player's view; the 3D view puts the camera at that player's token. Look only, as in 2D.

#### Controls

| | PC | Phone |
|---|---|---|
| Walk | `W A S D` or arrows | Thumb stick, bottom left |
| Look | Mouse with pointer lock (click the view to lock, `Esc` to release); or hold the right button and drag | Drag anywhere on the right |
| Use (door, loot, link) | Click it, or `E` facing it | Tap it |
| Walk to a spot | Double-click the floor | Tap the floor (a path is found around walls) |
| Turn round fast | `Q` / `E` 90 degrees (optional) | Snap-turn buttons (optional) |
| Map | `M` swaps 3D and the 2D map | Tap the minimap |

#### Moving the real token

The camera walks smoothly; the token's real position is the server's.

- The camera slides along walls (WASM `walk`), never through them, and can only go where both the 3D
  shapes and the rules allow.
- While walking, the page collects the squares it passes. Every half second, and when you stop for
  300 ms, it sends one move with those squares as waypoints:
  `PATCH /campaigns/:cid/maps/:mid/tokens/:tid { x, y, path: [[x, y], ...] }` (up to 50 waypoints;
  the server already checks each leg: walls, flying over walls, roofs, cliffs, fight movement,
  opportunity attacks, followers).
- If the server refuses (a wall the 3D didn't know, out of movement in a fight), the camera glides
  back to the token's real square, with the server's message, as the 2D map does after a refused drop.
- In a fight the remaining movement shows in the corner and walking stops when it runs out (the
  server's `pathCost` decides).
- Other players see the token move along the path, smoothed, on both 2D and 3D.

```js
function on_camera_moved(eye, now) {
  const square = square_of(eye);
  if (!same_square(square, last_square)) { path_since_send.push(centre_of(square)); last_square = square; }
  if (path_since_send.length && (now - last_send >= 500 || still_for(300))) send_move(path_since_send);
}
```

Why half a second: each accepted move makes the server send whole map documents to everyone on the
map over SSE (tens of KB each). Walking continuously at four squares a second would multiply that
traffic; a whole-route send on stop alone would make newly seen tokens wait too long.

#### Other tokens

- **Standing cards** with the token's picture (`GET .../tokens/:tid/picture`), on a coloured base
  ring (players, allies, enemies as in 2D), sized by creature size, turning to face you, lifted with
  a shadow when flying. Name and health as the 2D shows them to that viewer.
- 3D figures need a model per creature; there are good CC0 packs (KayKit, Quaternius), but that is a
  later choice for the DM per token, not v1.

#### Doors, links, loot, pings

- **Doors:** tap or click a door within reach: `POST .../doors/:wid/toggle` (the server checks
  reach, a square and a half, and locks). The leaf swings when the update arrives.
- **Links to other maps:** a soft glowing marker; using it does what the 2D link does.
- **Loot:** tokens with loot show the 💰 marker; near it, the same **Take...** button as 2D.
- **Pings:** a ping (the server's `signal` event) shows as a short beam of light at that spot (if in
  sight) and on the minimap as now.

#### What works in 3D v1 and what says "switch to 2D"

- **In 3D:** moving (with fight costs and opportunity attack prompts, which are page dialogs
  anyway), doors, loot, links, pings, seeing everything, the turn order and your sheet.
- **Switch to 2D (one tap):** attacks and spells from the map, templates and areas, measuring,
  drawing routes, the DM's editing tools. A later stage can add tapping a token card to attack and
  spell shapes drawn on the 3D ground.

#### Comfort settings (⚙ in the 3D view, remembered per device)

Field of view (60 to 100 degrees; 75 on PC, 70 on phone), look speed, invert up and down, smooth or
snap turning, walking speed, head bob (off), a darkened edge while moving (off; helps motion
sickness), reduced motion (door swings instant; follows the system setting), quality (Auto, High,
Low). Auto works like the deluxe dice: it steps the resolution down (100, 75, 60, 50 percent) when
frames are slow and back up when there's room.

### 3.5 The minimap

Reuse the real 2D map, not a copy:

- Entering 3D adds a class to the Map tab that moves `#map-view` (the whole 2D stage with fog,
  tokens, pings, roofs, live updates) into a corner box. `map/map.js` keeps working as it is.
- The page centres it on the player's token and turns it so the way you face is up, using the view
  state the 2D map already has (`state.view.x`, `y`, `k` zoom and `r` turn), about 10 times a second.
  A view cone (one small SVG) shows where you look.
- **Size:** PC about 280 px square, bottom right; phone about 40 percent of the short side, top right
  (the thumb stick is bottom left). About 12 squares across by default; `+`/`-` on it to zoom.
- **Interactions:** tap or click to swap the big view between 3D and 2D; long-press to ping there.
  Dragging tokens on the small map is off (too easy to do by accident); in 2D-big mode everything
  works as normal.
- The prototype's minimap (a quick canvas version) showed the idea works: the fog wedge and the view
  cone line up with the 3D view in every screenshot.

### 3.6 Assets

#### What there is

- In the repo (CC0, `packages/web/public/art/`): 29 floor textures (about 860 KB), 8 wall textures
  (196 KB), 58 top-down prop pictures rendered from Poly Haven models (612 KB), credits in
  `art/CREDITS.md`, the build script `scripts/art/build.js` that refuses anything not CC0.
- On Kenny's PC (`D:\Code\map-assets`, with `manifest.json`): 347 Poly Haven models and 131 textures,
  the sources of the above.
- The asset keys: 356 in 14 groups. 82 lie on the floor (layer 0), 238 stand (layer 1), 36 are
  overhead (layer 2: trees, chandeliers, hanging nets). 31 block like walls, 96 are low, 33 give light.

#### How each key looks in 3D

| Tier | What | Keys | Cost |
|---|---|---|---|
| Floor | Stays in the floor picture | The 82 layer-0 keys (rugs, blood, cracks, flowers, graves, lily pads...) | Free |
| Tabletop piece (from day one, for everything) | A box of the asset's footprint and height, with the asset's own 2D drawing on top (`drawAsset`, shared) and its tint on the sides | All 274 standing and overhead keys, and DM uploads | 12 triangles each, one draw call per kind |
| Shape | A simple textured shape built by `map3d` from a one-line recipe (cylinder pillar in stone, box crate in wood, cone stalagmite in rock...) | Pillars, crates, stalagmites, sarcophagi, altars, pews, bollards, tombstones... (about 60) | Tens of triangles |
| Card | Two crossed pictures with see-through edges | Undergrowth, ferns, reeds, crops, vineyard rows, webs, fire | 4 triangles |
| Model | A real CC0 model, simplified | The 58 Poly Haven picks (tables, chairs, beds, barrels, lanterns, rocks, ships...), then the most-used keys without one (trees, bushes, mine supports, tombstones, lamp posts) | 300 to 2,000 triangles, with a simpler far version |

Order of work: tabletop pieces for all (Stage 1), then models for the top 40 or so keys, which
cover most things placed in generated maps (the counts in 3.2), then the rest as time allows.

#### Sources and licences

| Source | Licence | What it's good for | Fit |
|---|---|---|---|
| Poly Haven (on Kenny's PC) | CC0 | Realistic furniture, barrels, rocks, plants, lanterns; few trees | Matches the 2D art exactly (the 2D props are renders of these models). Heavy: needs simplifying. |
| ambientCG / Poly Haven textures | CC0 | Wall and floor materials with bump and roughness maps | The PBR maps for the 8 wall styles and main floors |
| Quaternius (Medieval Village MegaKit, Fantasy Props MegaKit, nature packs) | CC0 (free parts) | Low-poly buildings, props, trees | Light and complete, but stylised |
| KayKit (Dungeon pack 1.1 and others) | CC0 | 200 low-poly dungeon pieces sharing one small colour texture | Very light; cartoony |
| Kenney (Retro Medieval Kit and others) | CC0 | Low-poly kits | Light; cartoony |
| 2-Minute Tabletop, Forgotten Adventures | Non-commercial or personal only | n/a | Can't be bundled (earlier research) |

Kenny picked realistic CC0 art for the 2D maps (2026-10-21), so the default is realistic: Poly Haven
models simplified, Poly Haven and ambientCG textures on shapes, and photo-based cards. The stylised
packs are the fallback for things with no realistic CC0 model (trees especially) and the lighter
option if phones struggle (decision 3).

#### Floors and walls as PBR

The shipped textures are colour only. For walls that look solid under moving light, add a bump
(normal) map at 512 px for each of the 8 wall styles and the 10 most-used floors (about 2 MB as
WebP), from the same Poly Haven or ambientCG sources. Not full PBR (shiny reflections cost too much
on a Mali-G71): colour, bump, and our own light texture. Bump maps are on for High quality, off on
Low.

#### DM uploads and token pictures

- DM pictures used as assets (`u:<id>`) become tabletop pieces or floor decals with their picture,
  at the height the DM gives. They're already painted in the picture players get, so serving them to
  players on maps that use them reveals nothing new.
- Token pictures become standing cards (above).
- DM-uploaded 3D models: later, if wanted (a size cap and a server-side check of the file).

#### Making models phone-sized

A new `scripts/art/models.js`, next to `build.js`, run on Kenny's PC where the models are (or in a
cloud session once Poly Haven is reachable): for each pick, `@gltf-transform` 4.5 (MIT) to weld,
simplify with meshoptimizer to a triangle budget by size (small 300, medium 800, large 2,000),
shrink textures to 256 or 512 px, store them as WebP inside the file, squeeze the file with meshopt,
and make a 25 percent far version and a side-view card picture (rendered like `render-props.js`
already renders the top-down pictures). Output: `packages/web/public/art/models/<key>.glb` and
`art/cards/<key>.webp`, with a manifest in shared (like `map-art-files.js`) and lines in CREDITS.md.
A size test caps the folder.

GPU-compressed textures (KTX2) use about a sixth of the GPU memory of WebP once loaded, but need the
204 KB Basis decoder and bigger downloads. Plan: WebP first; measure memory on the phone in Stage 3;
switch to KTX2 only if needed. (A Godot developer reported peak memory falling from 612 MB to 152 MB
and 31 to 60 fps on a mid-range Android after several fixes, the first being GPU texture formats
instead of WebP for 3D textures, because the browser unpacks WebP to full size in memory. So it can
matter.)

#### Size budget

| Item | Size (compressed) | When |
|---|---|---|
| three.js core | 313 KB | Once (shared with deluxe dice) |
| GLTFLoader + meshopt decoder | 29 KB | Once |
| `map3d.wasm` | 16 KB | Once per update |
| 3D page code | 40 to 80 KB (estimate) | Once per update |
| Scene list | 10 to 90 KB | Per map version |
| Floor-only picture | 0.3 to 1.7 MB (like the map picture) | Per map version |
| Wall and floor textures with bump maps | about 2 MB for all | Once |
| Models and cards a map uses | 0.5 to 2 MB (9 to 38 kinds) | Once per kind |
| **First 3D visit to a map** | **about 2 to 5 MB** | then mostly cached |

Repo growth: about 4 to 6 MB for 100 or so models with cards (decision 6), similar to the 2D art.

### 3.7 Precedents

- **Foundry VTT's 3D Canvas** (module by theripper93; needs Levels, Wall Height and Better Roofs):
  the closest thing to this plan. It builds 3D from the 2D scene: walls get heights and tiled
  textures, doors are clickable 3D objects, 2D tokens become stand-ups drawn with a "basic" material
  so they never go dark. Its fog **mirrors the 2D fog** ("fog bounds are solely determined by
  walls"; "The fog is not 3D! ... exploring any space will explore the full vertical space") and
  updates after a move completes. Its lights aren't blocked by walls and only 2 or 3 may cast
  shadows (a WebGL limit). Its performance advice: switch off fog exploration, weather, particles
  and shadow lights, and optimise models. Lessons taken: project the 2D fog, no real-time shadows
  (our light texture is wall-aware instead), unlit stand-up tokens, doors as objects.
- **TaleSpire** (3D from the start, tile-based): its developers tried a truly 3D fog of war and
  wrote about how janky and slow it was ("Fog of war, how janky are thee"). Lesson: don't do
  volumetric fog; project the 2D one.
- **Mirrorscape**: players can drop into first person from their miniature; PC Gamer called it best
  for dramatic reveals. Lesson: first person is a moment, the top-down map stays the main view,
  hence the minimap and the one-tap switch.
- **D&D Beyond's Sigil** (Unreal Engine 5): being shut down (Sigil Sunset FAQ); commenters on the
  closing post called it slow and buggy with no Mac version. Lesson: a heavy engine is a poor fit
  for players' mixed devices; keep it light and in the browser.
- **Owlbear Rodeo 2.3**: fast dynamic fog on the GPU, 2D only. **Roll20** and **Arkenforge**: I
  found no first-person 3D view in either (not checked in depth). **Dungeon Alchemist**: builds 3D
  rooms from a floor plan with automatically placed furniture and exports flat maps for VTTs, the
  reverse of our direction, but proof that "floor plan plus theme gives a convincing 3D room" works.
- **Doom and Wolfenstein**: the original "3D from a 2D map": walls from lines, rooms (sectors) with
  floor and ceiling heights, monsters and items as flat sprites. Our raised areas, ceilings and token
  cards are the same idea. A Wolfenstein-style software renderer written in WASM (no WebGL at all)
  could be a last-ditch fallback for a device whose WebGL misbehaves.

### 3.8 Privacy

- **What a player's 3D may contain:** everything in their current view (picture, blocking walls,
  doors they can see, lights, raised areas, roofs, stairs, terrain, their fog and memory, the tokens
  the server sends them), plus a new **player scene list** and the **floor-only picture**.
- **The player scene list** (new, `GET /campaigns/:cid/maps/:mid/scene`, filtered by viewer like every
  read path):
  - walls with type and style; **secret doors merged into the wall around them as plain wall**
    (same style, no seam, no separate piece), until the view includes them as found doors;
  - placed things: kind, place, size, turn, flip, tint, layer, how they block, height, whether
    their light is on. **No ids, no `to` (links), no labels.**
  - 3D settings, the mood, and the floor picture's address.
  - Nothing else from the design (no floor letters, paths, labels or its id list).
  The DM's version marks secret doors and keeps everything.
- **Why that's safe:** all placed things, traps included, are already painted in the picture every
  player gets (the design has no hidden-asset flag), so their kinds and places tell a player nothing
  new. Links come only from the view's already-filtered `links`. Tokens come only from the view.
- **A strong test:** the player scene list for a map with a secret door must be byte-for-byte the
  same as for the same map with that secret door drawn as a plain wall.
- **Floor-only picture:** shows less than the normal picture, so it's safe for anyone who can see the
  map.
- **The fog on the page** only decides how static things look; it can't add tokens. This is the
  existing 2D exception (2026-10-14, "high effort cheating just isn't that huge of a concern"),
  extended to the 3D camera (decision 1).

### 3.9 Testing

All offline and quick, as the project wants; no real AI, no end-to-end runs in the suite.

- **`map3d` in Node** (`packages/web/test/map-3d.test.js` loading the committed `.wasm`): a door gap
  has no triangles between 0 and 7 ft; a window keeps its sill and lintel; triangle counts for fixture
  maps; pits go down, bridges have nothing under them; the fog starts hidden (empty input gives all
  zeros); a random walk of the camera never crosses a wall; the source-hash check; `abi_version`.
- **Shared rules** (`packages/shared/test`): the 3D catalogue (`tall` defaults for every key, a tier
  for every key), the `view3d` settings normaliser, the scene-input flattening.
- **Server** (`packages/server/test/map-scene.test.js`): the player and DM scene lists, the
  secret-door equivalence test, no `to`, labels or ids for players, ETags, the floor-only picture,
  the CSP containing `'wasm-unsafe-eval'`, `.wasm` and `.glb` served with the right types.
- **Page** (jsdom, WebGL stubbed): the 3D button, entering and leaving, the minimap class and turn,
  settings remembered, a refused move gliding back, moves sent every half second with waypoints.
- **Regression tests** in `docs/regressions.md` style whenever a bug is fixed.
- **Real browser** (`scripts/browser.js` `openTable`, Chrome, port 4401, a copy of `data/`): log in
  as a player, enter 3D, check no console errors and that the GPU self-check read 255, walk forward
  with the keyboard and see the move arrive, open a door. Screenshots for review.
- **Kenny's phone:** the `/3d-check` page (Stage 0), then a first 3D look on the phone at the end of
  Stage 1. Lines for `docs/vscode-checks.md`, for example:
  - "Open /3d-check on the Galaxy A20e (and any phone a player uses) and paste the copied results."
  - "On the phone, enter 3D on the example dungeon: textured walls, unexplored rooms hidden, the
    minimap in the corner, Auto quality settles under 40 ms a frame."

---

## 4. The plan

Each stage ships on its own, in the order given. Sizes: S about one PR (under 400 lines), M one or
two PRs (400 to 1,200 lines), L two to four PRs (1,200 to 3,000 lines). The prototype's Rust builder
(about 760 lines) and page script (about 400 lines) can be the starting point. Every stage that users can see
updates `packages/web/public/page/about-guide.js` and `docs/features.md`, adds its design to a new
`docs/spec/map-3d.md` (listed in SPEC §6 and therefore checked by `web/test/about.test.js`), and
adds a HANDOFF change-log entry. No AI prompts change, so `PIPELINE_VERSION` stays.

### Stage 0: groundwork and the phone check page (S)

- **Builds:** `'wasm-unsafe-eval'` in the CSP; `.wasm` and `.glb` content types, served compressed
  and cached; the three.js add-ons served with the rewritten import; the `packages/map3d/` crate with
  the prototype's fog painter, `abi_version`, the build script and the source-hash test; the public
  page `/3d-check` (no login; a short route to `map/3d/check.html`) that reports WebGL2, the GPU, texture limits and formats, the fog
  self-check, WebAssembly under the real CSP, a sight-maths timing on a generated dungeon, and a
  two-second frame test with 800 boxes, with a **Copy the results** button.
- **Files:** `packages/server/src/app.js`; `packages/map3d/` (`Cargo.toml`, `src/lib.rs`,
  `build.mjs`); `packages/web/public/map/3d/map3d.wasm`; `packages/web/public/map/3d/check.html`,
  `check.js`, `check.css` (the prototype in `prototypes/phone-check/` is most of it); root
  `package.json` script `build:map3d`.
- **Tests:** CSP and content types (server); `.wasm` loads in Node and paints a square (web).
- **Risk:** none for players; it only adds files and one CSP word.
- **Then:** Kenny opens `/3d-check` on his phone and pastes the result. That sets the quality
  defaults for Stage 1.

### Stage 1: look around in 3D (L)

- **Builds:** the scene list endpoint and the floor-only picture; the 3D view (enter and leave,
  canvas over the map stage, full screen on phones); `map3d` building walls with openings and styles,
  door leaves, raised areas, pits, bridges, stairs, ladders, roofs, ceiling; tabletop pieces for
  every standing asset; the floor picture draped on the ground; fog and light textures with the
  self-check; sky and mood; the 2D map as the minimap; looking around from the token's eye
  (players) or flying (DM). No walking yet: moving your token on the minimap moves the camera.
- **Files:** server `packages/server/src/maps/scene.js` (player-safe list, cache),
  `maps/design-draw.js` (floor-only mode), route in a new `routes/map-scene.js` registered after
  `registerMaps`; shared `packages/shared/src/map-3d.js` (asset `tall` defaults and tiers, `view3d`
  normaliser, scene-input flattening); web `packages/web/public/map/3d/`: `view.js` (enter and leave,
  the loop), `scene.js` (three.js meshes from `map3d`'s output), `fog.js` (fog and light textures,
  self-check), `minimap.js`, `sky.js`, `3d.css` (linked in `index.html` in cascade order); Rust
  `packages/map3d/src/` split into `walls.rs`, `heights.rs`, `fog.rs`, `props.rs`.
- **Tests:** section 3.9's `map3d`, shared and server tests; jsdom enter and leave; one real-browser
  script.
- **Risks:** the phone's drawing (mitigated by the self-check); the floor picture looking blurry up
  close (a faint repeating detail texture helps; sharper floors are Stage 5).

### Stage 2: walking (L)

- **Builds:** PC controls (keys, mouse, pointer lock) and phone controls (thumb stick, drag to look,
  tap to use, tap to walk); camera collision and tap-to-walk paths in `map3d`; moves sent through
  the server every half second and on stopping, with waypoints, smoothing and glide-back on refusal;
  fight movement shown and enforced; doors toggled by click or tap; other tokens as standing cards
  (with fog lookup); pings, loot (Take...), links.
- **Files:** `map/3d/controls.js`, `map/3d/moves.js`, `map/3d/tokens.js`, `map/3d/use.js`;
  `packages/map3d/src/walk.rs`, `path.rs`.
- **Tests:** a walk never crosses walls (Node); moves batched with waypoints, refused moves glide
  back (jsdom); real browser: walk and open a door.
- **Risks:** server traffic while walking (the half-second rhythm; watch it on the phone host);
  motion sickness (comfort settings arrive in Stage 4, but field of view and look speed come now).

### Stage 3: assets (L)

- **Builds:** the model script and the first 40 or so models with far versions and cards; shapes and
  cards for the rest; instancing, far versions, frustum and distance culling, fog checks per prop;
  `tall` in the creator's asset panel; the per-map 3D settings box (on or off, wall style for
  imported maps, sky); bump maps for walls and the main floors.
- **Files:** `scripts/art/models.js`, `scripts/art/picks.js` (model picks), `packages/web/public/art/models/`,
  `art/cards/`, `art/CREDITS.md`, `packages/shared/src/map-art-files.js` (models manifest),
  `map/3d/props.js`, the creator's asset panel and map settings.
- **Tests:** every key has a tier and a height; only CC0 in the manifest; the art size cap; a map's
  prop draw calls stay under the budget.
- **Risks:** realistic CC0 trees are scarce (stylised trees or cards may be the answer); phone
  memory (measure, then KTX2 if needed).

### Stage 4: mood and comfort (M)

- **Builds:** rain and snow particles, mist, water and lava shimmer, flickering lights, darkness and
  darkvision tuning; quality levels with Auto; the comfort settings; the DM's 3D view as a player.
- **Files:** `map/3d/weather.js`, `map/3d/settings.js`, `map/3d/quality.js`; `map/view-as.js` (3D hook).
- **Tests:** settings remembered; quality steps down and up (jsdom with fake frame times).

### Stage 5: later, each optional (M or L each)

- **See over walls from above** (shared sight rules and the server: walls as edges with their top
  height in `heightClear`), so flyers and high ground see over walls in 2D and 3D. Already on the
  flying wish list.
- **Sharper floors:** each floor type drawn with its own repeating texture (a small "which floor is
  where" map plus the floor textures) instead of the stretched picture.
- **KTX2 textures** if phone memory needs them.
- **Spells and attacks in 3D:** tap a card to target; cones and circles drawn on the ground.
- **Figures** for tokens from CC0 creature packs, picked by the DM.
- **Software fallback renderer** in WASM for a device whose WebGL fails.

---

## 5. Decisions for Kenny

| # | Decision | Recommended default | Why |
|---|---|---|---|
| 1 | Let the page work out fog from the 3D camera (extending the 2026-10-14 exception from dragged tokens) | Yes | Needed for smooth walking; tokens stay server-filtered. |
| 2 | Build the 3D on the page from a small player-safe scene list, or have the server send finished shapes | Page | Smaller downloads, instant rebuilds; it's drawing, not rules. |
| 3 | Asset look: realistic (matches the 2D art) or stylised low-poly everywhere | Realistic, stylised only where no realistic CC0 model exists | Kenny chose realistic for 2D. |
| 4 | Moves while walking: every half second and on stopping, or only on stopping | Every half second | Newly seen tokens appear promptly; traffic stays modest. |
| 5 | Combat in 3D v1 | Move, doors, loot, links, pings in 3D; attacks, spells and templates by switching to 2D | Keeps v1 small; 3D targeting later. |
| 6 | Models in the repo (about 4 to 6 MB) or fetched at install | In the repo | Same as the 2D art: pull and restart just works. |
| 7 | Who can open 3D | Everyone, on every map, unless the DM turns it off for that map | Simple; the DM keeps control. |
| 8 | Rust or AssemblyScript for the WASM module | Rust | Better known, faster, proven in the prototype; the built file is committed so Kenny never needs Rust. |
| 9 | Later rule change: seeing over walls from above | Yes, as a later stage | Fixes the biggest 3D mismatch and is already wanted for flying. |
| 10 | Which phones must work | The Galaxy A20e and any phone a player uses | The check page tells us; please name the players' phones. |

---

## 6. Risks

1. **The phone's drawing.** The 2D page-drawn fog failed on Kenny's phone once, cause unknown. The
   3D depends on similar drawing. Mitigation: Stage 0's check page, the two-part self-check, a real
   phone test before Stage 1 merges, and the 2D map always one tap away. If WebGL itself misbehaves
   on a device, the software fallback (Stage 5) is the last resort.
2. **Frame rate on the weakest phone.** The A20e's GPU is small (3DMark Sling Shot graphics score 637,
   Notebookcheck). Mitigation: resolution scale, about 60 draw calls and 100,000 triangles as the
   phone budget, simple shaders, no shadows, far versions and cards; the check page measures before
   we build.
3. **Server traffic while walking** (whole map documents per move over SSE). Mitigation: the
   half-second rhythm; later, smaller token-only updates. Matters most if the phone hosts the server
   again.
4. **The CSP change.** `'wasm-unsafe-eval'` lets scripts the page already runs compile WebAssembly.
   Scripts still come only from the site (and the DM's own module scripts). A small, standard
   loosening, but a change to a security header, so it's in Stage 0 on its own.
5. **Stale files after an update.** Cloudflare caches `.js` for hours but not `.wasm`. Mitigation: the
   module's `abi_version` check and versioned URLs.
6. **Rules and 3D disagreeing** (flyers over walls, tall things behind walls). Mitigation: the rules
   always win and the table in 3.3 says how each case looks; Stage 5 fixes the main one.
7. **Assets.** Realistic CC0 trees and fantasy pieces are scarce; Poly Haven models are heavy.
   Mitigation: tabletop pieces from day one, simplification, stylised CC0 packs where needed.
8. **Motion sickness and controls on phones.** Mitigation: comfort settings, tap-to-walk, the 2D map
   one tap away.
9. **Rust in a JavaScript repo.** Mitigation: one small crate, no dependencies, committed build,
   the source-hash test, AssemblyScript as the alternative.
10. **iPhones:** no pointer lock (touch controls cover it); needs iOS 16 or newer for the CSP keyword.
11. **One floor at a time.** Buildings with several floors stay separate maps; no stacked view.

---

## 7. The prototypes

All in [prototypes/](prototypes/). They were run in this cloud container (Node 22, Chrome 159 headless
with SwiftShader, three.js 0.186.1 like the repo, Rust 1.100). To run them
from the repo, see [README.md](README.md).

| Path | What it is |
|---|---|
| `map3d/` (`Cargo.toml`, `src/lib.rs`, `map3d.wasm`) | The Rust scene builder: walls with door, window and arch openings, door leaves (open or closed), raised areas, pits, bridges, roofs with gables, ceiling, stairs, ladders, prop lists; fog and light painters; camera sliding. Plain exports, no crates. 41,871 bytes, 16,406 brotli. Build: `cargo build --release --target wasm32-unknown-unknown` then `wasm-opt -Oz`. |
| `web/` (`index.html`, `proto.js`, `scene-input.js`, `proto.css`) | The browser prototype: a generated creator map, the repo's shared rules, the WASM, three.js, first person, fog, light, sky, a quick minimap, the GPU self-check. Query: `?map=dungeon-default&open=1&dark=1&tx=..&ty=..&lx=..&ly=..&frames=10&csp=strict|wasm`. |
| `phone-check/` | The Stage 0 check page (works under the app's CSP once `'wasm-unsafe-eval'` is added; under today's CSP it reports the refusal). |
| `scripts/serve.mjs` | A tiny static server; `?csp=strict` sends the app's exact policy, `?csp=wasm` adds the keyword. |
| `scripts/shoot.mjs` | Opens a prototype page in headless Chrome, prints its measurements, saves a screenshot. `node scripts/shoot.mjs <name> "<query>" [width height]`. |
| `scripts/check-page.mjs` | Runs the check page under both policies at phone size. |
| `scripts/map-stats.mjs`, `count-triangles.mjs` | Run all 18 generators and count walls, assets, lights, triangles, draw calls. |
| `scripts/raster-bench.mjs` | The fog painter in WASM and in plain JavaScript on real fog shapes: same output, timings. |
| `scripts/sizes.mjs` | Raw, gzip and brotli sizes. |
| `bevy-size/` | The minimal Bevy 0.20.1 scene used for the size measurement. |
| `measurements/` | `map-stats.tsv`, `triangles.tsv`, `download-sizes.tsv`, `bevy-size.txt`, `raster-bench.txt`, and each screenshot run's JSON. |
| `screenshots/` | `dungeon.jpg` (through an open door, stairs beyond), `dungeon-dark.jpg` (torches and darkvision), `village.jpg`, `forest-max.jpg` (783 trees, 76,150 triangles, 5 draw calls), `tavern-inside.jpg`, `graveyard-max.jpg`, `cave-max.jpg`, `phone-dungeon-dark.jpg`, `phone-tavern.jpg`, `phone-check.jpg`. |

Results of the screenshot runs (SwiftShader software rendering, so frame times are only for comparing):

| Run | View | Draw calls | Triangles | Props | Frame |
|---|---|---|---|---|---|
| Dungeon, door open | 1280 x 720 | 6 | 2,192 | 63 | 81 ms |
| Dungeon, dark | 1280 x 720 | 6 | 2,192 | 63 | 82 to 88 ms |
| Village | 1280 x 720 | 8 | 8,566 | 148 | 66 to 69 ms |
| Forest 60 x 60 | 1280 x 720 | 5 | 76,150 | 783 | 56 ms |
| Tavern 60 x 60 | 1280 x 720 | 6 | 10,424 | 799 | 50 ms |
| Graveyard 60 x 60 | 1280 x 720 | 8 | 7,810 | 393 | 45 ms |
| Tavern 60 x 60 | 412 x 915 | 6 | 10,424 | 799 | 22 ms |
| Dungeon, dark | 412 x 915 | 6 | 2,192 | 63 | 28 ms |

In every run the WASM loaded in 3 to 8 ms, built the scene in 0.9 to 1.6 ms, and both fog
self-checks read 255. The props are coloured boxes and simple trees (no real models yet), and the
look is rough: these prove the pipeline, the numbers and the fog, not the final art.

Things the prototypes taught that are already in the plan: three.js skipped the 1 x 1 GPU probe
until it was told not to cull it; textures must finish loading before the first frame (or walls draw
black); a closed door in front of the camera hides everything (so the test views open doors); and
painting each fog shape only within its own rows and columns made it 5 times faster.

---

## 8. Things worth remembering

New facts from this research (with where they were learned):

- The app's CSP (`packages/server/src/app.js` `SECURITY_HEADERS`) blocks WebAssembly; `script-src`
  needs `'wasm-unsafe-eval'` (tested in headless Chrome with the exact policy, 2026-12-30).
  Supported from Chrome 97, Firefox 102, Safari 16 (caniuse).
- `serveWebPage` serves only extensions in `CONTENT_TYPES`; there is no `.wasm` or `.glb` entry, so
  such files would silently not be served (read in `app.js`).
- Cloudflare's default edge cache includes `.js` but not `.wasm`, `.glb` or `.ktx2` (Cloudflare docs).
- A minimal Bevy 0.20.1 web build: 24.7 MB after wasm-opt, 5.5 MB brotli, first build 8 min 17 s on
  4 cores (measured here).
- The Galaxy A20e: Exynos 7884B, Mali-G71 MP2, 3 GB RAM, 720 x 1560 (Notebookcheck); no WebGPU
  (Android 11 is its last version). HANDOFF and `docs/hosting.md` say it has hosted the site.
- Cloud containers have `cargo` 1.100.1; the wasm32 target installs with one `rustup` command.
- This research and its prototypes: this folder.

---

## 9. Sources

WebAssembly stacks and versions
- Bevy: https://crates.io/crates/bevy ; size tips (old, 0.12): https://bevy-cheatbook.github.io/platforms/wasm/size-opt.html
- wgpu: https://crates.io/crates/wgpu ; glow: https://crates.io/crates/glow ; web-sys: https://crates.io/crates/web-sys ; wasm-bindgen: https://crates.io/crates/wasm-bindgen
- three-d: https://github.com/asny/three-d
- Godot web export docs: https://docs.godotengine.org/en/4.6/tutorials/export/exporting_for_web.html
- Godot web build sizes: https://github.com/JohannesDeml/Godot-Web-LoadingTest
- Godot 3 vs 4 for web in 2026 (single-threaded exports since 4.3): https://forum.godotengine.org/t/godot-3-x-vs-4-x-for-web-and-mobile-exports-in-2026/138990
- Godot web stutter on mobile (WebP vs GPU textures): https://forum.godotengine.org/t/godot-4-web-export-stutters-on-mobile-its-probably-your-art-pipeline-not-your-code-31fps-to-60fps-benchmarks-inside/143268
- Filament on npm: https://www.npmjs.com/package/filament
- three.js: https://www.npmjs.com/package/three ; Babylon.js: https://www.npmjs.com/package/@babylonjs/core ; PlayCanvas: https://www.npmjs.com/package/playcanvas
- AssemblyScript: https://www.npmjs.com/package/assemblyscript ; binaryen: https://www.npmjs.com/package/binaryen
- glTF Transform: https://gltf-transform.dev/ ; meshoptimizer: https://github.com/zeux/meshoptimizer ; Basis Universal (KTX2): https://github.com/BinomialLLC/basis_universal
- Rust and WebAssembly size guide: https://rustwasm.github.io/book/reference/code-size.html

Browsers and devices
- `'wasm-unsafe-eval'` support: https://caniuse.com/mdn-http_headers_content-security-policy_script-src_wasm-unsafe-eval
- WebGL 2 support: https://caniuse.com/webgl2
- Pointer Lock support: https://caniuse.com/pointerlock
- WebKit instancing bug (fixed in iOS 15): https://bugs.webkit.org/show_bug.cgi?id=218949
- WebGPU on Android (Chrome 121): https://developer.chrome.com/blog/new-in-webgpu-121
- Chrome's Android requirements: https://en.wikipedia.org/wiki/Google_Chrome
- Galaxy A20e review: https://www.notebookcheck.net/Samsung-Galaxy-A20e-Review-Top-equipment-at-a-budget-price.428169.0.html
- Galaxy A20e updates: https://www.sammobile.com/samsung/galaxy-a20e/
- Cloudflare default cache behaviour: https://developers.cloudflare.com/cache/concepts/default-cache-behavior/
- three.js on mobile (forum): https://discourse.threejs.org/t/what-are-your-best-practices-for-keeping-three-js-scenes-performant-on-mobile-devices/95775

Precedents
- Foundry 3D Canvas wiki: https://github.com/theripper93/canvas3dcompendium/wiki ; package: https://foundryvtt.com/packages/levels-3d-preview
- TaleSpire fog: https://bouncyrock.com/news/articles/fog-of-war-how-janky-are-thee-let-me-count-the-ways
- Mirrorscape (PC Gamer): https://pcgamer.com/build-your-own-digital-dandd-dungeons-and-let-your-players-explore-them-in-first-person-with-this-clever-new-tool
- Sigil Sunset FAQ: https://dndbeyond-support.wizards.com/hc/en-us/articles/42550438974868-Sigil-Sunset-FAQ ; closing post: https://www.dndbeyond.com/posts/2086-closing-the-chapter-on-sigil-and-thanking-the
- Owlbear Rodeo dynamic fog: https://blog.owlbear.rodeo/owlbear-rodeo-2-3-release-week-day-3/

Assets
- Poly Haven licence: https://polyhaven.com/license ; ambientCG: https://ambientcg.com
- KayKit Dungeon: https://kaylousberg.itch.io/kaykit-dungeon-remastered
- Quaternius Medieval Village MegaKit: https://quaternius.com/packs/medievalvillagemegakit.html
- Kenney Retro Medieval Kit: https://kenney.nl/assets/retro-medieval-kit
- Earlier asset research: [../map-assets-research.md](../map-assets-research.md)

Repo files read (unchanged): `AGENTS.md`, `HANDOFF.md`, `SPEC.md`, `docs/spec/maps.md`,
`docs/spec/map-creator.md`, `packages/shared/src/map.js`, `map-sight.js`, `map-height.js`,
`map-design.js`, `map-generate.js`, `map-art.js`, `map-art-library.js`, `map-art-files.js`,
`packages/server/src/app.js`, `maps/store.js`, `maps/sight.js`, `maps/design-draw.js`,
`routes/map-tokens.js`, `routes/maps.js`, `packages/web/public/index.html`, `map/state.js`,
`map/map.js`, `dice/deluxe.js`, `scripts/art/*.js`, `scripts/browser.js`.
