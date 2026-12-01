import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWalls, oneWayBlocks, pointInPolygon, sightPolygon } from '../src/map.js';

const map = (walls) => ({ image: { width: 400, height: 400 }, walls: normalizeWalls(walls, { width: 400, height: 400 }) });

test('a one-way wall blocks sight only from its blind side (left of the line as drawn, where its arrow points)', () => {
  // Across the middle, drawn left to right: its arrow points down (+y on screen), so the bottom is blind.
  const m = map([{ id: 'wall01', x1: 0, y1: 200, x2: 400, y2: 200, one_way: true }]);
  assert.equal(m.walls[0].one_way, true);
  assert.equal(oneWayBlocks(m.walls[0], 200, 300), true);
  assert.equal(oneWayBlocks(m.walls[0], 200, 100), false);
  const fromTop = sightPolygon(m, { x: 200, y: 100 });
  const fromBottom = sightPolygon(m, { x: 200, y: 300 });
  assert.ok(pointInPolygon(200, 350, fromTop), 'from the top it is see-through');
  assert.ok(!pointInPolygon(200, 50, fromBottom), 'from the bottom it blocks');
  // Ordinary walls block both ways; doors and obstacles can't be one-way.
  const plain = map([{ id: 'wall02', x1: 0, y1: 200, x2: 400, y2: 200 }]);
  assert.ok(!pointInPolygon(200, 350, sightPolygon(plain, { x: 200, y: 100 })));
  assert.equal(map([{ id: 'door01', x1: 0, y1: 200, x2: 400, y2: 200, door: true, one_way: true }]).walls[0].one_way, undefined);
});
