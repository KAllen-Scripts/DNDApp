/**
 * The party stash on the page: a player opens it from their Inventory, puts a line and coins in and takes
 * coins out; the DM opens it from Merchants and adds loot.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptySheet } from '@dndapp/shared/sheet.js';
import { withPage, addDm, openWikiView } from './helpers.js';

const NO_3D = { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false }) };
const button = (page, scope, label) => page.$$(`${scope} button`).find((b) => b.getAttribute('aria-label') === label || b.textContent === label);
const purse = (c) => ({ cp: 0, sp: 0, ep: 0, gp: 0, pp: 0, ...c });

test('stash: a player opens the party stash from the Inventory, puts rope and gold in, and takes gold out', async () => {
  await withPage({
    before: async (t) => {
      t.sheets.save(t.campaign.id, t.sam.id, { ...emptySheet({ name: 'Thorin' }), coins: purse({ gp: 30 }), inventory: [{ id: 'r', name: 'Rope', qty: 2 }] });
    },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t) => {
    page.click('[data-tab=inventory]');
    await page.settle();
    page.click('#stash-open');
    await page.waitFor(() => page.visible('#stash-dialog') && page.text('#stash-dialog').includes('Party stash'));
    assert.match(page.text('#stash-dialog'), /Nothing in the stash yet/);

    page.click(button(page, '#stash-dialog', 'Put in Rope'));
    await page.waitFor(() => page.text('#stash-dialog').includes('You put Rope in the stash'));
    page.type(page.el('#stash-dialog [aria-label="Put coins in: gp"]'), '10');
    page.click(button(page, '#stash-dialog .shop-sell', 'Put in'));
    await page.waitFor(() => page.text('#stash-dialog').includes('You put 10 gp in the stash'));
    assert.match(page.text('#stash-dialog'), /Coins: 10 gp/);

    page.type(page.el('#stash-dialog [aria-label="Take coins: gp"]'), '3');
    page.click(page.$$('#stash-dialog .stash-coins-row').find((r) => r.textContent.includes('Take coins')).querySelector('button'));
    await page.waitFor(() => page.text('#stash-dialog').includes('You took 3 gp'));
    assert.match(page.text('#stash-dialog'), /Coins: 7 gp/);
    assert.match(page.text('#stash-dialog'), /Thorin took 3 gp/);

    const { sheet } = t.sheets.get(t.campaign.id, t.sam.id);
    assert.deepEqual([sheet.coins.gp, sheet.inventory.map((g) => [g.name, g.qty])], [23, [['Rope', 1]]]);
    assert.deepEqual(t.stashes.get(t.campaign.id).inventory.map((g) => [g.name, g.qty]), [['Rope', 1]]);
  });
});

test('stash: the DM opens it from Merchants and adds one of their items', async () => {
  await withPage({
    before: async (t) => {
      await t.request('POST', `/campaigns/${t.campaign.id}/items`, { body: { name: 'Bag of Holding', kind: 'magic', rarity: 'uncommon' } });
      return { dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t) => {
    await openWikiView(page, 'merchants');
    assert.ok(!page.$('#stash-open-dm').hidden, 'the DM has the button');
    page.click('#stash-open-dm');
    await page.waitFor(() => page.visible('#stash-dialog') && page.$$('#stash-dialog [aria-label="Item to add"] option').length > 1, { what: 'the items to add' });
    const pick = page.el('#stash-dialog [aria-label="Item to add"]');
    page.type(pick, pick.options[1].value);
    page.click(button(page, '#stash-dialog', 'Add'));
    await page.waitFor(() => page.text('#stash-dialog').includes('Added Bag of Holding'));
    assert.deepEqual(t.stashes.get(t.campaign.id).inventory.map((g) => g.name), ['Bag of Holding']);
    assert.ok(button(page, '#stash-dialog', 'Take away Bag of Holding'));
  });
});
