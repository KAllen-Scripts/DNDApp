/**
 * More of the Map tab (map.js): lights and darkness, pings and quick
 * drawing, planned movement, map variants and linked maps.
 *
 * Like map.test.js, the map view is 700 x 490 and fitted, so a point on
 * screen is the same point on the map (35 px squares, 5 ft each).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { withPage, addDm, importMap, addToken, mapReading, createFakeLLM } from './helpers.js';

const mapLLM = () => createFakeLLM({ structured: async () => mapReading() });
const SHOWN = { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } };

async function openMapTab(page) {
  page.click('[data-tab=map]');
  page.setRect('#map-view', { width: 700, height: 490 });
  page.click('#map-fit');
  await page.settle();
}

const tokenEl = (page, name) => page.$(`#map-tokens .token[aria-label="${name}"]`);
const mapOf = async (t, map) => (await t.request('GET', `/campaigns/${t.campaign.id}/maps/${map.id}`)).json();

/** Click on the map at (x, y) (screen = map pixels after Fit). */
function click(page, x, y, target = '#map-view') {
  page.pointer(target, 'pointerdown', { clientX: x, clientY: y });
  page.pointer('#map-view', 'pointerup', { clientX: x, clientY: y });
}

test('lights: the DM turns on darkness, places a torch and a brazier, and erases one; a player lights their own torch', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      return { map, dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    page.click('#map-fog-open');
    assert.ok(page.$('#map-dark-on').disabled, 'darkness needs fog and line of sight');
    page.type('#map-fog-on', true);
    await page.settle();
    page.type('#map-sight-on', true);
    await page.settle();
    page.type('#map-dark-on', true);
    await page.settle();
    assert.equal((await mapOf(t, map)).fog.dark, true);

    assert.match(page.text('#map-fog-hint'), /where there is light or their darkvision reaches/);
    // A torch (the default), then a brazier picked from the list, in Edit map.
    page.click('#map-edit');
    page.click('[data-wall-mode=light]');
    click(page, 300, 200);
    await page.settle();
    page.type('#map-light-kind', 'fire');
    click(page, 500, 300);
    await page.settle();
    const { lights } = await mapOf(t, map);
    assert.deepEqual(lights.map(({ x, y, bright, dim }) => ({ x, y, bright, dim })), [{ x: 300, y: 200, bright: 20, dim: 20 }, { x: 500, y: 300, bright: 20, dim: 20 }]);
    assert.equal(page.$$('#map-walls .light-dim').length, 2);
    assert.equal(Number(page.$('#map-walls .light-dim').getAttribute('r')), 280); // 40 ft
    assert.match(page.text('#map-wall-hint'), /2 lights\./);

    // Erase: a click on the light removes it.
    page.click('[data-wall-mode=erase]');
    click(page, 302, 198);
    await page.settle();
    assert.equal((await mapOf(t, map)).lights.length, 1);

    // In play the light's rings are markers: hidden, back while M is held.
    page.click('#map-edit-done');
    assert.equal(page.$$('#map-walls .light-dim').length, 0, 'no rings painted on the map in play');
    page.key(page.window.document.body, 'm');
    assert.equal(page.$$('#map-walls .light-dim').length, 1, 'M peeks');
    page.window.document.body.dispatchEvent(new page.window.KeyboardEvent('keyup', { key: 'm', bubbles: true }));
    assert.equal(page.$$('#map-walls .light-dim').length, 0, 'gone when M is let go');
    // Instead the night is tinted and the light glows; the Look dialog's Plain turns that off.
    assert.equal(page.$('#map-dark').hidden, false, 'night tint in play');
    assert.equal(page.$('#map-glow').hidden, false, 'the light glows in play');
    const doc = page.window.document.documentElement;
    doc.dataset.mapLights = 'plain';
    page.window.dispatchEvent(new page.window.CustomEvent('dndlook'));
    assert.equal(page.$('#map-dark').hidden, true, 'Plain: no tint');
    assert.equal(page.$('#map-glow').hidden, true, 'Plain: no glow');
    doc.dataset.mapLights = 'still';
    page.window.dispatchEvent(new page.window.CustomEvent('dndlook'));
    assert.equal(page.$('#map-glow').hidden, false, 'Still: the glow is back');
    page.click('#map-edit');
    assert.equal(page.$('#map-dark').hidden, true, 'editing shows the map as it is');

    // The DM gives Thorin darkvision in the token dialog.
    click(page, 52, 52, tokenEl(page, 'Thorin'));
    page.click([...page.$('#map-selection').querySelectorAll('button')].find((b) => b.textContent === 'Edit'));
    await page.waitFor(() => page.$('#map-dialog').open);
    const dv = [...page.$('#map-dialog').querySelectorAll('label')].find((l) => /^Darkvision/.test(l.textContent)).querySelector('input');
    page.type(dv, '60');
    page.submit(page.$('#map-dialog form'));
    await page.settle();
    assert.equal((await mapOf(t, map)).tokens[0].darkvision, 60);
  });

  // The player picks a torch for their own token.
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      return { map };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    page.key(tokenEl(page, 'Thorin'), 'Enter');
    page.type('#map-selection [aria-label="Light carried"]', 'torch');
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).tokens[0].light, { bright: 20, dim: 20 });
    assert.equal(page.$('#map-selection [aria-label="Light carried"]').value, 'torch');
  });
});

