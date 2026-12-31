/**
 * The 3D map (docs/spec/map-3d.md): a map as its viewer gets it, with the server's scene list
 * (server maps/scene.js), as the numbers the page's map3d module builds shapes and textures from.
 * Heights come from the same rules as the 2D map (map-height.js). Feet in 3D: x is the map's x, z the
 * map's y (down the picture), y is up. Used by the page.
 */
import { FEET_PER, groundAt, isPinMap, lightPolygons, ownToken, pointInPolygon, pxPerUnit, ROOF_MATERIALS, squarePx, wallTopAt } from './map.js';
import { ASSETS, WALL_STYLES } from './map-design.js';

/** Feet per pixel of the map's picture (a map without a scale: 5 ft squares). */
export const feetPerPx = (map) => (FEET_PER[map.scale?.unit] ?? 1) / pxPerUnit(map);

/** Can this map be looked at in 3D? World and region maps can't: a person's eye level means nothing at miles a square. */
export const has3d = (map) => !!map && !isPinMap(map);

/** The token a player looks from: the one they picked if it's theirs, else their character, else a companion; null if they have none here. */
export function eyesOf(map, userId, picked = null) {
  const own = map.tokens.filter((t) => ownToken(t, userId));
  return own.find((t) => t.id === picked) ?? own.find((t) => t.kind === 'pc') ?? own[0] ?? null;
}

// ---------- things ----------

// How tall things are, in feet, where their group's usual height is wrong.
const TALL = {
  1: 'rubble pottery saddle treasure gold_bars crown bread cheese dishes tankards bottles jugs cutting_board book_pile offering_bowl cannonballs',
  1.5: 'log driftwood hollow_log skull harp skull_pile egg_nest potion bucket candle ferns sacks sack weapon_pile',
  1.8: 'chair armchair sofa bench pew',
  2: 'stump crops tall_grass rock rowboat canoe bed bed_double cot chopping_block stool chest sea_chest trunk campfire cooking_pot orb idol skull_candles planter manure',
  4: 'boulder thorns hedge barricade handcart cart cannon capstan target well bar lectern font throne mine_cart egg_sacs hay_bale crate_stack barrel_stack mimic candelabra',
  6: 'outcrop bamboo cactus scarecrow dummy wagon signpost notice_board market_stall bunk_bed bookshelf wardrobe shelves clock coat_stand armour_stand weapon_rack scroll_rack wine_rack cask_rack dresser haystack beehives iron_maiden sunflowers vineyard crystal rune_stone oven tent stocks throne_grand golem candle_stand grave_cross tapestry banner mirror magic_mirror portal fountain cage torch',
  8: 'stalagmite standing_stone obelisk crystal_big totem yurt pavilion carriage ballista statue horse_statue god_statue angel_statue command_tent chicken_coop privy organ shrine portcullis orrery node_fire node_frost node_storm node_earth',
  10: 'pillar pillar_square arcane_pillar gallows lamp_post standard catapult mausoleum waterfall cliff_edge water_wheel',
  30: 'mast',
};
const GROUP_TALL = { Nature: 2.5, Rocks: 3, Water: 2, Ships: 3, Camp: 3, Town: 3, Farm: 3, Furniture: 3, Tavern: 3, Temple: 3.5, Dungeon: 3, Traps: 2, Treasure: 2, Magic: 4 };
const TREES = { tree: 25, tree_big: 35, pine: 30, pine_small: 12, birch: 25, willow: 25, palm: 22, dead_tree: 18, giant_mushroom: 14, blossom_tree: 18, jungle_tree: 40, snowy_pine: 30, orchard_tree: 14 };
const PINES = ['pine', 'pine_small', 'snowy_pine'];
const heights = new Map(Object.entries(TALL).flatMap(([feet, keys]) => keys.split(' ').map((k) => [k, Number(feet)])));

/** Things are drawn a little smaller than their squares, like the outlines that block. */
export const THING_FILL = 0.88;
/** How thick a tree's trunk is (feet), by how wide the tree is. */
export const trunkWide = (wide) => Math.min(3, Math.max(0.7, wide * 0.12));

