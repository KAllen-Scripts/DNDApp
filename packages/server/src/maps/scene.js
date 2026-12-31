/**
 * What the 3D map needs beyond the map view (docs/spec/map-3d.md): each wall's type and style, the
 * doors, the things standing on a map made in the creator, and its mood. Worked out from the map as
 * it is now (walls the DM erased or added since the creator count), with the design only saying what a
 * wall or thing looks like.
 *
 * Players get less: secret doors, found or not, are plain wall, joined to the wall around them so
 * nothing marks where they are (the page opens one up when the player's own view has it as a door);
 * uploaded things have no id; nothing says where a thing leads or what it's labelled.
 */
import crypto from 'node:crypto';
import { designToMap, layerOf } from '@dndapp/shared/map-design.js';
import { landRound } from '@dndapp/shared/map-sky.js';

const TOUCH = 0.6; // pixels: map coordinates are rounded to a tenth, so ends that meet can be this far apart
const tenth = (v) => Math.round(v * 10) / 10;
const wallKey = (w) => [w.x1, w.y1, w.x2, w.y2].map(tenth).join();

/** Is this map's picture the one drawn from its design (not an imported one, or another variant the DM picked)? */
const showsDesign = (map) => !!map.design && !map.variant;

const UNDERGROUND = 0.25; // this much of a design left empty is solid rock: caves, mines and dungeons (0.38 and up); outdoor maps have none
const isUnderground = ({ floor }) => floor.reduce((n, line) => n + line.split('.').length - 1, 0) / (floor.length * floor[0].length) >= UNDERGROUND;

/** What the design says about each wall on the map: `looks` (key -> type and style) and `things` (the outlines of assets that block). */
function designWalls(design, cell) {
  const looks = new Map();
  const arches = [];
  for (const w of design.walls) {
    // One wall at a time, so each of its pieces (a curve has several) is known to be this wall's.
    const pieces = designToMap({ ...design, assets: [], paths: [], heights: undefined, roofs: undefined, walls: [w.type === 'arch' ? { ...w, type: 'wall' } : w] }, cell).walls;
    for (const p of pieces) {
      if (w.type === 'arch') arches.push({ ...ends(p), type: 'arch', style: w.style });
      else looks.set(wallKey(p), { type: w.type, style: w.style });
    }
  }
  const things = new Set(designToMap({ ...design, walls: [] }, cell).walls.map(wallKey));
  return { looks, arches, things };
}

/** A line's ends, always the same way round, so which way it was drawn doesn't show. */
function ends({ x1, y1, x2, y2 }) {
  const line = x1 < x2 || (x1 === x2 && y1 <= y2) ? [x1, y1, x2, y2] : [x2, y2, x1, y1];
  const [a, b, c, d] = line.map(tenth);
  return { x1: a, y1: b, x2: c, y2: d };
}

/** Two walls on one line that touch or overlap, as one; else null. */
function joined(a, b) {
  const [long, short] = Math.hypot(a.x2 - a.x1, a.y2 - a.y1) >= Math.hypot(b.x2 - b.x1, b.y2 - b.y1) ? [a, b] : [b, a];
  const len = Math.hypot(long.x2 - long.x1, long.y2 - long.y1);
  const ux = (long.x2 - long.x1) / len;
  const uy = (long.y2 - long.y1) / len;
  const along = (x, y) => (x - long.x1) * ux + (y - long.y1) * uy;
  const off = (x, y) => Math.abs((x - long.x1) * uy - (y - long.y1) * ux);
  if (off(short.x1, short.y1) > TOUCH || off(short.x2, short.y2) > TOUCH) return null;
  const s = [along(short.x1, short.y1), along(short.x2, short.y2)];
  if (Math.min(...s) > len + TOUCH || Math.max(...s) < -TOUCH) return null;
  const points = [[long.x1, long.y1, 0], [long.x2, long.y2, len], [short.x1, short.y1, s[0]], [short.x2, short.y2, s[1]]].sort((p, q) => p[2] - q[2]);
  return ends({ x1: points[0][0], y1: points[0][1], x2: points[3][0], y2: points[3][1] });
}

