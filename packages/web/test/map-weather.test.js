/**
 * Weather and water on the map (map/weather.js): the DM picks Weather in Fog & sight; the canvas shows in play.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm, importMap, mapReading, createFakeLLM } from './helpers.js';

const mapLLM = () => createFakeLLM({ structured: async () => mapReading() });
const SHOWN = { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } };

test('weather: the DM picks rain in Fog & sight; it is drawn in play, and not with Look set to plain', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => ({ dana: await addDm(t), map: await importMap(t, { patch: SHOWN }) }),
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map }) => {
    page.click('[data-tab=map]');
    await page.settle();
    assert.ok(page.$('#map-weather-canvas').hidden, 'no weather, no water: nothing drawn');
    page.click('#map-fog-open');
    await page.settle();
    page.type(page.$('#map-weather'), 'rain');
    await page.waitFor(() => t.maps.get(t.campaign.id, map.id).weather === 'rain');
    await page.waitFor(() => !page.$('#map-weather-canvas').hidden);
    page.document.documentElement.dataset.mapLights = 'plain';
    page.window.dispatchEvent(new page.window.Event('dndlook'));
    await page.waitFor(() => page.$('#map-weather-canvas').hidden);
  });
});
