/**
 * View as a player on the map (map/view-as.js): the DM sees the map as one player gets it, look only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm, importMap, addToken, mapReading, createFakeLLM } from './helpers.js';

const mapLLM = () => createFakeLLM({ structured: async () => mapReading() });
const SHOWN = { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } };
const tokenNames = (page) => page.$$('#map-tokens .token').map((el) => el.getAttribute('aria-label'));

test('View as: the DM sees the map as a player gets it (no hidden tokens, no DM tools), then goes back', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const dana = await addDm(t);
      const map = await importMap(t, { patch: SHOWN });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 100, y: 100 });
      await addToken(t, map, { kind: 'enemy', name: 'Assassin', hidden: true, x: 300, y: 300 });
      return { dana, map };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t) => {
    page.click('[data-tab=map]');
    await page.settle();
    assert.deepEqual(tokenNames(page).sort(), ['Assassin', 'Thorin']);
    const pick = page.$('#map-view-as');
    assert.ok(page.visible('#map-view-as'));
    assert.ok([...pick.options].some((o) => o.value === String(t.sam.id)));

    page.type(pick, String(t.sam.id));
    await page.settle();
    assert.deepEqual(tokenNames(page), ['Thorin'], 'the hidden assassin is not shown to Sam');
    assert.ok(page.visible('#map-view-as-bar'));
    assert.match(page.text('#map-view-as-bar'), /as Thorin sees it/);
    assert.ok(!page.$('#tab-map').classList.contains('can-edit'), 'the DM tools are hidden');

    // A change on the map comes through as Sam would get it.
    const map = (await t.request('GET', `/campaigns/${t.campaign.id}/maps`)).json().maps[0];
    await addToken(t, map, { kind: 'npc', name: 'Innkeeper', x: 150, y: 100 });
    await page.waitFor(() => tokenNames(page).includes('Innkeeper'));
    assert.ok(!tokenNames(page).includes('Assassin'));

    page.click('#map-view-as-stop');
    await page.settle();
    assert.ok(!page.visible('#map-view-as-bar'));
    assert.ok(page.$('#tab-map').classList.contains('can-edit'));
    assert.deepEqual(tokenNames(page).sort(), ['Assassin', 'Innkeeper', 'Thorin']);
  });
});