test('pings and sketches: shown live for a moment; other players\' only where you can see; Alt+click pings', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      await addToken(t, map, { kind: 'pc', name: 'Lyra', user_id: t.alex.id, x: 612.5, y: 402.5, color: '#aa3399' });
      // Fog: Sam only sees the top-left quarter.
      await t.request('PATCH', `/campaigns/${t.campaign.id}/maps/${map.id}/fog`, { body: { enabled: true, add: { op: 'reveal', x: 0, y: 0, w: 350, h: 245 } } });
      return { map };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    const base = `/campaigns/${t.campaign.id}/maps/${map.id}`;
    const pings = () => page.$$('#map-signals .ping-mark');

    // The DM pings somewhere fogged: Sam still sees it (the DM is pointing).
    await t.request('POST', `${base}/ping`, { body: { x: 600, y: 400 } });
    await page.waitFor(() => pings().length === 1, { what: "the DM's ping" });
    assert.equal(pings()[0].getAttribute('style'), '--sig:#ffd54a');
    assert.match(page.text('#map-status'), /pinged the map/);
    // Alex pings where Sam can't see: nothing. Then where he can: Lyra's colour.
    await t.request('POST', `${base}/ping`, { as: t.alex.token, body: { x: 600, y: 400 } });
    await t.request('POST', `${base}/ping`, { as: t.alex.token, body: { x: 100, y: 100 } });
    await page.waitFor(() => pings().some((p) => p.getAttribute('style') === '--sig:#aa3399'), { what: "Alex's ping" });
    assert.equal(pings().length, 2);

    // Sam pings with the tool, and with Alt+click.
    page.click('#map-ping');
    assert.equal(page.$('#map-ping').getAttribute('aria-pressed'), 'true');
    click(page, 200, 150);
    await page.waitFor(() => pings().length === 3, { what: "Sam's ping" });
    page.click('#map-ping');
    page.pointer('#map-view', 'pointerdown', { clientX: 120, clientY: 120, altKey: true });
    page.pointer('#map-view', 'pointerup', { clientX: 120, clientY: 120, altKey: true });
    await page.waitFor(() => pings().length === 4, { what: 'the Alt+click ping' });

    // A sketch: drawn while dragging, then everyone's.
    page.click('#map-draw');
    page.pointer('#map-view', 'pointerdown', { clientX: 50, clientY: 200 });
    for (let x = 60; x <= 200; x += 20) page.pointer('#map-view', 'pointermove', { clientX: x, clientY: 200 + (x % 40) });
    assert.ok(page.$('#map-signals polyline'), 'drawn while dragging');
    page.pointer('#map-view', 'pointerup', { clientX: 200, clientY: 200 });
    await page.waitFor(() => page.$('#map-signals polyline[data-signal]'), { what: 'the sketch' });
    assert.equal(page.$('#map-signals polyline[data-signal]').getAttribute('points').split(' ').length, 9);

    // Pings go after a few seconds.
    await page.waitFor(() => pings().length === 0, { what: 'the pings to go', timeout: 6000 });
  });
});

