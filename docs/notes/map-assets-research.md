# Higher quality map assets: research

Kenny, 2026-10-21: "I want better assets for the map. Higher quality." "All of it. Floors, walls, props, anything map related." "Might be worth seeing if there are higher quality assets online as well." "We want to replace what we have with better stuff, not just add to it." Then: on hold, research first so it can be picked up later.

## In short

- Everything on a creator map today is **drawn by code** (`packages/shared/src/map-art*.js`, about 19,000 lines): 32 floors, 8 wall styles, 356 props in 14 groups, at **70 pixels per square**. It's tidy but flat, like clip art. Pictures of five generated maps are in `before/` beside this file.
- There are three ways to get much better art, each with a different look and licence:
  1. **Realistic, all CC0 (free for anything):** photo textures from Poly Haven / ambientCG for floors and walls, plus props made by rendering free CC0 3D models from directly above. No licence worries, and I can do all of it myself once the sites are reachable. Gap: fantasy props (altars, magic circles, traps, ships) have few realistic CC0 models.
  2. **Painted, like most battle maps (2-Minute Tabletop's free packs):** hand-painted textures and props in the familiar VTT style. Their free "pay what you want" packs are **CC BY-NC 4.0**: free to share in a non-commercial app with a credit line. Kenny would need to download them himself (a free checkout on their site).
  3. **Bring your own packs:** a git-ignored folder (like `DND books`) where Kenny drops packs he's allowed to use privately (Forgotten Adventures, 2-Minute Tabletop's paid packs, Tom Cartos...). Best quality on the market, but they can never go in the repo, and the built-in set still needs replacing.
- **Recommendation:** start by making the same tavern three ways (as now, realistic CC0, painted 2MT) and let Kenny pick the look from the pictures. Whatever wins, also **raise the picture resolution** (140 px a square for small and medium maps); it's cheap and helps any art. Option 3 can come later on top.

## What we have now

| Part | Count | How it's drawn |
|---|---|---|
| Floors | 32 (14 built, 14 natural that blend at their edges, 4 water/lava) | Base colour + mottling + per-square marks (planks, flagstones, blades of grass) in Canvas 2D |
| Walls | 8 styles (stone, brick, wood, cave rock, palisade, hedge, iron, ruin) × 6 kinds (wall, low, door, secret, window, arch) | Stroked paths with detail passes |
| Props | 356 in 14 groups: Nature 38, Rocks 21, Water 8, Ships 25, Camp 27, Town 26, Farm 23, Furniture 50, Tavern 26, Temple 18, Dungeon 42, Traps 11, Treasure 11, Magic 30 | Each one is a drawing function (`drawBuiltIn`), some tintable, with a drop shadow |
| Look | moods, light glow stopped by walls, grid, labels | Code; unaffected by new art |

The same code draws the server's map picture (`packages/server/src/maps/design.js`, `@napi-rs/canvas`, saved as WebP) and the creator's live preview in the page. The full prop list is in `asset-list.txt`.

## Sources checked

### Free for anything (CC0)

