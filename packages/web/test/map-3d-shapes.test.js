/** The 3D map's shapes: a map and its scene list through shared/map-3d.js and the committed map3d.wasm, in Node. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startMap3d } from '../public/map/3d/module.js';
import { WASM } from '../../map3d/build.mjs';
import { doorKey, eyesOf, feetPerPx, fogNumbers, has3d, lightNumbers, pitNumbers, sceneNumbers, standing } from '@dndapp/shared/map-3d.js';
import { ASSETS, WALL_STYLES } from '@dndapp/shared/map-design.js';
import { playerFogMask, ROOF_MATERIALS } from '@dndapp/shared/map.js';
import { ROOFS_3D, WALL_STYLES_3D } from '../public/map/3d/module.js';

const map3d = await startMap3d(fs.readFileSync(WASM));

/** A 20 x 20 square map at 10 pixels a square, so 1 pixel is half a foot. */
const mapOf = (more = {}) => ({ kind: 'battle', image: { width: 200, height: 200 }, grid: { size: 10, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' }, walls: [], doors: [], lights: [], tokens: [], raised: [], roofs: [], climbs: [], ceiling: null, wall_height: null, ...more });
const sceneOf = (more = {}) => ({ walls: [], doors: [], things: [], mood: 'day', floor: null, ...more });
const box = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
const build = (map, scene = sceneOf(), opts) => {
  const { numbers, doors } = sceneNumbers(map, scene, opts);
  const meshes = map3d.buildShapes(numbers);
  return { doors, meshes, group: (g) => meshes.find((m) => m.group === g) };
};
/** A mesh's triangles: { a, b, c (corners), n (its normal) }. */
const triangles = (m) => Array.from({ length: (m?.index.length ?? 0) / 3 }, (_, t) => {
  const [a, b, c] = [0, 1, 2].map((i) => [...m.position.slice(m.index[t * 3 + i] * 3, m.index[t * 3 + i] * 3 + 3)]);
  return { a, b, c, n: [...m.normal.slice(m.index[t * 3] * 3, m.index[t * 3] * 3 + 3)] };
});
const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
const minus = (u, v) => u.map((x, i) => x - v[i]);
const dot = (u, v) => u.reduce((s, x, i) => s + x * v[i], 0);
/** What a straight look from p to q meets first among some meshes: how far along it (0 to 1), or null. */
function hit(meshes, p, q) {
  let best = null;
  const d = minus(q, p);
  for (const { a, b, c } of meshes.filter(Boolean).flatMap(triangles)) {
    const [e1, e2] = [minus(b, a), minus(c, a)];
    const h = cross(d, e2);
    const det = dot(e1, h);
    if (Math.abs(det) < 1e-9) continue;
    const s = minus(p, a);
    const u = dot(s, h) / det;
    const w = cross(s, e1);
    const v = dot(d, w) / det;
    const t = dot(e2, w) / det;
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6 && t > 0 && t < 1 && (best == null || t < best)) best = t;
  }
  return best;
}
const wall = (x1, y1, x2, y2, type = 'wall', style = 'stone') => ({ x1, y1, x2, y2, type, style });

test('3D shapes: the page and the module name materials like the rest of the app', () => {
  assert.deepEqual(WALL_STYLES_3D, WALL_STYLES);
  assert.deepEqual(ROOFS_3D, ROOF_MATERIALS);
});

test('3D shapes: every triangle faces the way it says (or it would be drawn inside out)', () => {
  const L = [[20, 20], [80, 20], [80, 50], [50, 50], [50, 80], [20, 80]];
  const map = mapOf({
    ceiling: 40,
    raised: [{ points: L, height: 10 }, { points: [...L].reverse().map(([x, y]) => [x + 90, y]), height: -10 }, { points: box(20, 120, 80, 140), height: 12, bridge: true }],
    roofs: [{ points: box(100, 100, 180, 140), height: 12, material: 'slate' }, { points: box(100, 180, 120, 150), height: 12, material: 'thatch' }, { points: L.map(([x, y]) => [x, y + 100]), height: 20, material: 'stone' }],
    climbs: [{ kind: 'stairs', x1: 10, y1: 30, x2: 19, y2: 30 }, { kind: 'ladder', x1: 60, y1: 60, x2: 60, y2: 51 }],
  });
  const walls = ['wall', 'low', 'window', 'arch', 'one_way'].flatMap((type, i) => [wall(10 + i * 30, 5, 30 + i * 30, 5, type), wall(30 + i * 30, 18, 10 + i * 30, 8, type)]);
  const { meshes } = build(map, sceneOf({ walls, doors: [{ x1: 5, y1: 90, x2: 5, y2: 100, style: 'wood' }] }));
  assert.deepEqual(meshes.map((m) => m.group), ['ground', 'wall:stone', 'wall:wood', 'side', 'roof:thatch', 'roof:slate', 'roof:stone', 'ceiling', 'deck', 'stairs', 'top']);
  for (const m of meshes) {
    for (const { a, b, c, n } of triangles(m)) {
      const face = cross(minus(b, a), minus(c, a));
      const size = Math.hypot(...face);
      if (size < 1e-6) continue;
      assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-3, `${m.group}: a normal one long`);
      assert.ok(dot(face, n) / size > 0.99, `${m.group}: ${JSON.stringify({ a, b, c, n })}`);
    }
    assert.ok([...m.position, ...m.normal, ...m.uv].every(Number.isFinite), m.group);
  }
});

test('3D shapes: doors, windows and archways are open where they should be, and walls reach the roof', () => {
  // A wall across the map at y 100 (z 50 ft), looked through at x 50 ft.
  const look = (scene, y, map = mapOf(), opts) => hit(build(map, scene, opts).meshes.filter((m) => m.group.startsWith('wall')), [50, y, 40], [50, y, 60]) != null;
  const across = (type) => sceneOf({ walls: [wall(0, 100, 200, 100, type)] });
  assert.deepEqual([1, 5, 9].map((y) => look(across('wall'), y)), [true, true, true]);
  assert.deepEqual([1, 5, 9].map((y) => look(across('low'), y)), [true, false, false]);
  assert.deepEqual([1, 5, 9].map((y) => look(across('window'), y)), [true, false, true]);
  assert.deepEqual([1, 5, 9].map((y) => look(across('arch'), y)), [false, false, true]);
  assert.equal(look(across('wall'), 12), false, '10 ft unless the map says');
  assert.equal(look(across('wall'), 12, mapOf({ ceiling: 15 })), true, 'up to a ceiling');
  assert.equal(look(across('wall'), 12, mapOf({ roofs: [{ points: box(80, 60, 120, 100), height: 14 }] })), true, 'up to the roof on one side');
  const door = { x1: 95, y1: 100, x2: 105, y2: 100, style: 'stone' };
  const doorway = sceneOf({ walls: [wall(0, 100, 95, 100), wall(105, 100, 200, 100)], doors: [door] });
  assert.deepEqual([1, 5, 9].map((y) => look(doorway, y)), [false, false, true], 'the leaf is drawn on its own');
  // A secret door: wall, until the viewer's own map has it as a door.
  assert.deepEqual([1, 5, 9].map((y) => look(across('wall'), y)), [true, true, true]);
  assert.deepEqual([1, 5, 9].map((y) => look(across('wall'), y, mapOf(), { found: [door] })), [false, false, true]);
  const { doors } = build(mapOf(), across('wall'), { found: [door] });
  assert.deepEqual(doors, [{ key: doorKey({ x1: 105, y1: 100, x2: 95, y2: 100 }), x1: 47.5, z1: 50, x2: 52.5, z2: 50, bottom: 0, top: 7, secret: false }]);
});

test('3D shapes: a one-way wall shows only from its blind side, like in the sight rules', async () => {
  const { oneWayBlocks } = await import('@dndapp/shared/map.js');
  const w = { x1: 0, y1: 100, x2: 200, y2: 100, one_way: true };
  const [m] = build(mapOf(), sceneOf({ walls: [{ ...w, type: 'one_way', style: 'stone' }] })).meshes.filter((x) => x.group === 'wall:stone');
  for (const y of [90, 110]) assert.equal(triangles(m).every((t) => dot(t.n, minus([50, 5, y / 2], t.a)) > 0), oneWayBlocks(w, 100, y), `from y ${y}`);
});

test('3D shapes: raised ground, pits and bridges', () => {
  // An L-shaped pit in two pieces, as the creator makes it: no wall across it where they meet.
  const pit = mapOf({ raised: [{ points: box(40, 40, 120, 80), height: -10 }, { points: box(40, 80, 80, 160), height: -10 }] });
  const { meshes, group } = build(pit);
  assert.equal(hit([group('side')], [30, -5, 30], [30, -5, 60]), null, 'open from one piece to the other');
  assert.ok(hit([group('side')], [30, -5, 30], [30, -5, 90]) != null, 'a side at its end');
  assert.ok(hit([group('top')], [30, 5, 30], [30, -15, 30]) != null, 'a floor');
  assert.ok(meshes.length === 3);
  // The ground over it is cut away, but not over a platform standing in it.
  const cut = map3d.paintFog(pitNumbers({ ...pit, raised: [...pit.raised, { points: box(50, 50, 60, 60), height: 5 }] }), 20, 20, 0.1, 0.1);
  assert.deepEqual([[6, 6], [5, 5], [10, 10]].map(([x, y]) => cut[y * 20 + x]), [255, 0, 0]);
  assert.equal(pitNumbers(mapOf({ raised: [{ points: box(0, 0, 50, 50), height: 5 }] })), null);
  // A pit against a platform: one side, from the pit's floor to the platform's top.
  const cliff = build(mapOf({ raised: [{ points: box(40, 40, 80, 80), height: -10 }, { points: box(80, 40, 120, 80), height: 10 }] })).group('side');
  const at = triangles(cliff).filter((t) => [t.a, t.b, t.c].every((p) => p[0] === 40));
  assert.equal(at.length, 2);
  assert.deepEqual([Math.min(...at.flatMap((t) => [t.a[1], t.b[1], t.c[1]])), Math.max(...at.flatMap((t) => [t.a[1], t.b[1], t.c[1]]))], [-10, 10]);
  // Under a bridge you can walk; a platform is solid.
  const under = (bridge) => hit(build(mapOf({ raised: [{ points: box(80, 0, 120, 200), height: 12, ...(bridge && { bridge }) }] })).meshes, [30, 5, 50], [70, 5, 50]);
  assert.equal(under(true), null);
  assert.ok(under(false) != null);
  // Stairs go from one height to the other; on flat ground there are none.
  const stairs = (raised) => build(mapOf({ raised, climbs: [{ kind: 'stairs', x1: 50, y1: 100, x2: 79, y2: 100 }] })).group('stairs');
  const up = stairs([{ points: box(80, 0, 120, 200), height: 12 }]);
  assert.equal(Math.max(...up.position.filter((_, i) => i % 3 === 1)), 12);
  assert.equal(stairs([]), undefined);
});

test('3D fog: what the page paints is what the 2D fog says, and a map without fog is all seen', () => {
  const map = mapOf({
    walls: [{ x1: 100, y1: 0, x2: 100, y2: 200, kind: 'wall' }],
    tokens: [{ id: 'token01', kind: 'pc', user_id: 1, size: 1, x: 50, y: 100, conditions: [] }],
    raised: [{ points: box(20, 20, 40, 40), height: 20 }],
    fog: { enabled: true, sight: true, map: 'dark', memory: true, dark: false, shapes: [], explored: [{ x: 120, y: 0, w: 80, h: 100 }] },
  });
  const mask = playerFogMask(map, 1, { heights: false });
  const tex = map3d.paintFog(fogNumbers(mask, map.image), 40, 40, 0.2, 0.2);
  const at = (x, y) => tex[Math.floor(y * 0.2) * 40 + Math.floor(x * 0.2)];
  assert.deepEqual([at(50, 100), at(90, 10), at(150, 50), at(150, 150)], [255, 255, 96, 0]);
  assert.ok(playerFogMask(map, 1).length > mask.length, 'the 2D fog also has what the platform hides');
  assert.ok(map3d.paintFog(fogNumbers(null, map.image), 8, 8, 0.04, 0.04).every((v) => v === 255));
  assert.ok(map3d.paintFog(fogNumbers([], map.image), 8, 8, 0.04, 0.04).every((v) => v === 0), 'no shapes at all shows nothing');
});

test('3D light: bright beside a torch, fading to nothing, and not past a wall', () => {
  const map = mapOf({ walls: [{ x1: 120, y1: 0, x2: 120, y2: 200, kind: 'wall' }], lights: [{ x: 100, y: 100, bright: 20, dim: 20 }] });
  const tex = map3d.paintLight(lightNumbers(map), 200, 200, 1, 1);
  const at = (x) => tex[100 * 200 + x];
  assert.ok(at(100) > 250 && at(65) > at(45) && at(45) > at(25) && at(25) > 0, [100, 65, 45, 25].map(at).join());
  assert.deepEqual([at(10), at(130)], [0, 0]);
  assert.ok(map3d.paintLight([5, 1, 2], 8, 8, 1, 1).every((v) => v === 0), 'broken input stays dark');
});

test('3D: which maps, whose eyes, how big a pixel is and how tall things stand', () => {
  assert.equal(has3d(mapOf()), true);
  assert.equal(has3d({ kind: 'world' }), false);
  assert.equal(has3d(null), false);
  assert.equal(feetPerPx(mapOf()), 0.5);
  assert.ok(Math.abs(feetPerPx(mapOf({ scale: { distance: 1.5, unit: 'm', per: 'square' } })) - 0.492) < 0.001);
  const token = (id, kind, user_id) => ({ id, kind, user_id });
  const map = { tokens: [token('wolf', 'companion', 1), token('ogre', 'enemy', null), token('me', 'pc', 1), token('sam', 'pc', 2)] };
  assert.equal(eyesOf(map, 1).id, 'me');
  assert.equal(eyesOf(map, 1, 'wolf').id, 'wolf', 'their companion, when picked');
  assert.equal(eyesOf(map, 1, 'sam').id, 'me', "never someone else's");
  assert.equal(eyesOf(map, 3), null);
  for (const [key, a] of Object.entries(ASSETS)) {
    if (a.layer === 0) continue;
    const s = standing(key);
    assert.ok(['box', 'round', 'tree', 'pine'].includes(s.shape) && s.tall > 0 && s.tall <= 40 && s.from >= 0, key);
  }
  assert.deepEqual([standing('pine').shape, standing('table').tall, standing('chandelier').from, standing('upload').shape], ['pine', 3, 8, 'box']);
});
