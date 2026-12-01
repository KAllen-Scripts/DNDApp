/** Cover on the map (shared/cover.js): walls and creatures between the attacker and the target. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverFrom } from '../src/cover.js';

/** A 20 x 20 grid of 10 px squares. */
const map = (walls = [], tokens = []) => ({ image: { width: 200, height: 200 }, grid: { size: 10, x: 0, y: 0 }, walls, tokens });
const at = (id, col, row, more = {}) => ({ id, name: id, x: col * 10 + 5, y: row * 10 + 5, size: 1, ...more });

test('cover: none in the open; half behind a short wall or another creature; three-quarters behind a slit; total behind a wall', () => {
  const archer = at('archer', 2, 5);
  const goblin = at('goblin', 8, 5);
  assert.equal(coverFrom(map([], [archer, goblin]), archer, goblin).level, 'none');
  // A wall covering the bottom half of the goblin's square, just in front of it.
  const low = { x1: 70, y1: 55, x2: 70, y2: 70 };
  assert.equal(coverFrom(map([low], [archer, goblin]), archer, goblin).level, 'half');
  // A creature in between: half cover, named.
  const ally = at('Bram', 5, 5);
  assert.deepEqual(coverFrom(map([], [archer, ally, goblin]), archer, goblin), { level: 'half', bonus: 2, reason: 'Bram is in the way' });
  // An arrow slit: wall all along x = 70 except a gap at the middle.
  const slit = [{ x1: 70, y1: 0, x2: 70, y2: 54 }, { x1: 70, y1: 56, x2: 70, y2: 200 }];
  assert.equal(coverFrom(map(slit, [archer, goblin]), archer, goblin).level, 'three_quarters');
  // A whole wall: total cover; an open door in it doesn't count.
  const wall = { x1: 70, y1: 0, x2: 70, y2: 200 };
  assert.equal(coverFrom(map([wall], [archer, goblin]), archer, goblin).level, 'total');
  assert.equal(coverFrom(map([{ ...wall, door: true, open: true }], [archer, goblin]), archer, goblin).level, 'none');
  // A low wall (an obstacle) gives cover but never total.
  assert.equal(coverFrom(map([{ ...wall, kind: 'low' }], [archer, goblin]), archer, goblin).level, 'three_quarters');
  // From a point (a spell's origin) on the far side of the goblin: nothing between.
  assert.equal(coverFrom(map([low], [goblin]), { id: null, x: 100, y: 55 }, goblin).level, 'none');
});
