# The 3D map (SPEC §6.6)

Owner (2026-12-30): "We will go with a web assembly module to build this. The player should be able to enter first person mode, with line of sight working, and a [minimap] (which is the normal map) in the corner. We need assets, and the 2D map should be what generates the 3D one." There is no 3D editor.

**Picking this up?** Start with [docs/notes/3d-map/README.md](../notes/3d-map/README.md): what's next, the full research and the prototypes.

## What runs where

- **Rules stay where they are:** sight, heights, moves and who gets which token come from `packages/shared/src` and the server. The 3D view asks the same rules, from the camera's eye (`playerFogMask`). The server still picks the tokens.
- **`map3d`** (Rust compiled to WebAssembly, `packages/map3d`): the number-crunching. Built: painting fog into a texture (`src/fog.rs`), the 3D shapes (`src/shapes.rs`), painting light (`src/light.rs`), keeping walkers out of walls (`src/walk.rs`). It holds no game rules.
- **three.js** (already served for the Deluxe dice) draws.

## The module

- No crates and no generated glue. `map/3d/module.js` (`startMap3d`) loads it in the page and in Node tests.
- `npm run build:map3d` builds it (needs Rust) and writes `packages/web/public/map/3d/map3d.wasm`, which is **committed**, so the server's machine never needs Rust. `packages/map3d/built.json` keeps the fingerprints of the source and the module; a test fails when they don't match.
- `abi_version()` in `src/lib.rs` and `ABI` in `module.js` go up together when an export changes: a module and a script from different versions (Cloudflare keeps `.js` for hours) refuse each other.
- The security policy has `'wasm-unsafe-eval'`, which allows compiling WebAssembly and nothing else.

## Never more than allowed

- The fog texture starts at 0 (never seen); a broken input paints less, not more.
- Before the 3D view opens it must read "seen" under the player's own token, once from the module and once back through the graphics chip. If not, 3D stays shut and the 2D map is untouched. (Fog drawn by the page once showed nothing on the owner's phone: HANDOFF, Gotchas.)
- Where 3D and the rules disagree (a flyer above a wall), the rules win.

## `/3d-check`

A public page (`map/3d/check.html`, no login, sends nothing) that says whether a device can show the 3D map: WebGL 2, the module under the site's real policy, the fog read back through the graphics chip, the sight rules' speed, and frame times at half, one and the device's own pixels. **Copy the results** copies it all.

## Decisions

Kenny said to carry on with the plan as written (2026-12-30: "Let's continue"), so these are the plan's defaults. He can change any of them.

| Decision | What we do |
|---|---|
| How much is WebAssembly | `map3d` builds the 3D, paints the fog and handles walking; three.js draws. Drawing from WebAssembly wouldn't be faster (WebGL is reached through JavaScript), and a whole engine is megabytes (Bevy: 5.5 MB compressed for one box). |
| Fog from the 3D camera | Worked out by the page, as it already is for a dragged token |
| Where the 3D is built | On the page, from a small player-safe scene list the server sends |
| Asset look | Realistic CC0, to match the 2D art; stylised CC0 only where there's no realistic model (trees) |
| Moves while walking | Sent every half second and on stopping, with the squares passed as waypoints |
| Combat in the first version | Attacks, spells, templates and measuring are one tap away on the 2D map |
| Models | In the repo (about 4 to 6 MB), like the 2D art |
| Who can open 3D | Everyone, on every map, unless the DM turns it off for that map |
| Language | Rust, with the built file committed |
| World and region maps | No 3D: their squares are miles, not feet |
| A found secret door out of sight | Shows as wall again, as on the 2D map |
| Ordinary doors out of sight | Stay as last seen (shut, if never seen) |
| A map showing another of its pictures (a variant) | Uses that picture as the ground, with nothing standing on it |
| Desktop first | Kenny (2026-12-31): "Let's focus on the maps for desktops for now. Not even sure people will use phones anyway, so just focus on desktop support". No phone controls, no phone tests, no phone limits on models. What already works on a phone (looking round by dragging) stays. |
| The PC to go by | Kenny's: RTX 3070, 2560x1440 at 1.5x. `/3d-check` there (2026-12-31): fog reads back right, sight at most 3.4 ms, 60 frames a second at its full 3782x1371 pixels. |

