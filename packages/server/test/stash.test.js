/**
 * The party stash: everyone sees it, players put things in from their sheet and take them out, the DM adds
 * loot (unidentified items as their guise) and takes things away, and it's back from the archive.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setup, createFakeLLM, fakeEmbedder } from './helpers.js';
import { createContext } from '../src/context.js';
import { emptySheet } from '@dndapp/shared/sheet.js';
import { addGear, takeGear } from '../src/items/stash.js';

const purse = (c) => ({ cp: 0, sp: 0, ep: 0, gp: 0, pp: 0, ...c });

test('addGear / takeGear: more of the same line counts up; the last one taken removes it', () => {
  const rope = { id: 'a', item_id: null, name: 'Rope', qty: 2, equipped: 0 };
  let list = addGear([], rope, 2);
  assert.equal(list.length, 1);
  assert.notEqual(list[0].id, 'a', 'a line of its own');
  list = addGear(list, { ...rope, name: 'rope ' }, 1);
  assert.equal(list[0].qty, 3);
  list = addGear(list, { ...rope, name: 'Rope', unidentified: true }, 1);
  assert.equal(list.length, 2, 'an unidentified one is not the same');
  assert.deepEqual(takeGear(list, list[0].id, 3).map((g) => g.name), ['Rope']);
  assert.equal(takeGear(list, list[0].id, 1)[0].qty, 2);
});

test('stash: players put in and take out, the DM adds loot and takes away; everyone sees it; back from the archive', async () => {
  const t = await setup();
  try {
    const cid = t.campaign.id;
    const base = `/campaigns/${cid}/stash`;
    t.sheets.save(cid, t.sam.id, { ...emptySheet({ name: 'Thorin' }), coins: purse({ gp: 30 }), inventory: [{ id: 'r', name: 'Rope', qty: 3 }, { id: 's', name: 'Longsword', kind: 'weapon', equipped: 1 }] });
    t.sheets.save(cid, t.alex.id, { ...emptySheet({ name: 'Lyra' }), coins: purse({}) });

    assert.deepEqual((await t.request('GET', base, { as: t.alex.token })).json().inventory, [], 'empty to start');

    let res = await t.request('POST', `${base}/put`, { as: t.sam.token, body: { line: 'r', qty: 2, coins: { gp: 10 } } });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().stash.inventory.map((g) => [g.name, g.qty]), [['Rope', 2]]);
    assert.equal(res.json().stash.coins.gp, 10);
    const sam = t.sheets.get(cid, t.sam.id).sheet;
    assert.deepEqual([sam.coins.gp, sam.inventory.find((g) => g.id === 'r').qty], [20, 1]);
    assert.equal((await t.request('POST', `${base}/put`, { as: t.sam.token, body: { coins: { pp: 1 } } })).statusCode, 400, "coins you don't have");
    assert.equal((await t.request('POST', `${base}/put`, { as: t.sam.token, body: { line: 'r', qty: 5 } })).statusCode, 400);
    assert.equal((await t.request('POST', `${base}/put`, { as: t.sam.token, body: {} })).statusCode, 400, 'nothing to move');
    assert.equal((await t.request('POST', `${base}/put`, { body: { coins: { gp: 1 } } })).statusCode, 403, 'the DM has no sheet');

    // Alex takes one rope and 4 gold.
    const ropeLine = res.json().stash.inventory[0].id;
    res = await t.request('POST', `${base}/take`, { as: t.alex.token, body: { line: ropeLine, coins: { gp: 4 } } });
    assert.equal(res.statusCode, 200, res.body);
    const lyra = t.sheets.get(cid, t.alex.id).sheet;
    assert.deepEqual([lyra.coins.gp, lyra.inventory.map((g) => [g.name, g.qty, g.equipped])], [4, [['Rope', 1, 0]]]);
    assert.deepEqual([res.json().stash.coins.gp, res.json().stash.inventory[0].qty], [6, 1]);
    assert.equal((await t.request('POST', `${base}/take`, { as: t.alex.token, body: { coins: { gp: 7 } } })).statusCode, 400, 'not that much in it');

    // The DM adds loot: an unidentified ring goes in as its guise, and coins.
    const ring = (await t.request('POST', `/campaigns/${cid}/items`, { body: { name: 'Ring of Protection', kind: 'magic', rarity: 'rare', unidentified: true } })).json();
    assert.equal((await t.request('POST', `${base}/add`, { as: t.sam.token, body: { coins: { gp: 1 } } })).statusCode, 403);
    res = await t.request('POST', `${base}/add`, { body: { item: ring.id, coins: { pp: 2 } } });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().inventory.map((g) => g.name), ['Rope', 'Unknown ring']);
    assert.doesNotMatch(JSON.stringify((await t.request('GET', base, { as: t.alex.token })).json().inventory), /Protection/);
    res = await t.request('POST', `${base}/remove`, { body: { line: ropeLine } });
    assert.deepEqual(res.json().inventory.map((g) => g.name), ['Unknown ring']);

    const log = (await t.request('GET', base, { as: t.alex.token })).json().log.map((l) => `${l.who} ${l.did} ${l.what}`);
    assert.deepEqual(log, ['The DM removed Rope', 'The DM added Ring of Protection (unidentified) and 2 pp', 'Lyra took Rope and 4 gp', 'Thorin put 2 × Rope and 10 gp'].map(String));

    // Back from the archive after losing the database.
    const paths = { archive: t.archive.root, db: path.join(t.dir, 'fresh.sqlite'), models: path.join(t.dir, 'models') };
    const ctx = await createContext({ config: t.config, paths, llm: createFakeLLM(), embedder: fakeEmbedder, log: { error() {} } });
    try {
      const back = ctx.stashes.get(ctx.db.prepare('SELECT id FROM campaigns WHERE slug = ?').get(t.campaign.slug).id);
      assert.deepEqual([back.inventory.map((g) => g.name), back.coins.pp, back.coins.gp, back.log.length], [['Unknown ring'], 2, 6, 4]);
    } finally {
      ctx.jobs.stop();
      ctx.db.close();
    }
  } finally {
    await t.cleanup();
  }
});
