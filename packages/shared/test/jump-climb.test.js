/** Jumping, climbing and getting over obstacles by the books (PHB 2014 p. 182; 2024 pp. 363, 368): flight.js and map-height.js. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveBlocked, normalizeMap, obstaclesOver, pathCost } from '../src/map.js';
import { designToMap, normalizeDesign } from '../src/map-design.js';
import { jumpHeight } from '../src/flight.js';
import { computeSheet, normalizeSheet } from '../src/sheet.js';

// 10 px squares of 5 ft.
const mapOf = (more) => normalizeMap({ image: { width: 200, height: 200 }, grid: { size: 10, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' }, ...more });
const p = (x, y = 0) => ({ x: x * 10 + 5, y: y * 10 + 5 });
const fence = (more = {}) => ({ id: 'fence1', x1: 50, y1: 0, x2: 50, y2: 200, kind: 'low', ...more });
/** A crate in the square at column 5, row 0. */
const crate = (tall, more = {}) => [[51, 1], [59, 1], [59, 9], [51, 9]].map(([x1, y1], i, all) => ({ id: `crate${i}`, x1, y1, x2: all[(i + 1) % 4][0], y2: all[(i + 1) % 4][1], kind: 'low', tall, group: 'crate00', ...more }));
const jumper = (str) => ({ elevation: 0, jump: jumpHeight(Math.floor((str - 10) / 2)) });

test('jumping: 3 + the Strength modifier in feet after a run, half that standing, never below 0', () => {
  assert.deepEqual([6, 8, 10, 16, 20].map((s) => jumpHeight(Math.floor((s - 10) / 2))).map((j) => [j.run, j.stand]), [[1, 0], [2, 1], [3, 1], [6, 3], [8, 4]]);
  assert.equal(jumpHeight(-5).run, 0);
  assert.deepEqual(jumpHeight(null), { run: 3, stand: 1, from: 10 }, 'Strength 10 when nothing says');
});

test('climbing: the sheet knows who climbs at no extra cost, and the Athlete\'s and the Thief\'s jumps', () => {
  const of = (sheet) => computeSheet(normalizeSheet(sheet)).values;
  const rogue = (subclass, edition, level = 3) => ({ classes: [{ name: 'Rogue', subclass, level }], edition, abilities: { str: 8, dex: 18 } });
  assert.equal(of({}).climbs_by, '');
  assert.equal(of({ race: 'Tabaxi' }).climbs_by, "Cat's Claws");
  assert.equal(of(rogue('Thief', '2014')).climbs_by, 'Second-Story Work');
  assert.equal(of(rogue('Thief', '2014', 2)).climbs_by, '');
  assert.equal(of(rogue('Assassin', '2014')).climbs_by, '');
  assert.equal(of({ features: 'Feat: Athlete' }).climbs_by, 'Athlete');
  assert.equal(of({ features: 'Feat: Athlete' }).jump.from, 5);
  assert.equal(of({ features: 'Remarkable Athlete' }).climbs_by, '', "the Champion's is something else");
  const boots = (more) => of({ inventory: [{ name: 'Slippers of Spider Climbing', attunement: true, ...more }] }).climbs_by;
  assert.deepEqual([boots({ equipped: true, attuned: true }), boots({ equipped: true, attuned: false })], ['Slippers of Spider Climbing', '']);
  assert.equal(of({ abilities: { str: 16 } }).jump.run, 6);
});