## How the 3D will work

- **The scene list** (`GET /campaigns/:cid/maps/:mid/scene`, filtered by viewer): walls with type and style, placed things with kind, place, size, turn and height. Secret doors are merged into plain wall, found or not; the page opens one up when the player's own view has it as a door. No ids, links or labels. The rest comes from the map view players already get. `maps/scene.js`: `{ walls: [{x1, y1, x2, y2, type: wall | low | window | arch | one_way, style}], doors: [{…, style, secret?}], things: [{a, x, y, w, h, rot, flip?, tint?}], mood, floor }` in the picture's pixels; `mood` is the design's, or `underground` when a quarter or more of the design is empty (solid rock).
- **Ground:** the map picture (imported maps) or a floor-only picture (creator maps; `GET …/floor?size=2048|4096`). Painted furniture on imported maps stays flat.
- **Walls** go up to the map's wall height, with gaps for doors, windows and arches; doors swing live. Raised areas are platforms, pits are holes, bridges can be walked under, stairs and ladders are built, roofs double as ceilings.
- **Sky and surroundings** (Kenny, 2026-12-31: "Whoever makes the map should be able to choose skyboxes and such"; `shared/map-sky.js`, drawn by `map/3d/sky.js`): `SKIES` and `LANDS` are picked on the map (`outside: { sky, land }`, Map settings) or in the creator (`look.sky`, `look.land`); the map's choice wins, null is Automatic. `outsideOf` works Automatic out: the sky from the mood (black underground, in the dark, and on a map with a ceiling whose edge isn't open ground), the land from the floor there is most of along the design's edge (the scene list's `round`), mist when that's unknown. All drawn in a shader, no picture files: clouds, sun, moon, stars, silhouettes on the horizon, and the ground past the edge with the map's own floor pictures.
- **Ceilings are over rooms.** The map's ceiling counts for flyers over the whole map, as before, but under a sky 3D draws it only over what's closed in by walls, windows, doors and archways (`roomsMask`: whatever a flood from the map's edge can't reach), and those rooms have indoor light. No sky: over everything.
- **Fog on surfaces:** each surface looks up its own spot in the fog texture (nudged 0.6 ft off the surface): in sight is drawn normally, seen before is dimmed, never seen is painted with what's behind it (`BACKGROUND` in sky.js: sky, land, or over the map itself mist, black underground, indoors or in the dark). That goes by the direction looked in and nothing else, so a hidden wall doesn't show as a shape. It follows Unseen parts, Remember explored and Darkness.
- **Lights** come from `lightPolygons`, painted into a texture, so there are no real-time shadows.
- **The eye** is at `eyeOf(token)`. The camera runs ahead of the server: new ground shows at once, new tokens when the move is confirmed.
- **Walking** (`map/3d/walk.js`, rules in `shared/map-walk.js`): `map3d`'s `walk` slides you along what `blockingWalls` gives. The token follows as ordinary token moves (`PATCH …/tokens/:tid` with waypoints), at most every half second and when you stop; each leg is checked with `moveBlocked` before it's sent, and the server checks again. Refused, or moved by someone else: you glide to your token. A change of ground over 4 ft with no stairs or ladder needs Space held; sheer sides can't be climbed. A fight's movement is counted and shown, never stopped, as on the 2D map. No walking while riding, or in View as.
- **Furniture and obstacles are solid** (Kenny, 2026-12-31). `solidsOf` (shared/map-walk.js) takes the scene list's things that the 2D map lets tokens through (tables, chairs, beds, chests, tree trunks), less what you'd push through (tall grass, bushes) and what hangs, with the barrels, crates, bars and fences anyone can climb over ([maps.md](maps.md), "Walls and line of sight"). You walk over what's up to 1.25 ft, jump (Space), climb anything you can stand on (Space held; the books give no highest climb), stand on top and fall off the edge. The jump is the token's own (`jump`: from Strength, higher after a 10 ft run-up), never less than a 0.5 ft hop to look at; prone or held, there's none. The server charges a climb for an obstacle; furniture the 2D map lets tokens through costs nothing more. A run-up is only counted within one move sent, so a running jump onto a crate can be charged as a climb. How high your feet are is the page's own: the server's token is on the same square, and what you see is still what the token sees from the ground. Any token on a table (up to 4.5 ft) is drawn on it. Windows, and obstacles the DM marks, can't be climbed. Not built: long jumps over gaps, a harengon's Rabbit Hop and a satyr's leap (Kenny: each a separate ability), and the Jump spell and boots.
- **Using things** (`map/3d/use.js`): E, or a click with the mouse held, does what the 2D map's own click does (`toggleDoor`, `useLink`, `takeDialog`), after your token has caught up with you. `marks.js` draws ways out and pings.
- **The minimap** is the real 2D map (`#map-view`) moved into a corner, centred on the token and turned to face the way you look. Tap it to swap the big view.
- **Tokens** are standing picture cards, sized by creature, that also check the fog. Things that don't block sight by the rules (shelves) can be tall in 3D, so a creature a player can see shows faintly through whatever stands in front.
- **Things** (Stage 1) are a box or a drum of the thing's size with its own picture on top, and simple trees; models come in Stage 3.
- **Slow machines:** the resolution steps down when frames stay over 40 ms.