/**
 * How a thing stands in 3D until it has a model: { shape: box | round | tree | pine, from, tall }, in
 * feet above the ground under it. Overhead things (chandeliers, awnings, webs) are thin and hang.
 */
export function standing(key) {
  if (TREES[key]) return { shape: PINES.includes(key) ? 'pine' : 'tree', from: 0, tall: TREES[key] };
  const asset = ASSETS[key];
  const shape = asset?.shape === 'round' ? 'round' : 'box';
  if (key === 'windmill') return { shape, from: 0, tall: 25 };
  if (asset?.layer === 2) return { shape, from: 8, tall: 0.6 };
  return { shape, from: 0, tall: heights.get(key) ?? GROUP_TALL[asset?.group] ?? 3 };
}

// ---------- shapes ----------

const KINDS = { wall: 0, low: 1, window: 2, arch: 3, one_way: 4 };
const OVER_DOOR = 5;
const styleOf = (s) => Math.max(0, WALL_STYLES.indexOf(s));
const lineLength = (l) => Math.hypot(l.x2 - l.x1, l.y2 - l.y1);
const along = (l, t) => [l.x1 + (l.x2 - l.x1) * t, l.y1 + (l.y2 - l.y1) * t];

/** The same for a door whichever way round it was drawn. */
export function doorKey(d) {
  const [a, b] = [[d.x1, d.y1], [d.x2, d.y2]].map((p) => p.map((v) => Math.round(v * 10) / 10).join()).sort();
  return `${a};${b}`;
}

/** The doors a viewer sees as doors right now: a player's `doors`, or all of them on the DM's walls. */
export const knownDoors = (map) => map.doors ?? map.walls.filter((w) => w.door);

/** A line cut at these places (0 to 1 along it): the pieces between them, as [from, to]. */
function pieces(cuts) {
  const at = [0, ...cuts.filter((t) => t > 1e-4 && t < 1 - 1e-4).sort((a, b) => a - b), 1];
  return at.slice(1).map((t, i) => [at[i], t]).filter(([a, b]) => b - a > 1e-4);
}

/** Raised areas (not bridges) with their boxes, to find quickly what a line meets. */
const boxed = (map) => (map.raised ?? []).filter((a) => !a.bridge).map((a) => {
  const xs = a.points.map((p) => p[0]);
  const ys = a.points.map((p) => p[1]);
  return { points: a.points, x0: Math.min(...xs) - 1, x1: Math.max(...xs) + 1, y0: Math.min(...ys) - 1, y1: Math.max(...ys) + 1 };
});

/** Where a line meets the edges and corners of raised areas, so each piece has one height on each side. */
function heightCuts(line, areas) {
  const cuts = [];
  const dx = line.x2 - line.x1;
  const dy = line.y2 - line.y1;
  const len2 = dx * dx + dy * dy;
  if (!len2) return cuts;
  const len = Math.sqrt(len2);
  for (const a of areas) {
    if (Math.max(line.x1, line.x2) < a.x0 || Math.min(line.x1, line.x2) > a.x1 || Math.max(line.y1, line.y2) < a.y0 || Math.min(line.y1, line.y2) > a.y1) continue;
    a.points.forEach(([px, py], i) => {
      const [qx, qy] = a.points[(i + 1) % a.points.length];
      const off = (x, y) => ((x - line.x1) * dy - (y - line.y1) * dx) / len;
      const [op, oq] = [off(px, py), off(qx, qy)];
      if (Math.abs(op) < 0.5) cuts.push(((px - line.x1) * dx + (py - line.y1) * dy) / len2);
      else if (Math.abs(oq) >= 0.5 && op > 0 !== oq > 0) {
        const s = op / (op - oq);
        cuts.push(((px + (qx - px) * s - line.x1) * dx + (py + (qy - py) * s - line.y1) * dy) / len2);
      }
    });
  }
  return cuts;
}

