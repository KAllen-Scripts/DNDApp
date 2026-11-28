/**
 * Flying (owner, 2026-11-28): flyers over walls when high enough, roofs and
 * ceilings stopping them, fly speeds from stat blocks, and roofs in the creator.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMap, fallsNow, hoverFromText, moveBlocked, highestElevation, flyingElevation, flyFromText, flyMaxFromText, isFlying, roofAt } from '../src/map.js';
import { copyArea, designToMap, emptyDesign, fillHeight, heightAreas, normalizeDesign, paintHeightRect, pasteClip, transformClip } from '../src/map-design.js';
import { computeSheet, normalizeSheet } from '../src/sheet.js';
import { flySources } from '../src/flight.js';

// 100 px squares of 5 ft; a wall down the middle; a roof 30 ft up over the top right.
const map = normalizeMap({
  image: { width: 1000, height: 1000 }, grid: { size: 100 }, scale: { distance: 5, unit: 'ft', per: 'square' },
  walls: [{ id: 'wall01', x1: 500, y1: 0, x2: 500, y2: 1000 }, { id: 'fence1', x1: 0, y1: 900, x2: 400, y2: 900, kind: 'low' }],
  roofs: [{ id: 'roof01', points: [[500, 0], [1000, 0], [1000, 500], [500, 500]], height: 30 }],
  raised: [{ id: 'tower1', points: [[700, 600], [900, 600], [900, 800], [700, 800]], height: 40 }],
});
const flyer = (elevation, more = {}) => ({ size: 1, elevation, fly_speed: 30, ...more });

test('a flyer goes over a wall it is higher than (10 ft, or the map\'s wall height), an obstacle over 5 ft, never one under a roof', () => {
  const [a, b] = [{ x: 250, y: 750 }, { x: 650, y: 750 }];
  assert.equal(moveBlocked(map, a, b, { size: 1, elevation: 0 }), true, 'walking');
  assert.equal(moveBlocked(map, a, b, { size: 1, elevation: 20 }), true, 'up high without a flying speed');
  assert.equal(isFlying(flyer(0)), false, 'on the ground');
  assert.equal(moveBlocked(map, a, b, flyer(5)), true);
  assert.equal(moveBlocked(map, a, b, flyer(10)), false);
  assert.equal(moveBlocked({ ...map, wall_height: 25 }, a, b, flyer(15)), true);
  assert.equal(moveBlocked(map, { x: 200, y: 950 }, { x: 200, y: 850 }, flyer(5)), false, 'over the fence');
  // Under the roof (30 ft) the walls reach it; above it, it flies over the building.
  assert.equal(moveBlocked(map, { x: 250, y: 250 }, { x: 650, y: 250 }, flyer(20)), true);
  assert.equal(moveBlocked(map, { x: 250, y: 250 }, { x: 650, y: 250 }, flyer(30)), false);
  // A ceiling over the whole map.
  assert.equal(moveBlocked({ ...map, ceiling: 60, roofs: [] }, a, b, flyer(20)), true);
  assert.equal(roofAt({ ...map, ceiling: 60 }, 750, 250), 30, 'the lowest roof counts');
});

test('how high a flyer can go: its highest, and under a roof up to where its head meets it; moving keeps its height above the ground', () => {
  assert.equal(highestElevation(map, flyer(0, { x: 750, y: 250 })), 24);
  assert.equal(highestElevation(map, flyer(0, { x: 250, y: 250 })), null, 'open sky');
  assert.equal(highestElevation(map, flyer(0, { x: 250, y: 250, fly_max: 15 })), 15);
  assert.equal(highestElevation(map, flyer(0, { x: 750, y: 250, size: 3 })), 10, 'a 20 ft creature');
  // Onto the 40 ft tower top from 50 ft up: 10 ft above it; off again, back to 50.
  assert.equal(flyingElevation(map, flyer(50), { x: 650, y: 700 }, { x: 800, y: 700 }), 10);
  assert.equal(flyingElevation(map, flyer(10), { x: 800, y: 700 }, { x: 650, y: 700 }), 50);
  assert.equal(flyingElevation(map, flyer(20), { x: 800, y: 700 }, { x: 650, y: 700 }), 60);
  // Into a cave mouth under the roof from high up: no higher than the roof lets it.
  assert.equal(flyingElevation(map, flyer(45), { x: 750, y: 550 }, { x: 750, y: 450 }), 24);
});

test('a flyer knocked prone, incapacitated or held falls unless it can hover (a warning for the DM)', () => {
  assert.equal(fallsNow(flyer(20, { conditions: ['prone'] })), true);
  assert.equal(fallsNow(flyer(20, { conditions: ['grappled'] })), true, 'its speed is 0');
  assert.equal(fallsNow(flyer(20, { conditions: ['poisoned'] })), false);
  assert.equal(fallsNow(flyer(20, { conditions: ['unconscious'], hover: true })), false, 'it hovers');
  assert.equal(fallsNow(flyer(0, { conditions: ['prone'] })), false, 'on the ground');
  assert.equal(hoverFromText('fly 50 ft. (hover)'), true);
  assert.equal(hoverFromText('fly 60 ft.'), false);
});

test('fly speeds and highest heights from a stat block; races that fly', () => {
  assert.equal(flyFromText('10 ft., fly 60 ft. (hover)'), 60);
  assert.equal(flyFromText('30 ft., climb 30 ft.'), null);
  assert.equal(flyMaxFromText('5 ft., fly 30 ft. (max height 10 ft.)'), 10);
  assert.equal(flyMaxFromText('fly 60 ft.'), null);
});

test('roofs in the map creator: painted, filled up to walls whatever the floor, carried by copy, turn and paste, and given to the map', () => {
  let d = normalizeDesign(emptyDesign(10, 8));
  assert.equal('roofs' in d, false, 'none until one is painted');
  d = normalizeDesign(paintHeightRect(d, { x1: 1, y1: 1, x2: 4, y2: 3 }, 12, 'roofs'));
  assert.deepEqual(heightAreas(d, 'roofs').map((r) => r.height), [12]);
  assert.equal(d.heights[2][2], 0, 'the ground stays');
  // A fill spreads over every floor up to the map's edge here (no walls).
  const filled = fillHeight(normalizeDesign(emptyDesign(4, 4)), 1, 1, 8, 'roofs');
  assert.ok(filled.roofs.every((row) => row.every((v) => v === 8)));
  // Copied, turned a quarter and pasted, it comes too.
  const clip = transformClip(copyArea(d, { x1: 0, y1: 0, x2: 5, y2: 5 }), { rot: 90 });
  const pasted = normalizeDesign(pasteClip(normalizeDesign(emptyDesign(10, 8)), clip, { x: 0, y: 0 }));
  assert.deepEqual(heightAreas(pasted, 'roofs').map((r) => r.points), [[[2, 1], [4, 1], [4, 4], [2, 4]]]);
  // The map gets it as a roof, in pixels.
  assert.deepEqual(designToMap(d, 100).roofs, [{ points: [[100, 100], [400, 100], [400, 300], [100, 300]], height: 12 }]);
  assert.deepEqual(designToMap(normalizeDesign(emptyDesign(4, 4)), 100).roofs, []);
});

test('a sheet flies by its race, wings switched on, a flying item or the Fly spell (the books in the folder)', () => {
  const fly = (o, opts = {}) => computeSheet(normalizeSheet({ race: 'Human', ...o }), opts).values;
  assert.equal(fly({}).fly_speed, null);
  assert.equal(fly({ race: 'Aarakocra' }).fly_speed, 30, "Monsters of the Multiverse: its walking speed");
  assert.equal(fly({ race: 'Aarakocra', conditions: ['grappled'] }).fly_speed, 0, 'speed 0: so it falls');
  assert.equal(fly({ race: 'Tiefling' }).fly_speed, null, 'a tiefling without wings');
  assert.equal(fly({ race: 'Tiefling', flying: 'winged_tiefling' }).fly_speed, 30);
  assert.equal(fly({ race: 'Winged Tiefling' }).fly_speed, 30);
  // Aasimar from level 3, the 2024 dragonborn from level 5, a gem dragonborn's (with hover) from 5.
  const ids = (race, level, edition = '2014') => flySources(normalizeSheet({ race }), { level, edition }).map((s) => s.id);
  assert.ok(ids('Aasimar', 3).includes('heavenly_wings'));
  assert.ok(!ids('Aasimar', 2).includes('heavenly_wings'));
  assert.ok(ids('Dragonborn', 5, '2024').includes('draconic_flight'));
  assert.ok(!ids('Dragonborn', 5, '2014').includes('draconic_flight'));
  const gem = fly({ race: 'Gem Dragonborn', classes: [{ name: 'Fighter', level: 5 }], flying: 'gem_flight' });
  assert.deepEqual([gem.fly_speed, gem.fly_hover], [30, true]);
  // Items: worn (and attuned if it needs it); a carpet only had, at the speed in its name.
  assert.equal(fly({ inventory: [{ name: 'Winged Boots', equipped: 1 }], flying: 'winged_boots' }).fly_speed, 30);
  assert.equal(fly({ inventory: [{ name: 'Winged Boots' }], flying: 'winged_boots' }).fly_speed, null, 'not worn');
  assert.equal(fly({ inventory: [{ name: 'Wings of Flying', equipped: 1 }], flying: 'wings_of_flying' }).fly_speed, 60);
  assert.equal(fly({ inventory: [{ name: 'Carpet of Flying (5 ft. x 7 ft., 40 ft.)' }], flying: 'carpet_of_flying' }).fly_speed, 40);
  assert.equal(fly({ flying: 'fly_spell' }).fly_speed, 60);
  assert.equal(fly({ flying: 'fly_spell', overrides: { fly_speed: 45 } }).fly_speed, 45, 'what the player types is kept');
});