test('movement: Space adds a waypoint while dragging; the label counts difficult terrain and the turn\'s speed', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      const thorin = await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 17.5, y: 17.5, speed: 30 });
      const base = `/campaigns/${t.campaign.id}/maps/${map.id}`;
      await t.request('PATCH', `${base}/terrain`, { body: { add: { points: [[105, 0], [175, 0], [175, 490], [105, 490]] } } });
      await t.request('POST', `${base}/combat`, { body: { action: 'start' } });
      await t.request('POST', `${base}/combat`, { body: { action: 'set', id: thorin.id, init: 10 } });
      await t.request('POST', `${base}/combat`, { body: { action: 'next' } });
      return { map };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    // Difficult terrain is a marker: hidden at rest, shown while a token moves, or with Markers ticked.
    assert.ok(!page.$('#map-terrain polygon.difficult'), 'not painted on the map at rest');
    page.type('#map-markers', true);
    assert.ok(page.$('#map-terrain polygon.difficult'), 'players see it with Markers');
    page.type('#map-markers', false);
    // Down two squares, Space, then right four (two of them difficult).
    page.pointer(tokenEl(page, 'Thorin'), 'pointerdown', { clientX: 17, clientY: 17 });
    page.pointer('#map-view', 'pointermove', { clientX: 17, clientY: 50 });
    assert.ok(page.$('#map-terrain polygon.difficult'), 'shown while the token moves');
    page.pointer('#map-view', 'pointermove', { clientX: 17, clientY: 87 });
    page.key(page.window.document.body, ' ');
    assert.equal(page.$$('#map-ruler-line circle.waypoint').length, 1);
    page.pointer('#map-view', 'pointermove', { clientX: 157, clientY: 87 });
    assert.equal(page.text('#map-measure'), '40 ft · difficult · 40 / 30 ft this turn');
    assert.ok(page.$('#map-measure').classList.contains('over'));
    page.pointer('#map-view', 'pointerup', { clientX: 157, clientY: 87 });
    await page.settle();
    const saved = await mapOf(t, map);
    assert.deepEqual([saved.tokens[0].x, saved.tokens[0].y], [157.5, 87.5]);
    assert.equal(saved.combat.entries[0].moved, 40);
    assert.ok(!page.$('#map-terrain polygon.difficult'), 'hidden again once dropped');
  });
});

test('difficult terrain: the DM drags an area (snapped to squares) and erases it', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => ({ map: await importMap(t, { patch: SHOWN }), dana: await addDm(t) }),
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    page.click('#map-edit');
    page.click('[data-wall-mode=difficult]');
    page.pointer('#map-view', 'pointerdown', { clientX: 40, clientY: 40 });
    page.pointer('#map-view', 'pointermove', { clientX: 100, clientY: 90 });
    assert.ok(page.$('#map-terrain polygon.difficult'), 'drawn while dragging');
    page.pointer('#map-view', 'pointerup', { clientX: 100, clientY: 90 });
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).terrain[0].points, [[35, 35], [105, 35], [105, 105], [35, 105]]);
    page.click('[data-wall-mode=erase]');
    click(page, 70, 70);
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).terrain, []);
  });
});

test('variants: the DM adds a night picture in Map settings and switches to it from the map bar', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => ({ map: await importMap(t, { patch: SHOWN }), dana: await addDm(t) }),
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    assert.ok(page.$('#map-variant').hidden, 'no other pictures yet');
    page.click('#map-settings');
    const night = await sharp({ create: { width: 350, height: 245, channels: 3, background: '#102040' } }).png().toBuffer();
    page.setFiles('#map-dialog input[type=file]', [{ name: 'clearing-night.png', type: 'image/png', content: night }]);
    await page.waitFor(() => page.$$('#map-dialog .map-variants .map-row').length === 1, { what: 'the new picture listed' });
    assert.match(page.text('#map-dialog .map-variants'), /clearing night/);
    page.$('#map-dialog').close();

    assert.equal(page.$('#map-variant').hidden, false);
    const src = page.$('#map-image').getAttribute('src');
    const [variant] = (await mapOf(t, map)).variants;
    page.type('#map-variant', variant.id);
    await page.settle();
    assert.equal((await mapOf(t, map)).variant, variant.id);
    await page.waitFor(() => page.$('#map-image').getAttribute('src') !== src, { what: 'the night picture loaded' });

    // Removing it in Map settings brings the original back.
    page.click('#map-settings');
    page.click('#map-dialog [aria-label="Remove clearing night"]');
    await page.settle();
    const after = await mapOf(t, map);
    assert.deepEqual([after.variant, after.variants], [null, []]);
    assert.ok(page.$('#map-variant').hidden);
  });
});

