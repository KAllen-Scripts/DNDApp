# Picking up the 3D map

Everything needed to carry on building the 3D first-person map, from any machine. Nothing here depends on a Claude project's files or memory.

## Read, in order

1. [docs/spec/map-3d.md](../../spec/map-3d.md): the design, Kenny's decisions, what's built, and each stage. **It wins** where anything else differs.
2. [research.md](research.md): the full research. For Stage 1 read §3.2 (making 3D from the 2D map), §3.3 (line of sight), §3.5 (minimap), §3.8 (privacy) and §4 (each stage's files, tests and risks). §3.1 is why this stack; §3.6 the assets; §9 the sources.
3. [../map-assets-research.md](../map-assets-research.md): the CC0 sources and licences behind the 2D art, for Stage 3.

## Where it stands

Stages 0 and 1 are built. **Next is Stage 2, walking** (research §4). Stage 1 has only been seen in desktop Chrome: Kenny's Galaxy A20e results (`/3d-check`, then the 3D view itself; [docs/vscode-checks.md](../../vscode-checks.md)) set the quality defaults.

**3D character models, with an optional local AI to make them,** are wanted (Kenny, 2026-12-30). The page's half of the framework is in; the rest is to be planned with Kenny: "Figures" in the spec.

## Where the spec differs from research.md

- Other tokens show as standing cards in **Stage 1**, not Stage 2, so line of sight can be seen working.
- The module isn't run through `wasm-opt`: it's 26 KB without it, and `binaryen` would be a large dependency on every install.
- The three.js add-ons (`GLTFLoader`, with its bare `'three'` import rewritten by the server) wait for Stage 3, the first stage that loads models.
- `packages/map3d` has the fog, light and shape builders. The prototype's `walk` is in [prototypes/map3d/src/lib.rs](prototypes/map3d/src/lib.rs), ready to be moved over, tidied and tested in Stage 2.
- The fog function is `paint_fog`, not `fog`, and the page calls it through `map/3d/module.js`.

## Stage 1, in order

1. Server: `packages/server/src/maps/scene.js` and its route, the player-safe scene list (research §3.8). Write the privacy test first: a secret door's scene must be byte for byte the same as a plain wall's.
2. Server: the floor-only picture (`maps/design-draw.js`), cached per map version.
3. `packages/map3d`: move the shape builder and the light painter over from the prototype; raise `abi_version()` and `ABI`.
4. Page: `map/3d/view.js` (enter, leave, the loop), `scene.js` (three.js meshes), `fog.js` (textures and the self-check that keeps 3D shut), `tokens.js` (standing cards), `minimap.js` (the real `#map-view` in the corner), `sky.js`, `3d.css` (linked in `index.html`). [prototypes/web/proto.js](prototypes/web/proto.js) shows the shaders and how the pieces join.
5. Tests as in research §3.9, a real-browser look with `scripts/browser.js`, then the guide, `docs/features.md`, the spec and HANDOFF.

## Tools

- **Rust** is only needed to change `packages/map3d`: install it from rustup.rs (Windows: `winget install Rustlang.Rustup`), then `npm run build:map3d`. Commit the rebuilt `map3d.wasm` and `built.json` with the source; a test fails if they don't match.
- **Models** for Stage 3 are on Kenny's PC in `D:\Code\map-assets` (347 Poly Haven models and 131 textures, all CC0, with `manifest.json`).

## Running the prototypes

They're throwaway proofs, not the start of the product's page code. After `npm install` in the repo, from `docs/notes/3d-map/prototypes`:

```sh
node scripts/map-stats.mjs            # every generated map's numbers; writes out/designs.json, which the others need
node scripts/count-triangles.mjs      # triangles and build times
node scripts/raster-bench.mjs         # fog painting, WebAssembly against JavaScript
node scripts/shoot.mjs dungeon "map=dungeon-default&open=1"   # draws a map in Chrome, saves out/dungeon.png
```

They use the installed Chrome; set `CHROME_PATH` for another one. `screenshots/` and `measurements/` hold the results from 2026-12-30.
