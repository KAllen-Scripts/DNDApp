/**
 * Flying on maps (owner, 2026-11-28): fly speeds and highest heights on any
 * token, flyers going over walls when high enough, and roofs stopping them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, createFakeLLM, terrain } from './helpers.js';

const readOut = { readable: true, kind: 'battle', name: 'Courtyard', description: '', grid: { visible: true, columns: 20, rows: 14 }, scale: { distance: 5, unit: 'ft', per: 'square' }, notes: '' };

async function yard(t) {
  const png = await terrain(700, 490, { size: 35 });
  const id = (await t.request('POST', `/campaigns/${t.campaign.id}/maps`, { body: { read: true, filename: 'yard.png', data: png.toString('base64') } })).json().id;
  while (t.maps.get(t.campaign.id, id).reading.status === 'pending') await new Promise((r) => setTimeout(r, 10));
  const base = `/campaigns/${t.campaign.id}/maps/${id}`;
  await t.request('PATCH', base, { body: { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } } });
  return base;
}

test('fly speeds: the Fly box, else the sheet (race, Wild Shape form) or the stat block; a highest height from the stat block', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const base = await yard(t);
    const add = async (body) => (await t.request('POST', `${base}/tokens`, { body })).json().token;
    const sam = await add({ kind: 'pc', name: 'Sam', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const bat = await add({ kind: 'enemy', name: 'Bat', x: 122.5, y: 52.5, stats: { text: 'Giant Bat', speed: '10 ft., fly 60 ft. (max height 20 ft.)' } });
    const tok = async (id, as) => (await t.request('GET', base, { as })).json().tokens.find((x) => x.id === id);
    assert.equal((await tok(bat.id)).fly_speed, 60);
    assert.equal((await tok(bat.id)).fly_max, 20);
    assert.equal((await tok(sam.id, t.sam.token)).fly_speed, null, 'no sheet: no flying');
    const sheet = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token })).json();
    await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...sheet.sheet, race: 'Aarakocra' }, version: sheet.version } });
    assert.equal((await tok(sam.id, t.sam.token)).fly_speed, 30, "an aarakocra's wings: its walking speed");
    // The Fly spell: a player sets their own Fly box; 0 grounds them.
    await t.request('PATCH', `${base}/tokens/${sam.id}`, { as: t.sam.token, body: { fly: 60 } });
    assert.equal((await tok(sam.id, t.sam.token)).fly_speed, 60);
    await t.request('PATCH', `${base}/tokens/${sam.id}`, { as: t.sam.token, body: { fly: 0 } });
    assert.equal((await tok(sam.id, t.sam.token)).fly_speed, null);
    // The highest height is the DM's (a player can't lift their own limit).
    assert.equal((await t.request('PATCH', `${base}/tokens/${sam.id}`, { as: t.sam.token, body: { fly_max: 100 } })).statusCode, 403);
  } finally {
    await t.cleanup();
  }
});

test('flyers go over walls when high enough, not under a roof; players fly no higher than they can; flying moves at the fly speed', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const base = await yard(t);
    // A wall down the middle; a roof over the top half of the right side.
    await t.request('PATCH', `${base}/walls`, { body: { add: { x1: 350, y1: 0, x2: 350, y2: 490 } } });
    const sam = (await t.request('POST', `${base}/tokens`, { body: { kind: 'pc', name: 'Sam', user_id: t.sam.id, x: 297.5, y: 402.5 } })).json().token;
    const move = (body) => t.request('PATCH', `${base}/tokens/${sam.id}`, { as: t.sam.token, body });
    const view = async () => (await t.request('GET', base, { as: t.sam.token })).json();
    const me = async () => (await view()).tokens.find((x) => x.id === sam.id);

    assert.equal((await move({ x: 402.5, y: 402.5 })).statusCode, 400, 'walking: the wall is in the way');
    // Up 15 ft without a fly speed (climbing): still in the way.
    await move({ elevation: 15 });
    assert.equal((await move({ x: 402.5, y: 402.5 })).statusCode, 400);
    // Flying at 5 ft: under the 10 ft wall's top.
    await move({ fly: 30, elevation: 5 });
    const low = await move({ x: 402.5, y: 402.5 });
    assert.equal(low.statusCode, 400);
    assert.match(low.json().error, /fly higher/);
    // At 15 ft: over it. The DM's taller walls (Map settings) stop it again.
    await move({ elevation: 15 });
    assert.equal((await move({ x: 402.5, y: 402.5 })).statusCode, 200);
    await t.request('PATCH', base, { body: { wall_height: 20 } });
    assert.equal((await move({ x: 297.5, y: 402.5 })).statusCode, 400);
    await t.request('PATCH', base, { body: { wall_height: null } });
    assert.equal((await move({ x: 297.5, y: 402.5 })).statusCode, 200);

    // A roof 30 ft up over the top right: flying in under it over the wall is blocked, over the roof isn't.
    const roofs = (await t.request('PATCH', `${base}/roofs`, { body: { add: { points: [[350, 0], [700, 0], [700, 245], [350, 245]], height: 30 } } })).json().roofs;
    assert.equal(roofs.length, 1);
    assert.equal((await t.request('PATCH', `${base}/roofs`, { as: t.sam.token, body: { clear: 'all' } })).statusCode, 403, "roofs are the DM's");
    assert.deepEqual((await view()).roofs, [{ points: roofs[0].points, height: 30 }], 'their page needs the roofs');
    // What it's made of (how it's drawn in play): the DM sets it, players get it, a made-up one is refused.
    assert.equal((await t.request('PATCH', `${base}/roofs`, { body: { set: { id: roofs[0].id, material: 'slate' } } })).statusCode, 200);
    assert.equal((await view()).roofs[0].material, 'slate');
    assert.equal((await t.request('PATCH', `${base}/roofs`, { body: { set: { id: roofs[0].id, material: 'cheese' } } })).statusCode, 400);
    await move({ x: 297.5, y: 122.5 });
    assert.equal((await move({ x: 402.5, y: 122.5 })).statusCode, 400, 'the roof is over the far side');
    await move({ elevation: 35 });
    assert.equal((await move({ x: 402.5, y: 122.5 })).statusCode, 200, 'above the roof');
    // Under the roof a 6 ft flyer goes no higher than 24 ft (the DM can put it anywhere).
    await t.request('PATCH', `${base}/tokens/${sam.id}`, { body: { elevation: 5 } });
    await move({ elevation: 100 });
    assert.equal((await me()).elevation, 24);
    // A ceiling over the whole map does the same everywhere.
    await t.request('PATCH', `${base}/roofs`, { body: { clear: 'all' } });
    await t.request('PATCH', base, { body: { ceiling: 12 } });
    await t.request('PATCH', `${base}/tokens/${sam.id}`, { body: { x: 297.5, y: 402.5, elevation: 2 } });
    await move({ elevation: 50 });
    assert.equal((await me()).elevation, 6);
    assert.equal((await move({ x: 402.5, y: 402.5 })).statusCode, 400, 'indoors: the walls reach the ceiling');
    await t.request('PATCH', base, { body: { ceiling: null } });
    // A highest height the DM set.
    await t.request('PATCH', `${base}/tokens/${sam.id}`, { body: { fly_max: 10 } });
    await move({ elevation: 50 });
    assert.equal((await me()).elevation, 10);

    // In a fight a flyer moves at its fly speed, and flying up costs its feet.
    await t.request('PATCH', `${base}/tokens/${sam.id}`, { body: { fly_max: null, elevation: 15 } });
    await t.request('POST', `${base}/combat`, { body: { action: 'start' } });
    await t.request('POST', `${base}/combat`, { body: { action: 'set', id: sam.id, init: 20 } });
    await t.request('POST', `${base}/combat`, { body: { action: 'next' } });
    assert.equal((await me()).move_speed, 30);
    await t.request('PATCH', `${base}/tokens/${sam.id}`, { body: { fly: 60 } });
    assert.equal((await me()).move_speed, 60);
    assert.equal((await me()).walk_speed, null, 'no sheet, so no walking speed known');
    // The DM's speed is its walking speed: flying, it still moves at its flying speed.
    await t.request('PATCH', `${base}/tokens/${sam.id}`, { body: { speed: 25 } });
    assert.deepEqual([(await me()).move_speed, (await me()).walk_speed], [60, 25]);
    await move({ elevation: 25 });
    const moved = async () => (await t.request('GET', base)).json().combat.entries.find((e) => e.id === sam.id).moved;
    assert.equal(await moved(), 10);
    await move({ x: 402.5, y: 402.5 });
    assert.equal(await moved(), 25, '10 ft up, then 3 squares');
  } finally {
    await t.cleanup();
  }
});

test('a flyer keeps its height above the ground as it goes: lower over a roof, landing on the ground', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const base = await yard(t);
    await t.request('PATCH', `${base}/raised`, { body: { add: { points: [[350, 0], [700, 0], [700, 490], [350, 490]], height: 10 } } });
    const sam = (await t.request('POST', `${base}/tokens`, { body: { kind: 'pc', name: 'Sam', user_id: t.sam.id, x: 297.5, y: 227.5, fly: 30, elevation: 15 } })).json().token;
    const me = async () => (await t.request('GET', base)).json().tokens.find((x) => x.id === sam.id);
    await t.request('PATCH', `${base}/tokens/${sam.id}`, { as: t.sam.token, body: { x: 402.5, y: 227.5 } });
    assert.equal((await me()).elevation, 5, '15 ft up is 5 ft over the 10 ft roof');
    await t.request('PATCH', `${base}/tokens/${sam.id}`, { as: t.sam.token, body: { x: 297.5, y: 227.5 } });
    assert.equal((await me()).elevation, 15);
  } finally {
    await t.cleanup();
  }
});