test('links: the DM puts stairs to the cellar; a player next to them takes their character down', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: { ...SHOWN, name: 'Keep' } });
      const cellar = await importMap(t, { patch: { ...SHOWN, name: 'Cellar' } });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      return { map, cellar, dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map, cellar }) => {
    await openMapTab(page);
    page.type('#map-pick', map.id);
    await page.settle();
    page.click('#map-edit');
    page.click('[data-wall-mode=link]');
    assert.equal(page.$('#map-link-to').value, cellar.id);
    click(page, 105, 52);
    await page.settle();
    const [link] = (await mapOf(t, map)).links;
    assert.deepEqual([link.x, link.y, link.to], [105, 52, cellar.id]);
    assert.ok(page.$('#map-links .map-link[aria-label="Way to Cellar"]'));
  });

  // The player: clicking the stairs takes Thorin (one square away) down, and the view follows.
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: { ...SHOWN, name: 'Keep' } });
      const cellar = await importMap(t, { patch: { ...SHOWN, name: 'Cellar' } });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      await t.request('PATCH', `/campaigns/${t.campaign.id}/maps/${map.id}/links`, { body: { add: { x: 105, y: 52.5, to: cellar.id, label: 'Stairs down' } } });
      return { map, cellar };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { map, cellar }) => {
    await openMapTab(page);
    page.type('#map-pick', map.id);
    await page.settle();
    page.click('#map-links .map-link[aria-label="Stairs down to Cellar"]');
    await page.settle();
    assert.equal(page.$('#map-pick').value, cellar.id);
    assert.ok(tokenEl(page, 'Thorin'), 'Thorin is on the cellar map');
    assert.deepEqual((await mapOf(t, cellar)).tokens.map((x) => x.name), ['Thorin']);
    assert.deepEqual((await mapOf(t, map)).tokens, []);
  });
});

test('raised areas: the DM drags one at the height in the box, clicks it to change its height, and erases it; tokens on it show how high they are', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      return { map, dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    page.click('#map-edit');
    page.click('[data-wall-mode=raised]');
    page.type('#map-raised-height', '25');
    page.pointer('#map-view', 'pointerdown', { clientX: 40, clientY: 40 });
    page.pointer('#map-view', 'pointermove', { clientX: 100, clientY: 90 });
    assert.ok(page.$('#map-terrain polygon.raised'), 'drawn while dragging');
    page.pointer('#map-view', 'pointerup', { clientX: 100, clientY: 90 });
    await page.settle();
    const [area] = (await mapOf(t, map)).raised;
    assert.deepEqual([area.points, area.height], [[[35, 35], [105, 35], [105, 105], [35, 105]], 25]);
    assert.equal(page.text('#map-terrain .raised-label'), '↑25 ft');
    assert.equal(tokenEl(page, 'Thorin').querySelector('.token-up').textContent, '↑25', 'standing on it');
    // A click on it picks it: the bar under the map changes its height.
    click(page, 70, 70);
    await page.settle();
    assert.match(page.text('#map-selection'), /Raised area/);
    page.type('#map-raised-set', '10');
    await page.settle();
    assert.equal((await mapOf(t, map)).raised[0].height, 10);
    // Its corners can be dragged (onto half squares): the area it covers changes.
    assert.equal(page.$$('#map-terrain .raised-handle:not(.add)').length, 4);
    page.pointer('#map-view', 'pointerdown', { clientX: 105, clientY: 105 });
    page.pointer('#map-view', 'pointermove', { clientX: 138, clientY: 141 });
    page.pointer('#map-view', 'pointerup', { clientX: 138, clientY: 141 });
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).raised[0].points, [[35, 35], [105, 35], [140, 140], [35, 105]]);
    // A dot between two corners adds one; the whole area drags from inside it.
    page.pointer('#map-view', 'pointerdown', { clientX: 70, clientY: 35 });
    page.pointer('#map-view', 'pointermove', { clientX: 70, clientY: 17 });
    page.pointer('#map-view', 'pointerup', { clientX: 70, clientY: 17 });
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).raised[0].points, [[35, 35], [70, 17.5], [105, 35], [140, 140], [35, 105]]);
    // Dropping that corner back on its neighbour takes it away again.
    page.pointer('#map-view', 'pointerdown', { clientX: 70, clientY: 17.5 });
    page.pointer('#map-view', 'pointermove', { clientX: 37, clientY: 36 });
    page.pointer('#map-view', 'pointerup', { clientX: 37, clientY: 36 });
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).raised[0].points, [[35, 35], [105, 35], [140, 140], [35, 105]]);
    page.pointer('#map-view', 'pointerdown', { clientX: 60, clientY: 60 });
    page.pointer('#map-view', 'pointermove', { clientX: 95, clientY: 60 });
    page.pointer('#map-view', 'pointerup', { clientX: 95, clientY: 60 });
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).raised[0].points, [[70, 35], [140, 35], [175, 140], [70, 105]]);
    page.pointer('#map-view', 'pointerdown', { clientX: 95, clientY: 60 });
    page.pointer('#map-view', 'pointermove', { clientX: 60, clientY: 60 });
    page.pointer('#map-view', 'pointerup', { clientX: 60, clientY: 60 });
    await page.settle();
    click(page, 400, 400);
    assert.ok(page.$('#map-selection').hidden, 'a click off it lets it go');
    // Flying 5 ft above it.
    page.key(tokenEl(page, 'Thorin'), 'Enter');
    page.type('#map-selection [aria-label="Feet above the ground"]', '5');
    await page.settle();
    assert.equal((await mapOf(t, map)).tokens[0].elevation, 5);
    assert.equal(tokenEl(page, 'Thorin').querySelector('.token-up').textContent, '↑15');
    page.click('[data-wall-mode=erase]');
    click(page, 90, 90);
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).raised, []);
  });
});

