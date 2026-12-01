/**
 * Hiding a token from only some players (the token dialog's "Or hidden only from").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm, importMap, addToken, mapReading, createFakeLLM } from './helpers.js';

const mapLLM = () => createFakeLLM({ structured: async () => mapReading() });
const SHOWN = { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } };

test('token dialog: the DM hides a token from one player only; it is drawn dashed for them', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const dana = await addDm(t);
      const map = await importMap(t, { patch: SHOWN });
      const thief = await addToken(t, map, { kind: 'npc', name: 'Pickpocket', x: 100, y: 100 });
      return { dana, map, thief };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map, thief }) => {
    page.click('[data-tab=map]');
    await page.settle();
    (await page.module('map/map.js')).select(thief.id);
    await page.settle();
    page.click([...page.$$('#map-selection button')].find((b) => b.textContent === 'Edit'));
    await page.waitFor(() => page.$('#map-dialog').open);
    const form = page.$('#map-dialog form');
    assert.match(page.text('#map-dialog .hidden-from'), /Or hidden only from/);
    page.type(form.querySelector(`.hidden-from input[data-player="${t.sam.id}"]`), true);
    page.submit(form);
    await page.waitFor(() => t.maps.get(t.campaign.id, map.id).tokens[0].hidden_from.length === 1);
    assert.deepEqual(t.maps.get(t.campaign.id, map.id).tokens[0].hidden_from, [t.sam.id]);
    await page.waitFor(() => page.$('#map-tokens .token[aria-label="Pickpocket"]')?.classList.contains('hidden-some'));
  });
});
