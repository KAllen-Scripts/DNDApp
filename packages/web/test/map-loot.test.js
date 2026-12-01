/**
 * Loot piles on the map (map/loot.js): the DM's Add loot dialog on a token, and a player's Take.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm, importMap, addToken, mapReading, createFakeLLM } from './helpers.js';
import { emptySheet } from '@dndapp/shared/sheet.js';

const mapLLM = () => createFakeLLM({ structured: async () => mapReading() });
const SHOWN = { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } };
const button = (page, where, text) => [...page.$$(`${where} button`)].find((b) => b.textContent === text);

test('loot: the DM puts coins and a thing on a goblin', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const dana = await addDm(t);
      const map = await importMap(t, { patch: SHOWN });
      const goblin = await addToken(t, map, { kind: 'enemy', name: 'Goblin', x: 122.5, y: 52.5 });
      return { dana, map, goblin };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map, goblin }) => {
    page.click('[data-tab=map]');
    await page.settle();
    (await page.module('map/map.js')).select(goblin.id);
    await page.settle();
    page.click(button(page, '#map-selection', 'Add loot'));
    await page.waitFor(() => page.$('#map-dialog').open && page.$('#map-dialog .loot-edit'));
    page.type('#map-dialog [aria-label="gp"]', '12');
    page.click(button(page, '#map-dialog', 'Add a thing'));
    page.type('#map-dialog .loot-lines [aria-label="Name"]', 'Rusty key');
    page.submit('#map-dialog form');
    await page.waitFor(() => t.maps.get(t.campaign.id, map.id).tokens[0].loot);
    const loot = t.maps.get(t.campaign.id, map.id).tokens[0].loot;
    assert.equal(loot.coins.gp, 12);
    assert.deepEqual(loot.items.map((l) => [l.name, l.qty]), [['Rusty key', 1]]);
    await page.waitFor(() => page.$('#map-tokens .token[aria-label="Goblin"] .token-loot'));
  });
});

test('loot: a player next to it sees what it has and takes it into their inventory', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      t.sheets.save(t.campaign.id, t.sam.id, { ...emptySheet(), name: 'Thorin' });
      const goblin = await addToken(t, map, { kind: 'enemy', name: 'Goblin', x: 122.5, y: 52.5 });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 87.5, y: 52.5 });
      await t.request('PUT', `/campaigns/${t.campaign.id}/maps/${map.id}/tokens/${goblin.id}/loot`, { body: { coins: { gp: 3 }, items: [{ name: 'Dagger', qty: 2 }] } });
      return { map, goblin };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { map, goblin }) => {
    page.click('[data-tab=map]');
    await page.settle();
    (await page.module('map/map.js')).select(goblin.id);
    await page.settle();
    assert.match(page.text('#map-selection'), /Loot: 3 gp · Dagger ×2/);
    page.click(button(page, '#map-selection', 'Take…'));
    await page.waitFor(() => page.$('#map-dialog').open && page.$('#map-dialog .loot-take'));
    page.type('#map-dialog [aria-label="How many Dagger"]', '1');
    page.submit('#map-dialog form');
    await page.waitFor(() => t.sheets.get(t.campaign.id, t.sam.id).sheet.coins.gp === 3);
    assert.equal(t.sheets.get(t.campaign.id, t.sam.id).sheet.inventory.find((l) => l.name === 'Dagger').qty, 1);
    assert.equal(t.maps.get(t.campaign.id, map.id).tokens.find((x) => x.id === goblin.id).loot.items[0].qty, 1, 'one dagger left');
  });
});