/** The part of a wall a door on it takes up, as [from, to] along the wall, or null. */
function doorOn(wall, door) {
  const len = lineLength(wall);
  if (!len) return null;
  const ux = (wall.x2 - wall.x1) / len;
  const uy = (wall.y2 - wall.y1) / len;
  const near = (x, y) => Math.abs((x - wall.x1) * uy - (y - wall.y1) * ux) < 1.5;
  if (!near(door.x1, door.y1) || !near(door.x2, door.y2)) return null;
  const t = [[door.x1, door.y1], [door.x2, door.y2]].map(([x, y]) => ((x - wall.x1) * ux + (y - wall.y1) * uy) / len).sort((a, b) => a - b);
  const [from, to] = [Math.max(0, t[0]), Math.min(1, t[1])];
  return (to - from) * len > 0.5 ? [from, to] : null;
}

/** Where the ground drops: each piece of a raised area's edge, turned so its lower side is on its right, with the two heights. */
function drops(map, areas) {
  const out = [];
  for (const area of areas) {
    area.points.forEach(([x1, y1], i) => {
      const [x2, y2] = area.points[(i + 1) % area.points.length];
      const line = { x1, y1, x2, y2 };
      const len = lineLength(line);
      if (!len) return;
      const [rx, ry] = [-(y2 - y1) / len, (x2 - x1) / len]; // to its right
      for (const [from, to] of pieces(heightCuts(line, areas))) {
        const [mx, my] = along(line, (from + to) / 2);
        const right = [mx + rx, my + ry];
        const left = [mx - rx, my - ry];
        const outside = pointInPolygon(...right, area.points) ? left : right;
        const [r, l] = [groundAt(map, ...right, true), groundAt(map, ...left, true)];
        if (r === l) continue;
        // Up from a pit to another raised area: that area's own edge is the same line, and draws it.
        const inside = outside === right ? l : r;
        if (inside < Math.max(r, l) && areas.some((a) => a !== area && pointInPolygon(...outside, a.points))) continue;
        const ends = r < l ? [along(line, from), along(line, to)] : [along(line, to), along(line, from)];
        out.push([...ends.flat(), Math.min(r, l), Math.max(r, l)]);
      }
    });
  }
  return out;
}

/**
 * What the map3d module builds a map's shapes from (packages/map3d/src/shapes.rs says how it's laid
 * out), and its doors: { numbers, doors: [{ key, x1, z1, x2, z2, bottom, top, secret }] }, in feet.
 * `found`: doors the viewer has seen that the scene doesn't mark (secret doors, to a player): each is
 * cut out of the wall it's in.
 */