test("the AI's guessed heights show with a question mark; Check AI heights goes through them to keep, correct or make a bridge; Accept all takes the rest", async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      t.maps.change(t.campaign.id, map.id, (m) => {
        m.raised = [
          { id: 'guess0', points: [[35, 35], [105, 35], [105, 105], [35, 105]], height: 10, source: 'ai' },
          { id: 'guess1', points: [[210, 210], [280, 210], [280, 280], [210, 280]], height: 30, source: 'ai' },
          { id: 'guess2', points: [[420, 210], [490, 210], [490, 280], [420, 280]], height: 20, source: 'ai' },
        ];
      });
      return { map, dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    page.click('#map-edit');
    assert.deepEqual(page.$$('#map-terrain .raised-label').map((x) => x.textContent), ['↑10 ft?', '↑30 ft?', '↑20 ft?']);
    assert.equal(page.text('#map-raised-check'), 'Check AI heights (3)');
    assert.equal(page.text('#map-raised-accept'), 'Accept all (3)');
    // With Fog & walls open and no tool on, a click on one picks it.
    click(page, 450, 250);
    assert.equal(page.$('#map-raised-set').value, '20');
    page.click('#map-selection [aria-label="Close"]');
    assert.ok(page.$('#map-selection').hidden);
    // Check AI heights picks the first guess (and brings it into view), with its height to keep or change.
    page.click('#map-raised-check');
    assert.match(page.text('#map-selection'), /The AI's guess: check it/);
    assert.equal(page.$('#map-raised-set').value, '10');
    assert.ok(page.$('#map-terrain polygon.raised.selected'));
    page.click('#map-raised-ok');
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).raised.map((r) => r.source), ['dm', 'ai', 'ai']);
    // On to the next: 30 ft is wrong, it's a 15 ft bridge.
    assert.equal(page.$('#map-raised-set').value, '30');
    page.type('#map-raised-set', '15');
    await page.settle();
    page.type('#map-raised-bridge', true);
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).raised.map((r) => `${r.height} ${r.source}${r.bridge ? ' bridge' : ''}`), ['10 dm', '15 dm bridge', '20 ai']);
    assert.match(page.text('#map-selection'), /Bridge/);
    assert.equal(page.$$('#map-terrain .raised-label')[1].textContent, 'bridge ↑15 ft');
    page.click('#map-raised-accept');
    await page.settle();
    assert.deepEqual((await mapOf(t, map)).raised.map((r) => `${r.height} ${r.source}`), ['10 dm', '15 dm', '20 dm']);
    assert.ok(page.$('#map-raised-accept').hidden);
    assert.ok(page.$('#map-raised-check').hidden);
  });
});

test('bridges: a token under one shows it is under, and the DM can put it on top', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      t.maps.change(t.campaign.id, map.id, (m) => {
        m.raised = [{ id: 'brdg01', points: [[0, 35], [210, 35], [210, 105], [0, 105]], height: 15, bridge: true, source: 'dm' }];
      });
      await addToken(t, map, { kind: 'npc', name: 'Troll', x: 87.5, y: 52.5, under: true });
      return { map, dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    const troll = () => tokenEl(page, 'Troll');
    assert.ok(troll().classList.contains('under'));
    assert.equal(troll().querySelector('.token-up').textContent, 'under');
    page.key(troll(), 'Enter');
    const box = page.$('#map-selection [data-token-under]');
    assert.ok(box.checked);
    page.type(box, false);
    await page.settle();
    assert.equal((await mapOf(t, map)).tokens[0].under, false);
    assert.ok(!troll().classList.contains('under'));
    assert.equal(troll().querySelector('.token-up').textContent, '↑15', 'on the bridge, 15 ft up');
  });
});