| Source | What | Notes |
|---|---|---|
| [Poly Haven](https://polyhaven.com) | 850+ PBR textures (1k–8k), hundreds of photo-scanned 3D models | CC0. Good floors (planks, cobbles, flagstones, forest ground, rocks, sand, snow). Models: furniture, barrels, crates, rocks, plants, food, lanterns, some statues. Few trees, little fantasy. Has an API for scripted downloads. |
| [ambientCG](https://ambientcg.com) | 2,000+ materials | CC0. Many variants of each ground type; good backup and second variant to hide tiling. |
| [ShareTextures](https://www.sharetextures.com), [cgbookcase](https://www.cgbookcase.com), 3DTextures.me | 550–1,700 textures each | CC0. More floor and wall choice. |
| [Quaternius Fantasy Props MegaKit](https://quaternius.itch.io/fantasy-props-megakit) | 200+ stylised 3D props: chests, potions, market stalls, furniture, books, weapons, barrels, carts, banners | CC0, free standard version. Fills fantasy gaps, but low-poly look. |
| [Quaternius Medieval Village MegaKit](https://quaternius.com/packs/medievalvillagemegakit.html) | 300+ modular pieces: walls, floors, stairs, roofs, doors | CC0. |
| Kenney 3D kits ([Furniture](https://opengameart.org/content/furniture-kit), [Graveyard](https://opengameart.org/content/graveyard-kit), [Pirate](https://opengameart.org/content/pirate-kit), [Fantasy Town](https://opengameart.org/content/fantasy-town-kit)) | Simple 3D pieces incl. ships, graves, town | CC0. Cartoony; only for gaps. |
| Kenney / 0x72 2D tilesets | Pixel-art top-down tiles | CC0, but pixel art at 16 px: not higher quality. Ruled out. |

### Free for non-commercial use with credit (CC BY-NC 4.0)

[2-Minute Tabletop](https://2minutetabletop.com/faq/license-and-attribution/) (artist Ross McConnell). Their free "PWYW: $1 or FREE" packs are CC BY-NC 4.0. Their FAQ allows free, non-commercial distribution as long as the credit appears where the maps show ("Made with assets from 2-Minute Tabletop"). Private games are explicitly fine. Their **$5 "Pack" versions are not licensable** (premium), so only the free ones would be used. Free packs found so far:

- [Furniture Map Assets](https://2minutetabletop.com/product/furniture-map-assets/): 300 assets
- [Medieval Building Map Assets](https://2minutetabletop.com/product/medieval-building-map-assets/): 200 assets incl. walls, floors and stairs
- [Forest Floor Map Assets](https://2minutetabletop.com/product/forest-floor-map-assets/): 105 assets + 8 seamless textures (grass, moss, leaf litter)
- [Fallen Tree](https://2minutetabletop.com/product/fallen-tree-map-assets/), [Forest Treetop](https://2minutetabletop.com/product/forest-treetop-map-assets/), [Snowy Winter](https://2minutetabletop.com/product/snowy-winter-assets/), Giant Garden, Edge of the Woods, Fairy Glade, Lakeside Camp (nature tag)
- [Treasure map assets](https://2minutetabletop.com/treasure-map-assets), [Typical Tavern](https://2minutetabletop.com/typical-tavern-map-assets), and more across their catalogue (80 Dungeondraft packs listed in all, many paid)

Files come as 70 DPI (VTT, 70 px a square) and 300 DPI PNGs, plus Dungeondraft packs. Caveats: their FAQ doesn't mention software or repos specifically (CC BY-NC itself allows it; an email to them would settle it). The repo is **public** on GitHub, which is still non-commercial. Downloads go through a free checkout, so they can't be scripted.

### Personal use only (can't go in the repo)

- **Forgotten Adventures**: the biggest and best-known library. The free core is "intended to remain available for personal use"; commercial use needs an application ([about](https://new.forgotten-adventures.net/about/), [commercial](https://www.forgotten-adventures.net/commercial-application/)). Can't be redistributed in our public repo, but Kenny could keep them in a local, git-ignored folder for his own game.
- **Tom Cartos, T.A. Maps** and similar: personal use with credit; no redistributing the asset files ([T.A. Maps licence](https://www.patreon.com/posts/159007166)). Same: local folder only.
- **Dungeondraft's built-in assets**: proprietary to the app. Ruled out.

## How it would fit the app

**Where the art lives.** Files under `packages/web/public/art/` (floors, walls, props) with a manifest in `shared` (for each key: file, how many squares a texture tile covers, and its source, author and licence). The server reads the same files from disk. Asset keys stay the same, so **every saved design keeps working** and gets the new art when it's saved again (Map settings → Change in the map creator).

**Floors.** Fill each floor with its texture as a canvas pattern (`createPattern`, scaled from the texture's real size; Poly Haven gives sizes in metres, and a square is 1.524 m), instead of base colour plus drawn marks. The blended natural edges, water depth, foam and edge shading stay as they are; only what fills them changes. To hide repeats: a second variant per floor, random offsets and turns per area, and the existing soft colour patches on top.

**Walls.** Stroke wall paths with the wall texture as a pattern, a lighter top edge and a soft shadow on the floor beside them. Doors, windows and arches as pictures placed along the wall.

**Props.** Pictures drawn through the path uploaded pictures already use (`drawAsset` → `images`). The drop shadow comes from the picture's own outline (`shadowColor`/`shadowOffset`, which `@napi-rs/canvas` supports). Tints: draw the tinted part as a separate layer with a colour blend, or ship a few colour variants. Any prop without new art keeps its drawn version until it gets one.

**Props from 3D models.** Tested here: three.js in headless Chromium, a camera straight down, sun from the top left (matching the shadows), transparent PNG at 256 px a square. A model takes about a second. The script is in `model-render/`. The work after that: choosing which model stands in for which prop, then a look pass (lighting, slight outline) so they sit well on painted or photo floors.

**Picture resolution.** Today every creator map is 70 px a square, which caps how sharp any art can look. 140 px a square looks clearly crisper (tested on the tavern: 0.3 → 0.6 MB, 0.8 → 1.7 s to draw). Proposal: 140 px for maps up to about 30 squares on the long side, and less for bigger maps so the long side stays under about 4,200 px (today's maximum). Imported maps already have any grid size, so the map page copes; only `design.js` and the map's grid size change.

**Phones and players.** Players never load the art; they get the finished map picture as now. Only the DM's creator loads art, and only what the design uses (loaded lazily, redrawn when it arrives). The prop picker needs small thumbnails (one sprite sheet) so 356 props don't mean 356 downloads.

**Repo size.** The repo is 2.6 MB today. A full set is roughly 25 MB as WebP (32 floors × about 250 KB, walls about 2 MB, props about 15 MB at 256 px a square). Either commit it (simplest for Kenny's pull-and-restart) or keep it out of git and fetch it with `npm run fetch-art` from the CC0 sites (keeps the repo small, but then installs depend on those sites). Recommendation: commit, with a size check in the tests.

**Tests.** Stay offline: a check that every manifest file exists, is CC0 or CC BY-NC with a credit, and is under the size budget; drawing tests keep using the drawn fallbacks when pictures aren't loaded (jsdom). Nothing touches the AI, so `PIPELINE_VERSION` doesn't change.

**Credits.** An "Art credits" list in the creator (and in README). Required for 2-Minute Tabletop art, which would also need a small credit on maps that use it; polite for CC0.

## Coverage by group (rough)

| Group | Realistic CC0 (Poly Haven + Quaternius) | Painted (2MT free packs) |
|---|---|---|
| Floors (32) | Nearly all; water and lava stay drawn (they need depth and glow) | Grass, moss, forest floor, snow, wood, stone from the free packs; others to find |
| Walls (8) | Textures for all 8 | Stone and wood walls from Medieval Building |
| Nature (38), Rocks (21) | Rocks very good; ground plants good; **trees weak** | Strong (Forest Floor, Treetop, Fallen Tree, Snowy) |
| Furniture (50), Tavern (26) | Good (Poly Haven furniture + Quaternius) | Strong (Furniture 300, Tavern) |
| Camp (27), Farm (23), Town (26) | Partly (crates, barrels, carts, stalls) | Partly |
| Treasure (11) | Quaternius chests, potions | Treasure assets |
| Temple (18), Dungeon (42), Traps (11), Magic (30) | **Weak**: Quaternius props only; altars, circles, traps mostly missing | Partly; many are in paid packs |
| Ships (25), Water (8) | **Weak** (Kenney pirate kit is cartoony) | Mostly paid packs |

Either way, around a third of the props (magic, traps, ships, some temple and dungeon pieces) has no good free match. For those: keep improving the drawn versions, or the bring-your-own folder.

## Blocker

This cloud sandbox can't reach polyhaven.com, ambientcg.com, itch.io or 2minutetabletop.com (proxy refuses; npm and raw.githubusercontent.com work). Either:
- download on Kenny's PC through Remote Control (into `D:\Code\map-assets`, not the checkout), or
- add `polyhaven.com`, `api.polyhaven.com`, `dl.polyhaven.org`, `ambientcg.com` (and `quaternius.com`, `itch.io` if wanted) to a cloud environment's allowed domains in Project settings; only threads started after the change get it.
2-Minute Tabletop's packs need Kenny to download them himself either way (free checkout).

## Plan to pick up

1. **Unblock downloads** (above).
2. **Look test:** the same tavern and forest made three ways (as now, realistic CC0, painted 2MT), at 140 px a square. Kenny picks the look.
3. **Resolution:** 140 px a square for small and medium creator maps (independent of the art; can go first).
4. **Floors and walls** in the chosen look, with the manifest, credits and size test.
5. **Props**, group by group, starting with the most used (Furniture, Tavern, Nature, Rocks, Dungeon); drawn versions stay as fallbacks until each is replaced.
6. **Later:** a bring-your-own art folder for Forgotten Adventures and other personal-use packs (git-ignored, like `DND books`), read by the server and shown in the creator.

## Files here

- `README.md`: the short note on the hold.
- `asset-list.txt`: every built-in prop key by group.
- `model-render/`: the top-down 3D renderer (`page.html`, `render.mjs`).
- `before/`: the current art, five generated maps.
