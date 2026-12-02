import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, terrain } from './helpers.js';
import { emptySheet } from '@dndapp/shared/sheet.js';

test('loot piles: the DM fills one, a player next to it takes some, then the rest; it lands on their sheet', async () => {
  const t = await setup();
  try {
    const cid = t.campaign.id;
    const png = await terrain(700, 490, { size: 35 });
    const map = (await t.request('POST', `/campaigns/${cid}/maps`, { body: { filename: 'cave.png', data: png.toString('base64') } })).json();
    const base = `/campaigns/${cid}/maps/${map.id}`;
    await t.request('PATCH', base, { body: { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } } });
    t.sheets.save(cid, t.sam.id, { ...emptySheet(), name: 'Thorin' });
    const add = async (body) => (await t.request('POST', `${base}/tokens`, { body })).json().token;
    const goblin = await add({ kind: 'enemy', name: 'Goblin 1', x: 122.5, y: 52.5 });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const far = await add({ kind: 'enemy', name: 'Goblin 2', x: 600, y: 400 });

    // The DM fills the goblin's pockets.
    const put = await t.request('PUT', `${base}/tokens/${goblin.id}/loot`, { body: { coins: { gp: 12, sp: 5 }, items: [{ name: 'Rusty key', text: 'Opens something.', qty: 1 }, { name: 'Dagger', qty: 2 }] } });
    assert.equal(put.statusCode, 200, put.body);
    const seen = (await t.request('GET', base, { as: t.sam.token })).json().tokens.find((x) => x.id === goblin.id);
    assert.equal(seen.loot.coins.gp, 12);
    assert.deepEqual(seen.loot.items.map((l) => [l.name, l.qty]), [['Rusty key', 1], ['Dagger', 2]]);
    assert.equal('item' in seen.loot.items[0], false);
    const [key, dagger] = seen.loot.items;

    // Too far from the other one, and the DM doesn't take.
    await t.request('PUT', `${base}/tokens/${far.id}/loot`, { body: { coins: { gp: 1 } } });
    assert.match((await t.request('POST', `${base}/tokens/${far.id}/loot/take`, { body: { all: true }, as: t.sam.token })).json().error, /Go up to Goblin 2/);
    assert.equal((await t.request('POST', `${base}/tokens/${goblin.id}/loot/take`, { body: { all: true } })).statusCode, 400);

    // Sam takes a dagger and 5 gp, then the rest.
    let res = await t.request('POST', `${base}/tokens/${goblin.id}/loot/take`, { body: { items: [{ id: dagger.id, qty: 1 }], coins: { gp: 5 } }, as: t.sam.token });
    assert.equal(res.statusCode, 200, res.body);
    let sheet = t.sheets.get(cid, t.sam.id).sheet;
    assert.equal(sheet.coins.gp, 5);
    assert.equal(sheet.inventory.find((l) => l.name === 'Dagger').qty, 1);
    let left = t.maps.get(cid, map.id).tokens.find((x) => x.id === goblin.id).loot;
    assert.deepEqual([left.coins.gp, left.items.find((l) => l.id === dagger.id).qty], [7, 1]);
    res = await t.request('POST', `${base}/tokens/${goblin.id}/loot/take`, { body: { all: true }, as: t.sam.token });
    assert.equal(res.statusCode, 200, res.body);
    sheet = t.sheets.get(cid, t.sam.id).sheet;
    assert.deepEqual([sheet.coins.gp, sheet.coins.sp], [12, 5]);
    assert.ok(sheet.inventory.some((l) => l.name === 'Rusty key'));
    assert.equal(t.maps.get(cid, map.id).tokens.find((x) => x.id === goblin.id).loot, null, 'empty: no pile any more');
    assert.ok(t.sheets.history(cid, t.sam.id).some((e) => /given by the DM: .*\(taken from Goblin 1 on /.test(e.reason ?? '')), 'the sheet says where it came from');
    // Players can't fill piles.
    assert.equal((await t.request('PUT', `${base}/tokens/${thorin.id}/loot`, { body: { coins: { gp: 1000 } }, as: t.sam.token })).statusCode, 403);
    void key;
  } finally {
    await t.cleanup();
  }
});
