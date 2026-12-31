/**
 * Flying on the Map tab (owner, 2026-11-28): the token bar's Fly and Max
 * boxes, flying over a wall when high enough, the Roof tool in Edit map, and
 * the wall height and ceiling in Map settings.
 *
 * The map view is 700 x 490 and fitted, so a point on screen is the same
 * point on the map (35 px squares, 5 ft each).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm, importMap, addToken, mapReading, createFakeLLM } from './helpers.js';

const mapLLM = () => createFakeLLM({ structured: async () => mapReading() });
const SHOWN = { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } };

async function openMapTab(page) {
  page.click('[data-tab=map]');
  page.setRect('#map-view', { width: 700, height: 490 });
  page.click('#map-fit');
  await page.settle();
}

const tokenEl = (page, name) => page.$(`#map-tokens .token[aria-label="${name}"]`);
const mapOf = async (t, map) => (await t.request('GET', `/campaigns/${t.campaign.id}/maps/${map.id}`)).json();

function click(page, x, y, target = '#map-view') {
  page.pointer(target, 'pointerdown', { clientX: x, clientY: y });
  page.pointer('#map-view', 'pointerup', { clientX: x, clientY: y });
}

test('a player flies their token over a wall once high enough, with Fly and Up in the token bar', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      await t.request('PATCH', `/campaigns/${t.campaign.id}/maps/${map.id}/walls`, { body: { add: { x1: 140, y1: 0, x2: 140, y2: 490 } } });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 122.5, y: 52.5 });
      return { map };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    const drag = async (x) => {
      page.pointer(tokenEl(page, 'Thorin'), 'pointerdown', { clientX: 122, clientY: 52 });
      page.pointer('#map-view', 'pointermove', { clientX: x, clientY: 52 });
      const label = page.text('#map-measure');
      page.pointer('#map-view', 'pointerup', { clientX: x, clientY: 52 });
      await page.settle();
      return label;
    };
    assert.match(await drag(157), /a wall in the way/);
    assert.equal((await mapOf(t, map)).tokens[0].x, 122.5, 'walking: the wall stops it');
    page.key(tokenEl(page, 'Thorin'), 'Enter');
    page.type('#map-selection [aria-label="Flying speed in feet"]', '60');
    await page.settle();
    page.type('#map-selection [aria-label="Feet above the ground"]', '15');
    await page.settle();
    assert.equal((await mapOf(t, map)).tokens[0].fly, 60);
    const label = await drag(157);
    assert.match(label, /flying 15 ft up/);
    assert.doesNotMatch(label, /wall in the way/);
    assert.equal((await mapOf(t, map)).tokens[0].x, 157.5, 'over the 10 ft wall');
    assert.equal(page.$('#map-selection [aria-label="Highest it can fly, in feet"]'), null, "how high it can fly is the DM's");
  });
});

test('the DM drags a roof at the height in the box, clicks it to change its height, erases it, and sets walls and a ceiling in Map settings', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => ({ map: await importMap(t, { patch: SHOWN }), dana: await addDm(t) }),
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    page.click('#map-edit');
    page.click('[data-wall-mode=roof]');
    page.type('#map-roof-height', '20');
    page.pointer('#map-view', 'pointerdown', { clientX: 40, clientY: 40 });
    page.pointer('#map-view', 'pointermove', { clientX: 100, clientY: 90 });
    assert.ok(page.$('#map-terrain polygon.roof'), 'drawn while dragging');
    page.pointer('#map-view', 'pointerup', { clientX: 100, clientY: 90 });
    await page.settle();
    const saved = (await mapOf(t, map)).roofs;
    assert.deepEqual(saved.map((r) => [r.points, r.height]), [[[[35, 35], [105, 35], [105, 105], [35, 105]], 20]]);
    assert.equal(page.$('#map-terrain .roof-label').textContent, 'roof 20 ft');
    page.type('#map-roof-height', '12');
    click(page, 70, 70);
    await page.settle();
    assert.equal((await mapOf(t, map)).roofs[0].height, 12);
    page.click('[data-wall-mode=erase]');
    click(page, 70, 70);
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).roofs, []);

    page.click('#map-settings');
    page.type('#map-dialog [aria-label="Wall height in feet"]', '25');
    page.type('#map-dialog [aria-label="Ceiling height in feet"]', '30');
    page.type('#map-dialog [aria-label="Sky in 3D"]', 'sunset');
    page.submit('#map-dialog form');
    await page.settle();
    const m = await mapOf(t, map);
    assert.deepEqual([m.wall_height, m.ceiling], [25, 30]);
    assert.deepEqual(m.outside, { sky: 'sunset', land: null });
  });
});

test('a flyer knocked prone shows it falls (unless it hovers); Fall drops it, rolls the damage and leaves it prone', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      await addToken(t, map, { kind: 'enemy', name: 'Harpy', x: 122.5, y: 52.5, elevation: 20, conditions: ['prone'], stats: { text: 'Harpy', speed: '20 ft., fly 40 ft.' } });
      await addToken(t, map, { kind: 'enemy', name: 'Wisp', x: 192.5, y: 52.5, elevation: 20, conditions: ['prone'], stats: { text: 'Wisp', speed: 'fly 50 ft. (hover)' } });
      return { map, dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    assert.equal(tokenEl(page, 'Harpy').querySelector('.token-up').textContent, '↑20 falls!');
    assert.equal(tokenEl(page, 'Wisp').querySelector('.token-up').textContent, '↑20');

    // Fall: 2d6 for 20 ft, from "The ground", on a card; it's on the ground after.
    page.key(tokenEl(page, 'Harpy'), 'Enter');
    page.window.confirm = () => true;
    page.click(page.$$('#map-selection button').find((b) => b.textContent === 'Fall'));
    await page.waitFor(() => t.maps.get(t.campaign.id, map.id).tokens.find((x) => x.name === 'Harpy').elevation === 0, { what: 'the harpy on the ground' });
    const now = t.maps.get(t.campaign.id, map.id);
    const after = now.tokens.find((x) => x.name === 'Harpy');
    assert.ok(after.conditions.includes('prone'));
    const entry = now.attacks.at(-1);
    assert.equal(entry.attacker.name, 'The ground');
    assert.equal(entry.action.name, 'Fall (20 ft)');
    assert.equal(entry.action.dice, '2d6');
    assert.ok(entry.targets[0].amount >= 2 && entry.targets[0].amount <= 12);
  });
});