test('obstacles: climbed over for extra movement, unless marked; walls and windows still stop you', () => {
  const [a, b] = [p(4), p(5)];
  const map = mapOf({ walls: [fence()] });
  assert.equal(moveBlocked(map, a, b), false);
  assert.equal(moveBlocked(mapOf({ walls: [fence({ sheer: true })] }), a, b), true);
  assert.equal(moveBlocked(mapOf({ walls: [fence({ kind: 'wall' })] }), a, b), true);
  // 3 ft up at 2 feet a foot, and down the other side for nothing.
  assert.deepEqual(pathCost(map, [a, b]), { value: 11, unit: 'ft', squares: 1, difficult: false, climb: 3, wall: false, under: false });
  assert.equal(pathCost(map, [a, b], { climber: true }).value, 8);
  assert.equal(pathCost(map, [a, b], { elevation: 10 }).value, 5, 'flying over it');
  // A waypoint on the fence doesn't make it two; there and back does.
  assert.equal(pathCost(map, [a, { x: 50, y: 5 }, b]).climb, 3);
  assert.equal(pathCost(map, [a, b, a]).climb, 6);
  // Two stretches of one fence, crossed where they meet.
  assert.equal(obstaclesOver(mapOf({ walls: [fence({ y2: 5 }), fence({ id: 'fence2', y1: 5 })] }), a, b).length, 1);
  const design = normalizeDesign({ cols: 4, rows: 4, floor: Array(4).fill('ssss'), walls: [{ x1: 1, y1: 0, x2: 1, y2: 2, type: 'window' }, { x1: 2, y1: 0, x2: 2, y2: 2, type: 'low' }] });
  assert.deepEqual(designToMap(design, 10).walls.map((w) => [w.kind, !!w.sheer]), [['low', true], ['low', false]]);
});

test('obstacles: a crate counts once, climbing on; getting off is free', () => {
  const map = mapOf({ walls: crate(4) });
  assert.deepEqual([pathCost(map, [p(4), p(5)]).climb, pathCost(map, [p(5), p(6)]).climb, pathCost(map, [p(4), p(6)]).climb], [4, 0, 4]);
  assert.equal(pathCost(map, [p(4), p(5)]).value, 13, '5 ft across and 4 ft up');
  assert.equal(pathCost(map, [p(4), p(5, 1)]).climb, 0, 'past its corner');
  assert.equal(pathCost(mapOf({ walls: crate(10) }), [p(4), p(6)]).climb, 20, 'far enough down that a drop would hurt: climbed both ways');
  assert.equal(pathCost(mapOf({ walls: crate(4), terrain: [{ id: 'rubble', points: [[50, 0], [60, 0], [60, 10], [50, 10]] }] }), [p(4), p(5)]).value, 10 + 12, 'in difficult terrain: 3 feet a foot');
  // The creator's things carry how tall they are.
  const design = normalizeDesign({ cols: 4, rows: 4, floor: Array(4).fill('ssss'), walls: [], assets: [{ a: 'bar', x: 2, y: 2, w: 2, h: 1, blocks: 'low' }] });
  const sides = normalizeMap({ image: { width: 40, height: 40 }, walls: designToMap(design, 10).walls.map((w, i) => ({ ...w, id: `side0${i}` })) }).walls;
  assert.deepEqual([sides.length, new Set(sides.map((w) => w.group)).size, sides[0].tall], [4, 1, 4]);
});

test('jumping up costs a foot a foot, when it can be jumped: more after a 10 ft run', () => {
  const map = mapOf({ walls: crate(3) });
  assert.deepEqual([pathCost(map, [p(4), p(5)], jumper(16)).value, pathCost(map, [p(4), p(5)], jumper(16)).jump], [8, 3], 'standing, Strength 16');
  assert.equal(pathCost(map, [p(4), p(5)], jumper(10)).value, 11, 'standing, Strength 10: 1 ft, so it climbs');
  assert.equal(pathCost(map, [p(2), p(5)], jumper(10)).value, 18, 'a run-up');
  const ledge = mapOf({ raised: [{ id: 'ledge1', points: [[50, 0], [200, 0], [200, 200], [50, 200]], height: 5 }] });
  assert.equal(pathCost(ledge, [p(2), p(5)], jumper(16)).value, 20);
  assert.equal(pathCost(ledge, [p(2), p(5)], jumper(10)).value, 25);
  assert.equal(pathCost(ledge, [p(5), p(2)], jumper(10)).value, 15, 'a 5 ft drop hurts nobody');
});

test('regression: climbing costs 2 feet of movement for every foot, 1 with a climbing speed, by the books', () => {
  const ladder = mapOf({ raised: [{ id: 'roof01', points: [[50, 0], [200, 0], [200, 200], [50, 200]], height: 10 }], climbs: [{ id: 'ladder', kind: 'ladder', x1: 48, y1: 5, x2: 52, y2: 5 }] });
  assert.equal(pathCost(ladder, [p(4), p(5)]).value, 5 + 20);
  assert.equal(pathCost(ladder, [p(4), p(5)], { climber: true }).value, 5 + 10);
});