/** Plain walls with every run along one line, in one style, as a single wall. */
function joinWalls(walls) {
  const out = [];
  for (let wall of walls) {
    for (let i = 0; i < out.length;) {
      const one = out[i].style === wall.style && joined(out[i], wall);
      if (!one) {
        i += 1;
        continue;
      }
      wall = { ...wall, ...one };
      out.splice(i, 1);
      i = 0; // it's longer now: it may reach walls it didn't before
    }
    out.push(wall);
  }
  return out;
}

const inOrder = (list) => list.sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1 || a.y2 - b.y2 || a.x2 - b.x2 || (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

/**
 * The scene list: { walls: [{ x1, y1, x2, y2, type: wall | low | window | arch | one_way, style }],
 * doors: [{ x1, y1, x2, y2, style, secret? }], things: [{ a, x, y, w, h, rot, flip?, tint? }], mood (the design's, or underground),
 * sky?, land? (picked in the creator), round? (the land its edge ends in), floor }, in the map picture's pixels. `floor`: the key of the floor-only picture, or null to use the map's own.
 */
export function mapScene(map, { dm }) {
  const { design } = map;
  const cell = design ? map.image.width / design.cols : 0;
  const { looks, arches, things: outlines } = design ? designWalls(design, cell) : { looks: new Map(), arches: [], things: new Set() };
  const plain = [];
  const secrets = [];
  const others = [];
  const doors = [];
  for (const w of map.walls) {
    const made = w.source === 'creator';
    const look = made ? looks.get(wallKey(w)) : null;
    if (made && !look && outlines.has(wallKey(w))) continue; // the outline of a table or a tree: the thing itself is drawn
    const style = look?.style ?? 'stone';
    if (w.one_way) others.push({ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2, type: 'one_way', style }); // which way round it goes is which side is blind
    else if (w.door && (dm || !w.secret)) doors.push({ ...ends(w), style, ...(w.secret && { secret: true }) });
    else if (w.door) secrets.push({ ...ends(w), type: 'wall', style });
    else if (w.kind === 'low') others.push({ ...ends(w), type: look?.type === 'window' ? 'window' : 'low', style });
    else plain.push({ ...ends(w), type: 'wall', style });
  }
  // A secret door looks like the wall it's in, whatever style it was drawn with.
  for (const s of secrets) s.style = plain.find((w) => joined(w, s))?.style ?? s.style;
  const shown = showsDesign(map);
  const { sky, land } = design?.look ?? {};
  const round = design && landRound(design);
  const things = !shown ? [] : design.assets.filter((a) => layerOf(a) > 0).map((a) => ({
    a: a.a.startsWith('u:') ? 'upload' : a.a,
    x: tenth(a.x * cell), y: tenth(a.y * cell), w: tenth(a.w * cell), h: tenth(a.h * cell), rot: a.rot,
    ...(a.flip && { flip: true }),
    ...(a.tint && { tint: a.tint }),
  }));
  return {
    walls: inOrder([...joinWalls([...plain, ...secrets]), ...others, ...arches]),
    doors: inOrder(doors),
    things,
    mood: !design ? 'day' : isUnderground(design) ? 'underground' : design.look.mood,
    ...(sky && { sky }),
    ...(land && { land }),
    ...(round && { round }),
    floor: shown ? floorKey(design) : null,
  };
}

/** The part of a design that lies on the ground: floors, roads and rivers, and things under your feet. No walls, nothing standing, no labels. */
export const floorDesign = (design) => ({ ...design, walls: [], labels: [], assets: design.assets.filter((a) => layerOf(a) === 0).map((a) => ({ ...a, to: null, label: '' })) });

/** Changes when the floor-only picture does (and only then: a new wall doesn't change it). */
export function floorKey(design) {
  const { cols, rows, floor, paths, assets, look } = floorDesign(design);
  return crypto.createHash('sha256').update(JSON.stringify([cols, rows, floor, paths, assets, look.void, look.soft])).digest('hex').slice(0, 16);
}
