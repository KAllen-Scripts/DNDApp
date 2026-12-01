/**
 * Giving things on the page: the DM's Give button (coins, XP and items to chosen players, each or split), and a
 * player's Give button (coins and things from their inventory to another player). The one who gets it hears it live.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm } from './helpers.js';

const NO_3D = { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false }) };
const button = (page, sel, text) => page.$$(`${sel} button`).find((b) => b.textContent === text);

test('the DM gives coins, XP and an item, split between the players, from the Give button', async () => {
  await withPage({ before: async (t) => ({ dana: await addDm(t) }), page: (t, { dana }) => ({ as: dana, storage: NO_3D }) }, async (page, t) => {
    assert.equal(page.$('#give-open').hidden, false);
    page.click('#give-open');
    await page.settle();
    assert.ok(page.$('#give-dialog').hasAttribute('open'));
    assert.deepEqual(page.$$('#give-dialog .rest-who input').map((x) => x.getAttribute('aria-label')), ['Thorin', 'Lyra']);
    page.click('#give-split');
    page.type('#give-dialog [aria-label="GP to give"]', '30');
    page.type('#give-dialog [aria-label="XP to give"]', '600');
    page.click(button(page, '#give-dialog', '+ Item'));
    page.type('#give-dialog [aria-label="Item name"]', 'Potion of Healing');
    page.type('#give-dialog [aria-label="How many"]', '4');
    page.type('#give-dialog [aria-label="What for"]', 'the goblin hoard');
    page.click(button(page, '#give-dialog', 'Give'));
    await page.settle();
    assert.deepEqual(page.requests.filter((r) => r.path.endsWith('/gifts')).at(-1).body, {
      to: 'everyone', split: true, coins: { gp: 30 }, xp: 600, items: [{ name: 'Potion of Healing', qty: 4 }], reason: 'the goblin hoard',
    });
    assert.match(page.text('#give-dialog .rest-result'), /Thorin: 15 gp, 2 × Potion of Healing, 300 XP\. Lyra: 15 gp/);
    const lyra = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: t.alex.token })).json().sheet;
    assert.equal(lyra.coins.gp, 15);
    assert.equal(lyra.xp, '300');
  });
});

test("a player gives coins and a dagger to another player", async () => {
  await withPage({
    before: (t) => t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { version: 0, sheet: { name: 'Thorin', coins: { gp: 10 }, inventory: [{ id: 'dagger', name: 'Dagger', kind: 'weapon', qty: 2 }] } } }),
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t) => {
    page.click('#give-open');
    await page.settle();
    assert.match(page.text('#give-dialog'), /You have 10 gp/);
    page.type('#give-dialog [aria-label="GP to give"]', '4');
    page.click('#give-dialog [aria-label="Give Dagger"]');
    page.type('#give-dialog [aria-label="How many Dagger"]', '1');
    page.click(button(page, '#give-dialog', 'Give'));
    await page.settle();
    assert.deepEqual(page.requests.filter((r) => r.path.endsWith('/sheet/give')).at(-1).body, { to: t.alex.id, coins: { gp: 4 }, items: [{ line: 'dagger', qty: 1 }], reason: '' });
    assert.equal(page.$('#give-dialog').hasAttribute('open'), false);
    assert.match(page.text('#dice-toast'), /You gave Lyra 4 gp, Dagger\./);
    const lyra = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: t.alex.token })).json().sheet;
    assert.deepEqual([lyra.coins.gp, lyra.inventory[0]?.name], [4, 'Dagger']);
    const sam = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token })).json().sheet;
    assert.deepEqual([sam.coins.gp, sam.inventory[0].qty], [6, 1]);
  });
});

test('a gift heard live shows who gave what', async () => {
  await withPage({ page: (t) => ({ as: t.alex, storage: NO_3D }) }, async (page) => {
    const { giftHeard } = await page.module('campaign/gifts.js');
    giftHeard({ from: 'the DM', text: '2 gp', reason: 'wages' });
    assert.equal(page.text('#dice-toast'), 'The DM gave you 2 gp (wages).');
  });
});
