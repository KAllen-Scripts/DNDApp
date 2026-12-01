import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveBlocked, normalizeClimbs, normalizeRaised, sheerBlocked } from '../src/map.js';

const image = { width: 700, height: 700 };
const map = (sheer, climbs = []) => ({
  image, grid: { size: 70, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' }, walls: [],
  raised: normalizeRaised([{ id: 'wallwalk1', points: [[280, 0], [420, 0], [420, 700], [280, 700]], height: 15, sheer }], image),
  climbs: normalizeClimbs(climbs, image),
});

test('a sheer raised area can only be walked onto or off by its stairs or a ladder (or by a climber or flyer)', () => {
  const a = { x: 105, y: 105 };
  const b = { x: 350, y: 105 };
  assert.equal(moveBlocked(map(false), a, b), false, 'an ordinary raised area is climbed (costs extra), not blocked');
  assert.equal(moveBlocked(map(true), a, b), true);
  assert.equal(sheerBlocked(map(true), b, a), true, 'down off it too');
  assert.equal(moveBlocked(map(true), { x: 350, y: 105 }, { x: 350, y: 600 }), false, 'walking along the top is fine');
  const stairs = [{ id: 'stairs001', kind: 'stairs', x1: 210, y1: 105, x2: 300, y2: 105 }];
  assert.equal(moveBlocked(map(true, stairs), a, b), false, 'by the stairs');
  assert.equal(moveBlocked(map(true), a, b, { climber: true }), false);
  assert.equal(moveBlocked(map(true), a, b, { fly_speed: 30, elevation: 20 }), false);
});
