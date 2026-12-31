/** Walking in the 3D map: map3d's walk() and shared/map-walk.js, in Node. Every move must be one the server takes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startMap3d } from '../public/map/3d/module.js';
import { WASM } from '../../map3d/build.mjs';
import { inTheWay, raisedBy, solidsOf, standsOn, stepBetween, tokenAt, walkedMove, walkWalls } from '@dndapp/shared/map-walk.js';
import { moveBlocked, pathCost } from '@dndapp/shared/map.js';
import { generateDesign } from '@dndapp/shared/map-generate.js';
import { designToMap } from '@dndapp/shared/map-design.js';

const map3d = await startMap3d(fs.readFileSync(WASM));

/** 20 x 20 squares of 10 pixels, 5 ft each: a pixel is half a foot. */
const mapOf = (more = {}) => ({ kind: 'battle', image: { width: 200, height: 200 }, grid: { size: 10, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' }, walls: [], doors: [], lights: [], tokens: [], raised: [], roofs: [], climbs: [], terrain: [], ceiling: null, wall_height: null, ...more });
const wall = (x1, y1, x2, y2, more = {}) => ({ id: 'w', x1, y1, x2, y2, door: false, open: false, kind: 'wall', ...more });
const token = { x: 45, y: 45, size: 1, elevation: 0, under: false };
const box = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
const legs = (from, move) => [from, ...move.path.map(([x, y]) => ({ x, y })), move];
const line = (...points) => points.flatMap((p, i) => (i ? Array.from({ length: 10 }, (_, k) => ({ x: points[i - 1][0] + ((p[0] - points[i - 1][0]) * (k + 1)) / 10, y: points[i - 1][1] + ((p[1] - points[i - 1][1]) * (k + 1)) / 10 })) : []));

test('3D walk: along a wall, not through it, however fast; and through a doorway', () => {
  map3d.setWalls(Float32Array.from([0, 10, 40, 10, 45, 10, 100, 10]));
  const along = map3d.walk(20, 8, 3, 3, 1);
  assert.ok(along.y <= 9.001 && along.x > 22.9, 'slides');
  assert.ok(map3d.walk(20, 8, 0, 500, 1).y <= 9.001);
  assert.ok(map3d.walk(42.5, 8, 0, 5, 1).y > 12.9, 'through a 5 ft door');
  map3d.setWalls(new Float32Array(0));
  assert.equal(map3d.walk(20, 8, 0, 5, 1).y, 13, 'nothing in the way any more');
  assert.equal(map3d.walk(20, 8, NaN, 5, 1).x, 20, 'nonsense goes nowhere');
});

test('3D walk: a random walk in made maps never crosses a wall, and the server would take every move it comes to', () => {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (const kind of ['dungeon', 'cave', 'village']) {
    const made = generateDesign(kind, { seed: 4 });
    const design = made.design ?? made;
    const map = mapOf({ ...designToMap(design, 70), image: { width: design.cols * 70, height: design.rows * 70 }, grid: { size: 70, x: 0, y: 0 } });
    const k = 5 / 70;
    // Start in the middle of a square with floor.
    const row = design.floor.findIndex((l) => /[^.]{4}/.test(l));
    const t = { ...token, x: (design.floor[row].search(/[^.]{4}/) + 1.5) * 70, y: (row + 0.5) * 70 };
    map3d.setWalls(walkWalls(map, t));
    let at = { x: t.x, y: t.y };
    let trail = [at];
    let moves = 0;
    for (let i = 0; i < 4000; i += 1) {
      const way = Math.floor(i / 40) * 2.4 + random();
      const p = map3d.walk(at.x * k, at.y * k, Math.cos(way) * 0.4, Math.sin(way) * 0.4, 1);
      const next = { x: Math.min(map.image.width, Math.max(0, p.x / k)), y: Math.min(map.image.height, Math.max(0, p.y / k)) };
      assert.ok(!moveBlocked(map, at, next, t) || Math.hypot(next.x - at.x, next.y - at.y) < 1e-3, `${kind}: through a wall at step ${i}`);
      at = next;
      trail.push(at);
      if (i % 25) continue;
      const move = walkedMove(map, t, trail);
      if (!move) continue;
      const route = legs(t, move);
      route.forEach((q, n) => assert.ok(!n || !moveBlocked(map, route[n - 1], q, t), `${kind}: a leg the server would refuse`));
      Object.assign(t, { x: move.x, y: move.y });
      trail = move.left;
      moves += 1;
    }
    assert.ok(moves > 20, `${kind}: it got about (${moves} moves)`);
  }
});

test('3D walk: round a corner needs a waypoint; in the same square there is nothing to send; behind a wall there is no way', () => {
  const map = mapOf({ walls: [wall(60, 0, 60, 60)] });
  const move = walkedMove(map, token, line([45, 45], [55, 75], [85, 45]));
  assert.deepEqual([move.x, move.y], [85, 45]);
  assert.ok(move.path.length >= 1);
  assert.ok(legs(token, move).every((q, i, all) => !i || !moveBlocked(map, all[i - 1], q, token)));
  assert.deepEqual([move.left.at(-1).x, move.left.at(-1).y], [85, 45], 'the trail goes on from there');
  assert.equal(walkedMove(map, token, line([45, 45], [47, 48])), null);
  assert.equal(walkedMove(mapOf({ walls: [wall(52, 0, 52, 200)] }), token, line([45, 45], [51, 45])), null, 'its square\'s middle is past the wall');
});

test('3D walk: a pit walked round costs no climb; a ledge is a climb, stairs and small steps are not', () => {
  const pit = mapOf({ raised: [{ points: box(60, 30, 90, 60), height: -20 }] });
  const round = walkedMove(pit, token, line([45, 45], [55, 75], [95, 75], [105, 45]));
  assert.equal(pathCost(pit, legs(token, round), token).climb, 0);
  assert.deepEqual([stepBetween(pit, token, { x: 59, y: 45 }, { x: 61, y: 45 })].map((s) => [s.feet, s.climb, s.sheer]), [[-20, true, false]]);
  assert.equal(stepBetween(pit, { ...token, climber: true }, { x: 59, y: 45 }, { x: 61, y: 45 }).climb, false);
  const low = mapOf({ raised: [{ points: box(60, 30, 90, 60), height: 2 }] });
  assert.equal(stepBetween(low, token, { x: 59, y: 45 }, { x: 61, y: 45 }).climb, false);
  const stairs = { ...pit, climbs: [{ kind: 'stairs', x1: 55, y1: 45, x2: 65, y2: 45 }] };
  assert.equal(stepBetween(stairs, token, { x: 59, y: 45 }, { x: 61, y: 45 }).climb, false);
  const cliff = mapOf({ raised: [{ points: box(60, 30, 90, 60), height: 20, sheer: true }] });
  assert.equal(stepBetween(cliff, token, { x: 59, y: 45 }, { x: 61, y: 45 }).sheer, true);
});

test('3D walk: one flying high enough goes over a wall and keeps its height above the map', () => {
  const map = mapOf({ walls: [wall(60, 0, 60, 200)], raised: [{ points: box(100, 0, 200, 200), height: 10 }] });
  const bird = { ...token, fly_speed: 60, elevation: 30 };
  assert.equal(walkWalls(map, token).length, 4);
  assert.equal(walkWalls(map, bird).length, 0);
  assert.equal(walkWalls(map, { ...bird, elevation: 5 }).length, 4);
  assert.equal(tokenAt(map, bird, { x: 150, y: 45, under: false }).elevation, 20);
  assert.equal(walkWalls(mapOf({ walls: [wall(60, 0, 60, 200, { door: true, open: true })] }), token).length, 0, 'an open door');
});

test('3D walk: which things are solid, what can be stood on, and nothing holds someone who is in it', () => {
  // A pixel is half a foot. The barrel has its outline as walls, as on a map from the creator.
  const thing = (a, x, y, w = 20, h = 10, rot = 0) => ({ a, x, y, w, h, rot });
  const barrel = box(95, 95, 105, 105);
  const map = mapOf({ walls: barrel.map(([x, y], i) => wall(x, y, ...barrel[(i + 1) % 4], { kind: 'low', sheer: true })), raised: [{ points: box(140, 0, 200, 60), height: 10 }] });
  const things = [thing('table', 40, 40, 20, 10, 90), thing('barrel', 100, 100, 10, 10), thing('tall_grass', 40, 100), thing('chandelier', 40, 40), thing('tree', 40, 160, 20, 20), thing('chest', 170, 30, 10, 10)];
  const solids = solidsOf(map, things);
  assert.equal(solids.length, 3, "the table, the tree and the chest; not what's pushed through or hangs, nor what the map's walls keep everyone out of");
  const [table, tree, chest] = solids;
  assert.deepEqual([table.top, table.flat, tree.flat, chest.bottom, chest.top], [3, true, false, 10, 12]);
  // Turned a quarter, the table is 4.4 ft across and 8.8 ft down, in the middle at (20, 20).
  assert.equal(standsOn(solids, 20, 24, 3), 3);
  assert.equal(standsOn(solids, 24, 20, 3), -Infinity, 'beside it');
  assert.equal(standsOn(solids, 20, 24, 0), -Infinity, 'too high to step onto');
  assert.deepEqual(inTheWay(solids, 23.5, 20, 0), [table]);
  assert.deepEqual(inTheWay(solids, 23.5, 20, 2), [], 'high enough in a jump');
  assert.deepEqual(inTheWay(solids, 20, 20, 0), [], 'already in it: free to walk out');
  assert.deepEqual([raisedBy(solids, 20, 20, 0), raisedBy(solids, 20, 80, 0), raisedBy(solids, 85, 15, 10)], [3, 0, 2], 'put down on the table, by the tree, on the chest up on the ledge');
});

test('3D walk: crates and fences are solids to climb over, and a crate walked round isn\'t climbed', () => {
  const sides = box(95, 95, 105, 105);
  const crate = sides.map(([x, y], i) => wall(x, y, ...sides[(i + 1) % 4], { kind: 'low', tall: 3, group: 'crate00' }));
  const map = mapOf({ walls: [...crate, wall(60, 0, 60, 60, { kind: 'low' })] });
  assert.equal(walkWalls(map, token).length, 0, 'no lines nobody can cross');
  const [thing, fence] = solidsOf(map, [{ a: 'crate', x: 100, y: 100, w: 10, h: 10, rot: 0 }]);
  assert.deepEqual([thing.top, fence.top, fence.flat], [3, 3, true]);
  assert.deepEqual([standsOn([fence], 30, 15, 3), standsOn([fence], 32, 15, 3), inTheWay([fence], 29, 15, 0).length], [3, -Infinity, 1]);
  const from = { ...token, x: 85, y: 105 };
  const round = walkedMove(map, from, line([85, 105], [85, 85], [115, 85], [115, 105]));
  assert.equal(pathCost(map, legs(from, round), from).climb, 0);
  assert.equal(pathCost(map, legs(token, walkedMove(map, token, line([45, 45], [85, 45]))), token).climb, 3, 'over the fence, as they went');
});
