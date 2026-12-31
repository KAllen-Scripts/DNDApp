/** Climbing over obstacles and jumping on a real map: what tokens carry, what a move costs, the DM's mark, and maps saved before. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, terrain } from './helpers.js';
import { applyDesign, markObstacles } from '../src/maps/store.js';
import { normalizeDesign } from '@dndapp/shared/map-design.js';
import { normalizeMap } from '@dndapp/shared/map.js';

async function yard(t) {
  const png = await terrain(700, 490, { size: 35 });
  const { id } = (await t.request('POST', `/campaigns/${t.campaign.id}/maps`, { body: { read: false, filename: 'yard.png', data: png.toString('base64') } })).json();
  const base = `/campaigns/${t.campaign.id}/maps/${id}`;
  await t.request('PATCH', base, { body: { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } } });
  const view = async (as = t.sam.token) => (await t.request('GET', base, { as })).json();
  return { base, view, add: async (body) => (await t.request('POST', `${base}/tokens`, { body })).json().token };
}
async function sheetIs(t, more) {
  const url = `/campaigns/${t.campaign.id}/sheet`;
  const { sheet, version } = (await t.request('GET', url, { as: t.sam.token })).json();
  assert.equal((await t.request('PUT', url, { as: t.sam.token, body: { sheet: { ...sheet, ...more }, version } })).statusCode, 200);
}

test('a player climbs over a fence for 2 feet a foot; the DM can say it can\'t be climbed', async () => {
  const t = await setup();
  try {
    const { base, view, add } = await yard(t);
    const sam = await add({ kind: 'pc', name: 'Sam', user_id: t.sam.id, x: 297.5, y: 227.5 });
    const fence = (await t.request('PATCH', `${base}/walls`, { body: { add: { x1: 350, y1: 0, x2: 350, y2: 490, kind: 'low' } } })).json().walls[0];
    await t.request('POST', `${base}/combat`, { body: { action: 'start' } });
    const move = (x) => t.request('PATCH', `${base}/tokens/${sam.id}`, { as: t.sam.token, body: { x, y: 227.5 } });
    assert.equal((await move(367.5)).statusCode, 200);
    assert.equal((await view()).combat.entries.find((e) => e.id === sam.id).moved, 16, '10 ft across, 3 ft up');
    assert.equal((await t.request('PATCH', `${base}/walls`, { as: t.sam.token, body: { sheer: fence.id } })).statusCode, 403);
    assert.equal((await t.request('PATCH', `${base}/walls`, { body: { sheer: fence.id } })).json().walls[0].sheer, true);
    assert.equal((await view()).walls[0].sheer, true, 'their page needs it');
    assert.equal((await move(297.5)).statusCode, 400);
    await t.request('PATCH', `${base}/walls`, { body: { sheer: fence.id } });
    assert.equal((await move(297.5)).statusCode, 200);
    const wall = (await t.request('PATCH', `${base}/walls`, { body: { add: { x1: 0, y1: 10, x2: 90, y2: 10 } } })).json().walls[1];
    assert.equal((await t.request('PATCH', `${base}/walls`, { body: { sheer: wall.id } })).statusCode, 400);
  } finally {
    await t.cleanup();
  }
});

test('tokens carry how high they jump: the sheet\'s Strength, a stat block\'s, 10 without; not while prone', async () => {
  const t = await setup();
  try {
    const { base, view, add } = await yard(t);
    const sam = await add({ kind: 'pc', name: 'Sam', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const ogre = await add({ kind: 'enemy', name: 'Ogre', x: 122.5, y: 52.5, stats: { text: 'Ogre. STR 19 (+4) DEX 8 (-1)', speed: '40 ft.' } });
    const jump = async (id) => { const { run, stand } = (await view(t.dmToken)).tokens.find((x) => x.id === id).jump; return [run, stand]; };
    assert.deepEqual([await jump(sam.id), await jump(ogre.id)], [[3, 1], [7, 3]]);
    await sheetIs(t, { abilities: { str: 16, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } });
    assert.deepEqual(await jump(sam.id), [6, 3]);
    await t.request('PATCH', `${base}/tokens/${ogre.id}`, { body: { conditions: ['prone'] } });
    assert.deepEqual(await jump(ogre.id), [0, 0]);
  } finally {
    await t.cleanup();
  }
});

test('regression: a player character with a climbing speed on its sheet climbs at no extra cost, not only in Wild Shape', async () => {
  const t = await setup();
  try {
    const { view, add } = await yard(t);
    const sam = await add({ kind: 'pc', name: 'Sam', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const climber = async () => (await view()).tokens.find((x) => x.id === sam.id).climber;
    assert.equal(await climber(), false);
    await sheetIs(t, { race: 'Tabaxi' });
    assert.equal(await climber(), true);
  } finally {
    await t.cleanup();
  }
});

test('a map saved before obstacles could be climbed learns its crates\' heights and its windows, once; the DM\'s own say stays', () => {
  const design = normalizeDesign({ cols: 12, rows: 10, floor: Array(10).fill('s'.repeat(12)), walls: [{ x1: 1, y1: 1, x2: 3, y2: 1, type: 'window', style: 'stone' }, { x1: 1, y1: 3, x2: 3, y2: 3, type: 'low', style: 'wood' }], assets: [{ a: 'bar', x: 6, y: 6, w: 2, h: 1, rot: 0, blocks: 'low' }] });
  const now = normalizeMap(applyDesign({ name: 'Inn', image: { file: 'image.webp', type: 'image/webp', width: 840, height: 700 } }, design, 70));
  const old = structuredClone(now);
  for (const w of old.walls) { delete w.tall; delete w.sheer; delete w.group; }
  markObstacles(old);
  assert.deepEqual(normalizeMap(old).walls, now.walls);
  assert.deepEqual(now.walls.map((w) => [w.tall ?? null, w.sheer ?? null]), [[null, true], [null, null], [4, null], [4, null], [4, null], [4, null]]);
  // The DM says the window can be climbed: a later start, or saving again in the creator, leaves that.
  old.walls[0].sheer = false;
  markObstacles(old);
  assert.equal(normalizeMap(applyDesign(normalizeMap(old), design, 70)).walls[0].sheer, false);
});
