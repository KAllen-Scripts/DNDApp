/**
 * Giving things: the DM gives items, coins and XP to players (each, or split across them), and a player hands items
 * or coins to another player. Sheets change on the server with a reason the archivist reads, and players hear it live.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { shareOut, splitCoins, xpOf } from '../src/sheets/gifts.js';
import { emptySheet } from '@dndapp/shared/sheet.js';

test('shareOut and splitCoins: as evenly as it goes, coins changed down, leftovers to the first ones', () => {
  assert.deepEqual(shareOut(10, 3), [4, 3, 3]);
  assert.deepEqual(shareOut(2, 3), [1, 1, 0]);
  // 1 pp and 10 gp across 4: 20 gp in all is 5 gp each.
  assert.deepEqual(splitCoins({ pp: 1, gp: 10 }, 4).map((p) => p.gp), [5, 5, 5, 5]);
  const odd = splitCoins({ gp: 1, cp: 1 }, 3); // 101 cp
  assert.deepEqual(odd.map((p) => p.sp * 10 + p.cp), [34, 34, 33]);
  assert.equal(odd.reduce((n, p) => n + p.gp * 100 + p.sp * 10 + p.cp, 0), 101, 'nothing lost');
  assert.equal(xpOf('1,200'), 1200);
  assert.equal(xpOf('milestone'), 0);
});

test('the DM gives coins, XP and items: to each, or split across the party; players and others refused', async () => {
  const t = await setup();
  try {
    const cid = t.campaign.id;
    t.sheets.save(cid, t.sam.id, { ...emptySheet({ name: 'Thorin' }), xp: '300', coins: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 } });
    const sword = (await t.request('POST', `/campaigns/${cid}/items`, { body: { name: 'Longsword', kind: 'weapon', price: 1500 } })).json();
    const give = (body, as) => t.request('POST', `/campaigns/${cid}/gifts`, { body, ...(as && { as }) });

    // To Sam only: all of it, onto what's there.
    let res = await give({ to: [t.sam.id], coins: { gp: 100 }, xp: 200, items: [{ item: sword.id }, { name: 'Brass key', text: 'Opens the vault.' }], reason: 'the goblin hoard' });
    assert.equal(res.statusCode, 201, res.body);
    let sam = t.sheets.get(cid, t.sam.id).sheet;
    assert.equal(sam.coins.gp, 105);
    assert.equal(sam.xp, '500');
    assert.ok(sam.inventory.find((g) => g.name === 'Longsword' && g.item_id === sword.id && g.weapon), 'the item comes with its numbers');
    assert.ok(sam.inventory.find((g) => g.name === 'Brass key'));
    // Saved with a reason the archivist reads.
    const reasons = t.archive.readSheetChanges(t.campaign.slug, t.sam.id).map((e) => e.reason);
    assert.equal(reasons.at(-1), 'given by the DM: 100 gp, Longsword, Brass key, 200 XP (the goblin hoard)');

    // Split across everyone: 6 potions, 31 gp and 1,001 XP across two.
    res = await give({ to: 'everyone', split: true, coins: { gp: 31 }, xp: 1001, items: [{ name: 'Potion of Healing', qty: 6 }] });
    assert.equal(res.statusCode, 201, res.body);
    assert.equal(res.json().given.length, 2);
    sam = t.sheets.get(cid, t.sam.id).sheet;
    const lyra = t.sheets.get(cid, t.alex.id).sheet;
    assert.equal(sam.inventory.find((g) => g.name === 'Potion of Healing').qty, 3);
    assert.equal(lyra.inventory.find((g) => g.name === 'Potion of Healing').qty, 3);
    assert.equal(sam.coins.gp * 100 + sam.coins.sp * 10 + sam.coins.cp - 10500 + lyra.coins.gp * 100 + lyra.coins.sp * 10 + lyra.coins.cp, 3100);
    assert.equal(xpOf(sam.xp) - 500 + xpOf(lyra.xp), 1001);

    // An unidentified magic item arrives as its guise, and the reason names only the guise.
    const ring = (await t.request('POST', `/campaigns/${cid}/items`, { body: { name: 'Ring of Protection', kind: 'magic', rarity: 'rare', attunement: true, unidentified: true } })).json();
    res = await give({ to: [t.alex.id], items: [{ item: ring.id }] });
    assert.equal(res.statusCode, 201, res.body);
    const line = t.sheets.get(cid, t.alex.id).sheet.inventory.find((g) => g.item_id === ring.id);
    assert.ok(line.unidentified && !/Protection/.test(line.name), line.name);
    assert.doesNotMatch(t.archive.readSheetChanges(t.campaign.slug, t.alex.id).at(-1).reason, /Protection/);

    // Players can't; nothing to give; someone not in the campaign.
    assert.equal((await give({ to: [t.alex.id], coins: { gp: 1 } }, t.sam.token)).statusCode, 403);
    assert.equal((await give({ to: [t.alex.id] })).statusCode, 400);
    assert.equal((await give({ to: [t.dm.id], coins: { gp: 1 } })).statusCode, 400);
  } finally {
    await t.cleanup();
  }
});

test('a player gives items and coins to another player: off one sheet, onto the other, not worn', async () => {
  const t = await setup();
  try {
    const cid = t.campaign.id;
    t.sheets.save(cid, t.sam.id, {
      ...emptySheet({ name: 'Thorin' }),
      coins: { cp: 0, sp: 3, ep: 0, gp: 20, pp: 0 },
      inventory: [{ id: 'rope', name: 'Rope', kind: 'gear', qty: 2 }, { id: 'dagger', name: 'Dagger', kind: 'weapon', qty: 2, equipped: 2 }],
    });
    const give = (body, as = t.sam.token) => t.request('POST', `/campaigns/${cid}/sheet/give`, { as, body });

    // Who Sam can give to: Lyra, not himself.
    const party = (await t.request('GET', `/campaigns/${cid}/party`, { as: t.sam.token })).json().players;
    assert.deepEqual(party.map((p) => p.id), [t.alex.id]);

    const res = await give({ to: t.alex.id, coins: { gp: 5 }, items: [{ line: 'dagger', qty: 1 }, { line: 'rope', qty: 2 }], reason: 'for the climb' });
    assert.equal(res.statusCode, 200, res.body);
    const sam = t.sheets.get(cid, t.sam.id).sheet;
    const lyra = t.sheets.get(cid, t.alex.id).sheet;
    assert.equal(sam.coins.gp, 15);
    assert.equal(sam.coins.sp, 3, 'exactly the coins picked');
    assert.equal(sam.inventory.find((g) => g.name === 'Rope'), undefined);
    assert.deepEqual([sam.inventory.find((g) => g.name === 'Dagger').qty, sam.inventory.find((g) => g.name === 'Dagger').equipped], [1, 1]);
    assert.equal(lyra.coins.gp, 5);
    assert.equal(lyra.inventory.find((g) => g.name === 'Rope').qty, 2);
    assert.equal(lyra.inventory.find((g) => g.name === 'Dagger').equipped, 0);

    // More than you have; yourself; the DM.
    assert.equal((await give({ to: t.alex.id, coins: { gp: 99 } })).statusCode, 400);
    assert.equal((await give({ to: t.alex.id, items: [{ line: 'dagger', qty: 5 }] })).statusCode, 400);
    assert.equal((await give({ to: t.sam.id, coins: { gp: 1 } })).statusCode, 400);
    assert.equal((await give({ to: t.alex.id, coins: { gp: 1 } }, t.dmToken)).statusCode, 403);
    assert.equal(t.sheets.get(cid, t.sam.id).sheet.coins.gp, 15, 'nothing changed by the refused ones');
  } finally {
    await t.cleanup();
  }
});

test('gifts go out live to the player who gets them', async () => {
  const t = await setup();
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = t.app.server.address();
  const res = await fetch(`http://127.0.0.1:${port}/campaigns/${t.campaign.id}/live`, { headers: { authorization: `Bearer ${t.alex.token}` } });
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  try {
    await t.request('POST', `/campaigns/${t.campaign.id}/gifts`, { body: { to: [t.sam.id], coins: { gp: 1 } } });
    await t.request('POST', `/campaigns/${t.campaign.id}/gifts`, { body: { to: [t.alex.id], coins: { gp: 2 }, reason: 'wages' } });
    const deadline = Date.now() + 500;
    let pending = null;
    while (Date.now() < deadline && !text.includes('event: gift')) {
      pending ??= reader.read();
      const chunk = await Promise.race([pending, new Promise((r) => setTimeout(() => r(null), 50))]);
      if (!chunk) continue;
      pending = null;
      if (chunk.done) break;
      text += chunk.value;
    }
    const gifts = [...text.matchAll(/event: gift\ndata: (.*)\n/g)].map((m) => JSON.parse(m[1]));
    assert.deepEqual(gifts, [{ from: 'the DM', text: '2 gp', reason: 'wages' }]);
  } finally {
    await reader.cancel();
    await t.cleanup();
  }
});
