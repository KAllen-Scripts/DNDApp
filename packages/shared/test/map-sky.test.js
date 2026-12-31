/** What's over and round a map in 3D (map-sky.js): what Automatic comes to, and which parts of a map are rooms. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { landRound, normalizeOutside, outsideOf, roomsMask } from '../src/map-sky.js';
import { normalizeDesign } from '../src/map-design.js';

const mapOf = (more = {}) => ({ image: { width: 200, height: 200 }, ceiling: null, ...more });
const says = (map, scene) => { const o = outsideOf(mapOf(map), { mood: 'day', ...scene }); return [o.sky, o.land, o.indoors].join(' '); };

test('3D sky: automatic goes by the light, the ground along the edge and the ceiling', () => {
  assert.equal(says({}, { round: 'grass' }), 'clear grass none');
  assert.equal(says({}, { mood: 'dusk', round: 'sea' }), 'sunset sea none');
  assert.equal(says({}, {}), 'clear mist none', 'an imported map: nothing is known of what is round it');
  assert.equal(says({}, { mood: 'underground' }), 'none mist all');
  assert.equal(says({ ceiling: 10 }, {}), 'none mist all', 'an imported dungeon with a ceiling');
  const dark = { fog: { enabled: true, sight: true, dark: true } };
  assert.equal(says(dark, { round: 'grass' }), 'none mist none', 'black in the dark');
  assert.equal(says({ ...dark, outside: { sky: 'night', land: null } }, { round: 'grass' }), 'night grass none', 'unless a sky was picked');
});

test('regression: in 3D a tavern\'s ceiling is over its rooms, not over the garden, which has a sky', () => {
  assert.equal(says({ ceiling: 10 }, { round: 'grass' }), 'clear grass rooms');
  // A 100 ft map, half a foot a pixel, with a house in the middle: a door, a window and an archway in its walls, and a fence outside.
  const wall = (x1, y1, x2, y2, type = 'wall') => ({ x1, y1, x2, y2, type });
  const scene = {
    walls: [wall(60, 60, 140, 60), wall(140, 60, 140, 100, 'window'), wall(140, 100, 140, 140, 'arch'), wall(60, 140, 140, 140), wall(60, 140, 60, 100), wall(20, 20, 40, 20, 'low'), wall(40, 20, 40, 40, 'low'), wall(40, 40, 20, 40, 'low'), wall(20, 40, 20, 20, 'low'), wall(170, 170, 176, 170), wall(176, 170, 176, 176), wall(176, 176, 170, 176), wall(170, 176, 170, 170), wall(10, 180, 60, 180)],
    doors: [wall(60, 60, 60, 100)],
  };
  const { data, width, height } = roomsMask(mapOf(), scene, 0.5);
  const inside = (x, y) => data[Math.floor((y / 200) * height) * width + Math.floor((x / 200) * width)] > 0;
  assert.ok(inside(100, 100) && inside(62, 80) && inside(100, 60), 'the house, up to and into its walls');
  assert.ok(!inside(56, 80) && !inside(144, 80) && !inside(5, 5), 'not outside it');
  assert.ok(!inside(30, 30), 'a fenced garden is outside');
  assert.ok(!inside(173, 173) && !inside(30, 180), 'nor is a post, or a wall on its own');
});

test('3D sky: what was picked goes first (the map, then the creator), and nonsense is Automatic', () => {
  const made = { round: 'grass', sky: 'storm', land: 'sea' };
  assert.equal(says({}, made), 'storm sea none');
  assert.equal(says({ outside: { sky: 'sunset', land: 'mountains' } }, made), 'sunset mountains none');
  assert.equal(says({ ceiling: 10, outside: { sky: 'none', land: null } }, made), 'none mist all', 'No sky puts the ceiling over everything');
  assert.equal(says({ ceiling: 10, outside: { sky: 'night', land: null } }, {}), 'night mist rooms', 'a sky on an imported map means it has an outside');
  assert.deepEqual(normalizeOutside({ sky: 'toString', land: 3 }), { sky: null, land: null });
  assert.deepEqual(normalizeOutside(null), { sky: null, land: null });
});

test('3D sky: the land round a design is what its edge is mostly made of', () => {
  const of = (...floor) => landRound(normalizeDesign({ cols: 4, rows: 4, floor }));
  assert.equal(of('gggg', 'gssg', 'gssg', 'WWgg'), 'grass');
  assert.equal(of('WWWW', 'WssW', 'WssW', 'gggg'), 'sea');
  assert.equal(of('ssss', 'sggs', 'sggs', 'ssss'), null, 'a room');
  assert.equal(of('....', '.gg.', '.gg.', '....'), null);
});