## Figures: what creatures look like

Kenny (2026-12-30): "we will be adding in 3D character model support, with an optional local AI to generate them. We will plot out the details later, but ensure there is a framework for that."

**Built: the page's half.** `map/3d/figures.js` says what a figure is (`object`, `update`, `face?`, `dispose`) and holds the one every creature has, the picture card. `MODELS` (empty) lists makers of anything better: `{ key(token), load(token, key) → figure }`. `map/3d/tokens.js` shows the card until a model has loaded and keeps it if that fails, places figures, and hides them in the fog, so no kind of figure can show a creature it shouldn't. The server already serves `.glb`.

**Where the rest plugs in** (nothing built; to settle with Kenny first):
- **A model on a creature:** a field beside the token's `picture`, its file kept and served like token pictures (a route that checks the viewer and that they were sent that token). Its address and name must say nothing the token doesn't (a disguised or unnamed creature).
- **The maker on the page:** a `MODELS` entry that loads the `.glb` (GLTFLoader, Stage 3), scales it to `tall`, shares one download between creatures with the same model, and honours `light`, `through` and `token.hidden`.
- **The generator:** optional, on the server like all AI, as a background job that ends in an ordinary model file. So an uploaded model and a generated one are the same thing from there on, and everything works with no generator set up.
- **To decide:** which local AI and on which machine (Kenny's RTX 3070 has 8 GB), who may make or upload models, how big a model may be, whether figures move or stand still, which way they face (tokens have no facing today).

## Stages

Each one's files, tests, size and risks: [research.md](../notes/3d-map/research.md) §4.


0. Groundwork and `/3d-check`: **built** (2026-12-30).
1. Look around: walls, doors, floors, heights, roofs, fog, lights, sky, other tokens as standing cards, the 2D map as the minimap; the DM flies freely. **Built** (2026-12-30).
2. Walk: keys and mouse; moves go through the server's checks every half second and on stopping; doors, loot, links, pings. **Built** (2026-12-31), for desktops. After Kenny tried it: solid furniture with jumping and climbing, skies and surroundings, looking round not inverted (same day).
3. Assets: CC0 models for the most used things, simple shapes and cards for the rest, a height per thing.
4. Weather, water, flicker, quality levels, comfort settings, the DM's View as in 3D.
5. Later, each optional: seeing over walls from above, sharper floors, spells in 3D.

**3D characters** ("Figures" above) are wanted, not optional; their stage is to be planned with Kenny. They need Stage 3's model loader.