export function sceneNumbers(map, scene, { found = [] } = {}) {
  const k = feetPerPx(map);
  const areas = boxed(map);
  const doors = new Map();
  for (const d of [...scene.doors, ...found]) if (!doors.has(doorKey(d))) doors.set(doorKey(d), d);
  const walls = [];
  const put = (wall, kind, [from, to]) => {
    const [x1, y1] = along(wall, from);
    const [x2, y2] = along(wall, to);
    const middle = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    const { top, roofs } = wallTopAt(map, { x1, y1, x2, y2, kind: kind === KINDS.low ? 'low' : 'wall' }, middle);
    const off = Math.max(1, squarePx(map) * 0.1) / (Math.hypot(x2 - x1, y2 - y1) || 1);
    const bottom = Math.min(groundAt(map, middle.x - (y2 - y1) * off, middle.y + (x2 - x1) * off, true), groundAt(map, middle.x + (y2 - y1) * off, middle.y - (x2 - x1) * off, true));
    // Indoors, the walls reach the roof.
    const height = kind === KINDS.low ? top : Math.max(top, ...roofs.filter((r) => r != null));
    walls.push([x1 * k, y1 * k, x2 * k, y2 * k, kind, styleOf(wall.style), bottom, height]);
    return { bottom, height };
  };
  for (const wall of scene.walls) {
    const holes = wall.type === 'wall' ? [...doors.values()].map((d) => doorOn(wall, d)).filter(Boolean) : [];
    for (const piece of pieces([...heightCuts(wall, areas), ...holes.flat()])) {
      const middle = (piece[0] + piece[1]) / 2;
      if (!holes.some(([from, to]) => middle > from && middle < to)) put(wall, KINDS[wall.type] ?? 0, piece);
    }
  }
  const leaves = [];
  for (const [key, d] of doors) {
    const style = d.style ?? scene.walls.find((w) => w.type === 'wall' && doorOn(w, d))?.style ?? 'stone';
    const { bottom } = put({ ...d, style }, OVER_DOOR, [0, 1]);
    leaves.push({ key, x1: d.x1 * k, z1: d.y1 * k, x2: d.x2 * k, z2: d.y2 * k, bottom, top: bottom + 7, secret: !!d.secret });
  }
  const feet = (points) => points.flatMap(([x, y]) => [x * k, y * k]);
  const list = (items) => [items.length, ...items.flat()];
  const climbs = (map.climbs ?? []).map((c) => {
    // The heights just past each end: the ends themselves lie on the edge.
    const reach = (squarePx(map) * 0.3) / (lineLength(c) || 1);
    const at = (x, y) => groundAt(map, x, y);
    const [dx, dy] = [(c.x2 - c.x1) * reach, (c.y2 - c.y1) * reach];
    return [c.kind === 'ladder' ? 1 : 0, c.x1 * k, c.y1 * k, at(c.x1 - dx, c.y1 - dy), c.x2 * k, c.y2 * k, at(c.x2 + dx, c.y2 + dy)];
  });
  const numbers = [
    map.image.width * k, map.image.height * k, map.ceiling ?? 0,
    ...list(walls),
    ...list((map.raised ?? []).map((a) => [a.height, a.bridge ? 1 : 0, a.points.length, ...feet(a.points)])),
    ...list(drops(map, areas).map(([x1, y1, x2, y2, low, high]) => [x1 * k, y1 * k, x2 * k, y2 * k, low, high])),
    ...list((map.roofs ?? []).map((r) => [r.height, Math.max(0, ROOF_MATERIALS.indexOf(r.material)), r.points.length, ...feet(r.points)])),
    ...list(climbs),
  ];
  return { numbers, doors: leaves };
}

/** Where the ground is cut away over pits, as shapes for paintFog (255: cut), or null with no pits. Where areas overlap the highest counts, so it's painted last. */
export function pitNumbers(map) {
  const areas = (map.raised ?? []).filter((a) => !a.bridge);
  if (!areas.some((a) => a.height < 0)) return null;
  const order = [...areas].sort((a, b) => a.height - b.height);
  return [order.length, ...order.flatMap((a) => [1, a.height < 0 ? 255 : 0, a.points.length, ...a.points.flat()])];
}

// ---------- fog and light ----------

/** How much of a spot each kind of fog shows, 0 (never seen) to 255 (in sight). */
export const FOG_SEEN = { cover: 0, dim: 96, glimpse: 160, clear: 255 };

/** Fog shapes (playerFogMask) for paintFog. The texture starts hidden, so no fog at all has to be said: `null` is a map without fog. */
export function fogNumbers(shapes, image) {
  if (!shapes) return [1, 0, FOG_SEEN.clear, 0, 0, image.width, image.height];
  const polygon = (points) => [points.length, ...points.flat()];
  return [shapes.length, ...shapes.flatMap((s) => {
    const seen = FOG_SEEN[s.fill] ?? 0;
    if (s.rings) return [2, seen, s.rings.length, ...s.rings.flatMap(polygon)];
    if (s.points) return s.clip ? [3, seen, ...polygon(s.points), ...polygon(s.clip)] : [1, seen, ...polygon(s.points)];
    return [0, seen, s.x, s.y, s.w, s.h];
  })];
}

/** The map's lights, already cut off by walls, for paintLight. */
export function lightNumbers(map) {
  const k = pxPerUnit(map);
  const lights = lightPolygons(map);
  return [lights.length, ...lights.flatMap((l) => [l.x, l.y, l.bright * k, l.dim * k, l.points.length, ...l.points.flat()])];
}
