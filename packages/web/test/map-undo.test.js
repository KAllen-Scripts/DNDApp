/**
 * The DM's map Undo (map/dm-tools.js undoMapEdit): the button and Ctrl+Z take back their last change.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm, importMap, mapReading, createFakeLLM } from './helpers.js';

const mapLLM = () => createFakeLLM({ structured: async () => mapReading() });
const SHOWN = { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } };
const tokenNames = (page) => page.$$('#map-tokens .token').map((el) => el.getAttribute('aria-label'));

test('map Undo: the button brings back a removed token and takes back a wall; Ctrl+Z works too', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const dana = await addDm(t);
      const map = await importMap(t, { patch: SHOWN });
      return { dana, map };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { dana, map }) => {
    const base = `/campaigns/${t.campaign.id}/maps/${map.id}`;
    const now = () => t.maps.get(t.campaign.id, map.id);
    page.click('[data-tab=map]');
    await page.settle();
    await t.request('PATCH', `${base}/walls`, { body: { add: { x1: 0, y1: 100, x2: 300, y2: 100 } }, as: dana.token });
    const ogre = (await t.request('POST', `${base}/tokens`, { body: { kind: 'enemy', name: 'Ogre', x: 200, y: 200 }, as: dana.token })).json().token;
    await t.request('DELETE', `${base}/tokens/${ogre.id}`, { as: dana.token });
    await page.waitFor(() => now().tokens.length === 0 && !tokenNames(page).includes('Ogre'));

    page.click('#map-undo');
    await page.waitFor(() => tokenNames(page).includes('Ogre'));
    assert.match(page.text('#map-status'), /Undid removing a token/);

    page.click('#map-undo');
    await page.waitFor(() => !tokenNames(page).includes('Ogre'));
    page.click('#map-undo');
    // The server has it before the page says so: wait for the page.
    await page.waitFor(() => now().walls.length === 0 && /Undid a wall or door change/.test(page.text('#map-status')), { what: 'the wall undo' });

    page.click('#map-undo');
    await page.waitFor(() => /Nothing to undo/.test(page.text('#map-status')));

    // Ctrl+Z does the same.
    await t.request('PATCH', `${base}/walls`, { body: { add: { x1: 0, y1: 200, x2: 300, y2: 200 } }, as: dana.token });
    await page.waitFor(() => now().walls.length === 1 && page.document.querySelector('#map-undo'));
    page.document.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    await page.waitFor(() => now().walls.length === 0);
  });
});
