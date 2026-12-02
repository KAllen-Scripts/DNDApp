/**
 * The Map tab's fight tools (map.js): the turn order panel, the Measure
 * tool and spell templates.
 *
 * Like map.test.js, the map view is 700 x 490 and fitted, so a point on
 * screen is the same point on the map (35 px squares, 5 ft each).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
const panelButton = (page, text) => [...page.$('#map-combat').querySelectorAll('button')].find((b) => b.textContent === text);
const selectionButton = (page, text) => [...page.$('#map-selection').querySelectorAll('button')].find((b) => b.textContent === text);
const dialog = (page) => page.$('#map-dialog');
const fieldIn = (root, label) => [...root.querySelectorAll('label')].find((l) => l.firstChild?.textContent.startsWith(label))?.querySelector('input, select');
const order = (page) => page.$$('#map-combat li .who').map((b) => b.textContent);

/** Click on the map at (x, y) (screen = map pixels after Fit). */
function click(page, x, y, target = '#map-view') {
  page.pointer(target, 'pointerdown', { clientX: x, clientY: y });
  page.pointer('#map-view', 'pointerup', { clientX: x, clientY: y });
}

test('initiative: the DM starts a fight from the panel; the player rolls, takes their turn and ends it', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      const thorin = await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      const goblin = await addToken(t, map, { kind: 'enemy', name: 'Goblin', x: 122.5, y: 52.5, stats: { text: 'DEX 14 (+2)' } });
      const lurker = await addToken(t, map, { kind: 'enemy', name: 'Lurker', x: 192.5, y: 52.5, hidden: true });
      return { map, thorin, goblin, lurker, dana: await addDm(t) };
    },
    page: (t) => ({ as: t.sam, storage: { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false }) } }),
  }, async (page, t, { map, thorin, goblin, lurker }) => {
    await openMapTab(page);
    const base = `/campaigns/${t.campaign.id}/maps/${map.id}`;
    // No fight: the panel is closed; opening it says so.
    assert.ok(!page.visible('#map-combat'));
    page.click('#map-combat-open');
    assert.match(page.text('#map-combat'), /No fight on this map\./);
    assert.equal(panelButton(page, 'Start a fight'), undefined);
    page.click('#map-combat-open');

    // The DM starts one: it opens on its own, without the hidden lurker.
    await t.request('POST', `${base}/combat`, { body: { action: 'start' } });
    await page.waitFor(() => page.visible('#map-combat') && order(page).length, { what: 'the fight to start' });
    assert.deepEqual(order(page), ['Goblin', 'Thorin']); // the goblin rolled; Thorin hasn't yet
    assert.match(page.text('#map-combat'), /Round 1.*not started yet/);
    assert.equal(page.$('#map-combat [aria-label="Initiative for Goblin"]'), null, "not Sam's to change");

    // Sam rolls for Thorin: with the dice (shown and shared like any roll), straight into the fight.
    page.click('#map-combat [aria-label="Roll initiative for Thorin"]');
    await page.settle();
    const sent = page.requests.filter((r) => r.path.endsWith('/roll')).at(-1).body;
    assert.deepEqual(sent, { mode: 'normal', label: 'Initiative', visibility: 'party', initiative: true });
    assert.equal(page.text('#dice-result .dr-label'), 'Initiative');
    assert.match(page.text('#dice-result .dr-note'), /^In the turn order on .+\.$/);
    await page.waitFor(() => !page.$('#map-combat [aria-label="Roll initiative for Thorin"]'), { what: 'the roll to reach the fight' });
    assert.ok(t.maps.get(t.campaign.id, map.id).combat.entries.find((e) => e.id === thorin.id).init != null);
    // He types what he rolled at the table instead.
    page.type('#map-combat [aria-label="Initiative for Thorin"]', '25');
    await page.settle();
    assert.deepEqual(order(page), ['Thorin', 'Goblin']);

    // The DM starts the turns: Thorin's token is marked and Sam can end his turn.
    // Fix the others' rolls so the order is known: Thorin 25, Goblin 20, the lurker 1.
    await t.request('POST', `${base}/combat`, { body: { action: 'set', id: goblin.id, init: 20 } });
    await t.request('POST', `${base}/combat`, { body: { action: 'set', id: lurker.id, init: 1 } });
    await t.request('POST', `${base}/combat`, { body: { action: 'next' } });
    await page.waitFor(() => tokenEl(page, 'Thorin').classList.contains('turn'), { what: "Thorin's turn" });
    assert.match(page.text('#map-combat'), /Thorin's turn/);
    assert.ok(page.$('#map-combat li.current').textContent.startsWith('Thorin'));
    // What Thorin has left this turn, on his row: Sam ticks off his action (and the token bar shows it too).
    const strip = () => page.$('#map-combat li.current .turn-strip');
    assert.deepEqual([...strip().querySelectorAll('.turn-use')].map((b) => [b.textContent, b.classList.contains('used')]), [['Action', false], ['Bonus', false], ['Reaction', false]]);
    page.click(strip().querySelector('[data-use="action"]'));
    await page.waitFor(() => strip()?.querySelector('[data-use="action"]').classList.contains('used'), { what: 'the action to be ticked off' });
    assert.deepEqual(t.maps.get(t.campaign.id, map.id).combat.entries.find((e) => e.id === thorin.id).used, ['action']);
    page.click(page.$$('#map-combat li .who')[0]);
    assert.ok(page.$('#map-selection [data-use="action"]').classList.contains('used'));
    page.click(panelButton(page, 'End my turn'));
    await page.settle();
    assert.ok(tokenEl(page, 'Goblin').classList.contains('turn'));
    assert.equal(panelButton(page, 'End my turn'), undefined);
    assert.equal((await t.request('GET', base)).json().combat.turn, goblin.id);

    // Clicking a name selects that token.
    page.click(page.$$('#map-combat li .who')[1]);
    assert.match(page.text('#map-selection'), /^Goblin/);

    // The DM ends the fight: the panel closes for players.
    await t.request('POST', `${base}/combat`, { body: { action: 'end' } });
    await page.waitFor(() => !page.visible('#map-combat'), { what: 'the panel to close' });
    assert.ok(!tokenEl(page, 'Goblin').classList.contains('turn'));
    assert.ok(thorin);
  });
});

test('initiative: the DM runs the fight from the panel (start, add, first turn, back, take out, end)', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      await addToken(t, map, { kind: 'enemy', name: 'Goblin', x: 122.5, y: 52.5 });
      return { map, dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    page.click('#map-combat-open');
    assert.equal(page.$('#map-combat-open').getAttribute('aria-pressed'), 'true');
    page.click(panelButton(page, 'Start a fight'));
    await page.settle();
    assert.match(page.text('#map-status'), /^Goblin rolled \d+ for initiative/);
    assert.deepEqual(order(page), ['Goblin', 'Thorin']);
    assert.ok(panelButton(page, 'Back').disabled);

    // A new token joins through "+ Add"; "Roll for NPCs" rolls the ones not rolled yet.
    await addToken(t, map, { kind: 'npc', name: 'Brother Hal', x: 262.5, y: 52.5 });
    await page.waitFor(() => page.$('#map-combat [aria-label="Add to the fight"]'), { what: 'someone to add' });
    page.type('#map-combat [aria-label="Add to the fight"]', page.$$('#map-combat [aria-label="Add to the fight"] option')[1].value);
    await page.settle();
    assert.equal(order(page).length, 3);
    page.click(panelButton(page, 'Roll for NPCs'));
    await page.settle();
    assert.match(page.text('#map-status'), /^Brother Hal rolled/);
    assert.equal(panelButton(page, 'Roll for NPCs'), undefined);

    // The DM types the rolls, then runs the turns.
    page.type('#map-combat [aria-label="Initiative for Thorin"]', '20');
    await page.settle();
    page.type('#map-combat [aria-label="Initiative for Goblin"]', '10');
    await page.settle();
    page.type('#map-combat [aria-label="Initiative for Brother Hal"]', '5');
    await page.settle();
    assert.deepEqual(order(page), ['Thorin', 'Goblin', 'Brother Hal']);
    page.click(panelButton(page, 'First turn'));
    await page.settle();
    page.click(panelButton(page, 'Next turn'));
    await page.settle();
    assert.match(page.text('#map-combat'), /Round 1.*Goblin's turn/);
    page.click(panelButton(page, 'Back'));
    await page.settle();
    assert.match(page.text('#map-combat'), /Thorin's turn/);
    // Taking Thorin out on his turn passes it on.
    page.click('#map-combat [aria-label="Take Thorin out of the fight"]');
    await page.settle();
    assert.deepEqual(order(page), ['Goblin', 'Brother Hal']);
    assert.match(page.text('#map-combat'), /Goblin's turn/);

    page.click(panelButton(page, 'End fight'));
    await page.settle();
    assert.match(page.text('#map-combat'), /No fight on this map/);
    assert.equal((await t.request('GET', `/campaigns/${t.campaign.id}/maps/${map.id}`)).json().combat, null);
  });
});

test('initiative: the turn order panel is moved by its header, stays inside the map, is remembered, and goes back with a double-click', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5, hp: { current: 9, max: 12 } });
      await addToken(t, map, { kind: 'enemy', name: 'Morvath the Hollow King', x: 122.5, y: 52.5 });
      await t.request('POST', `/campaigns/${t.campaign.id}/maps/${map.id}/combat`, { body: { action: 'start' } });
      return { map, dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page) => {
    await openMapTab(page);
    await page.waitFor(() => page.visible('#map-combat') && order(page).length === 2, { what: 'the fight' });
    const panel = page.$('#map-combat');
    // A row: the name (which gives way), the hit points, the initiative box.
    assert.equal(page.text('#map-combat li[data-id] .hp'), '9/12');
    assert.ok(!panel.classList.contains('moved'), 'in its corner at first');
    // The map is 700 x 490; the panel 270 x 200 in the top right.
    page.setRect('#map-combat', { left: 422, top: 8, width: 270, height: 200 });
    page.pointer('#map-combat header strong', 'pointerdown', { clientX: 500, clientY: 20 });
    page.pointer('#map-combat', 'pointermove', { clientX: 300, clientY: 220 });
    page.pointer('#map-combat', 'pointerup', { clientX: 300, clientY: 220 });
    assert.ok(panel.classList.contains('moved'));
    assert.deepEqual([panel.style.left, panel.style.top], ['222px', '208px']);
    const saved = JSON.parse(page.window.localStorage.getItem('dndapp.turnOrderPlace'));
    assert.deepEqual([saved.x.toFixed(3), saved.y.toFixed(3)], [(222 / 430).toFixed(3), (208 / 290).toFixed(3)]);
    // Dragged far off: it stops at the map's edge.
    page.pointer('#map-combat header strong', 'pointerdown', { clientX: 500, clientY: 20 });
    page.pointer('#map-combat', 'pointerup', { clientX: -2000, clientY: 3000 });
    assert.deepEqual([panel.style.left, panel.style.top], ['0px', '290px']);
    // Closed and opened again, it comes back where it was put.
    page.click('#map-combat-open');
    page.click('#map-combat-open');
    assert.ok(page.visible('#map-combat'));
    assert.deepEqual([panel.style.left, panel.style.top], ['0px', '290px']);
    // Buttons in the header aren't handles; a double-click on it puts the panel back in its corner.
    panel.querySelector('header').dispatchEvent(new page.window.MouseEvent('dblclick', { bubbles: true }));
    assert.ok(!panel.classList.contains('moved'));
    assert.equal(panel.style.left, '');
    assert.equal(page.window.localStorage.getItem('dndapp.turnOrderPlace'), null);
  });
});

test('measure: drag on the map to measure (squares on a grid); the line stays until Measure is switched off', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      return { map };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page) => {
    await openMapTab(page);
    page.click('#map-ruler');
    assert.equal(page.$('#map-ruler').getAttribute('aria-pressed'), 'true');
    assert.match(page.text('#map-status'), /Drag on the map to measure/);
    // Starting on a token measures from it rather than moving it.
    page.pointer(tokenEl(page, 'Thorin'), 'pointerdown', { clientX: 52, clientY: 52 });
    page.pointer('#map-view', 'pointermove', { clientX: 125, clientY: 130 });
    assert.equal(page.text('#map-measure'), '10 ft · 2 squares');
    page.pointer('#map-view', 'pointermove', { clientX: 160, clientY: 55 });
    page.pointer('#map-view', 'pointerup', { clientX: 160, clientY: 55 });
    await page.settle();
    assert.equal(page.text('#map-measure'), '15 ft · 3 squares');
    assert.ok(page.visible('#map-measure'));
    const line = page.$('#map-ruler-line line.ruler');
    assert.deepEqual(['x1', 'y1', 'x2', 'y2'].map((a) => Number(line.getAttribute(a))), [52.5, 52.5, 157.5, 52.5]);
    assert.equal(tokenEl(page, 'Thorin').style.left, `${52.5 - 17.5}px`, 'the token stayed put');

    page.click('#map-ruler');
    assert.ok(!page.visible('#map-measure'));
    assert.equal(page.$('#map-ruler-line line'), null);
  });
});

test('templates: a player places a spell from their sheet, sees who it catches, moves it; others see it live', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      await addToken(t, map, { kind: 'enemy', name: 'Goblin', x: 332.5, y: 332.5 });
      await addToken(t, map, { kind: 'enemy', name: 'Orc', x: 402.5, y: 297.5 });
      const { sheet, version } = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token })).json();
      const spells = [
        { name: 'Fireball', level: 3, range: '150 feet', description: 'Each creature in a 20-foot-radius sphere centered on that point must make a Dexterity saving throw.' },
        { name: 'Magic Missile', level: 1, range: '120 feet', description: 'You create three glowing darts.' },
      ];
      await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...sheet, spells }, version } });
      return { map };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    page.click('#map-template');
    await page.waitFor(() => dialog(page).open, { what: 'the template dialog' });
    const form = dialog(page).querySelector('form');
    const spell = fieldIn(form, 'One of your spells');
    // Only spells with an area are offered.
    assert.deepEqual([...spell.options].map((o) => o.textContent), ['None (choose a shape)', 'Fireball (20 ft radius)']);
    page.type(spell, '0');
    assert.equal(fieldIn(form, 'Shape').value, 'circle');
    assert.equal(fieldIn(form, 'Radius').value, '20');
    assert.equal(fieldIn(form, 'Label').value, 'Fireball');
    page.submit(form);
    assert.equal(page.$('#map-template').getAttribute('aria-pressed'), 'true');

    // Click where it centres: the nearest square corner (350, 315).
    click(page, 352, 318);
    await page.settle();
    const [tpl] = (await t.request('GET', `/campaigns/${t.campaign.id}/maps/${map.id}`)).json().templates;
    assert.deepEqual({ shape: tpl.shape, x: tpl.x, y: tpl.y, size: tpl.size, label: tpl.label, user_id: tpl.user_id }, { shape: 'circle', x: 350, y: 315, size: 20, label: 'Fireball', user_id: t.sam.id });
    assert.equal(page.$('#map-template').getAttribute('aria-pressed'), 'false');
    assert.equal(Number(page.$('#map-templates circle').getAttribute('r')), 140); // 20 ft = 4 squares
    assert.match(page.text('#map-selection'), /Fireball.*20 ft radius.*Catches Goblin, Orc/);
    assert.ok(tokenEl(page, 'Goblin').classList.contains('caught'));
    assert.ok(!tokenEl(page, 'Thorin').classList.contains('caught'));

    // Drag it over Thorin: now only he is caught.
    page.pointer('#map-view', 'pointerdown', { clientX: 350, clientY: 315 });
    page.pointer('#map-view', 'pointermove', { clientX: 200, clientY: 200 });
    page.pointer('#map-view', 'pointermove', { clientX: 70, clientY: 70 });
    page.pointer('#map-view', 'pointerup', { clientX: 70, clientY: 70 });
    await page.settle();
    const moved = (await t.request('GET', `/campaigns/${t.campaign.id}/maps/${map.id}`)).json().templates[0];
    assert.deepEqual([moved.x, moved.y], [70, 70]);
    assert.match(page.text('#map-selection'), /Catches Thorin(?!,)/);

    // Closing the bar, then clicking inside the template picks it again.
    page.click(selectionButton(page, '✕'));
    assert.ok(!page.visible('#map-selection'));
    click(page, 60, 60);
    assert.match(page.text('#map-selection'), /Fireball/);

    // A cone from the DM arrives live; Sam can't turn or remove it.
    await t.request('POST', `/campaigns/${t.campaign.id}/maps/${map.id}/templates`, { body: { shape: 'cone', x: 560, y: 245, angle: 180, size: 15, label: 'Breath' } });
    await page.waitFor(() => page.$('#map-templates polygon'), { what: 'the cone' });
    click(page, 530, 245);
    assert.match(page.text('#map-selection'), /Breath.*15 ft cone/);
    assert.equal(selectionButton(page, 'Remove'), undefined);

    // His own he removes.
    click(page, 60, 60);
    page.click(selectionButton(page, 'Remove'));
    await page.settle();
    assert.equal((await t.request('GET', `/campaigns/${t.campaign.id}/maps/${map.id}`)).json().templates.length, 1);
    assert.equal(page.$('#map-templates circle'), null);
  });
});

test('surprise: the DM starts a fight with surprise and ticks who is caught; the panel marks them', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      await addToken(t, map, { kind: 'enemy', name: 'Goblin', x: 52.5, y: 52.5 });
      await addToken(t, map, { kind: 'enemy', name: 'Wolf', x: 122.5, y: 52.5 });
      return { map, dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map }) => {
    await openMapTab(page);
    page.click('#map-combat-open');
    page.click(panelButton(page, 'With surprise…'));
    page.click(dialog(page).querySelector('[aria-label="Goblin is surprised"]'));
    page.submit(dialog(page).querySelector('form'));
    await page.waitFor(() => t.maps.get(t.campaign.id, map.id).combat, { what: 'the fight' });
    const entries = t.maps.get(t.campaign.id, map.id).combat.entries;
    assert.deepEqual(entries.filter((e) => e.surprised).length, 1);
    await page.waitFor(() => page.$('#map-combat [aria-label="Goblin is surprised"]'), { what: 'the panel' });
    assert.equal(page.$('#map-combat [aria-label="Goblin is surprised"]').getAttribute('aria-pressed'), 'true');
    assert.equal(page.$('#map-combat [aria-label="Wolf is surprised"]').getAttribute('aria-pressed'), 'false');
    page.click('#map-combat [aria-label="Wolf is surprised"]');
    await page.waitFor(() => t.maps.get(t.campaign.id, map.id).combat.entries.filter((e) => e.surprised).length === 2, { what: 'the wolf surprised too' });
  });
});

test('timed effects in the turn order: Sam Dodges on his turn (it shows under Thorin, until the start of his next turn), sees the DM\'s burning goblin, and ends his Dodge', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      const thorin = await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      const goblin = await addToken(t, map, { kind: 'enemy', name: 'Goblin', x: 122.5, y: 52.5, hp: { current: 7, max: 7 } });
      const base = `/campaigns/${t.campaign.id}/maps/${map.id}`;
      await t.request('POST', `${base}/combat`, { body: { action: 'start' } });
      await t.request('POST', `${base}/combat`, { body: { action: 'set', id: thorin.id, init: 20 } });
      await t.request('POST', `${base}/combat`, { body: { action: 'set', id: goblin.id, init: 5 } });
      await t.request('POST', `${base}/combat`, { body: { action: 'next' } });
      return { map, base, thorin, goblin };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { map, base, goblin }) => {
    await openMapTab(page);
    await page.waitFor(() => page.visible('#map-combat') && order(page).length, { what: 'the turn order' });
    const form = page.$('#map-combat .timed-form form');
    assert.ok(form, 'a player with a token in the fight can put an effect on');
    page.type(fieldIn(form, 'Effect'), 'dodge');
    assert.ok(page.$('#map-combat .timed-own').hidden, 'a ready-made one needs nothing more');
    page.submit(form);
    await page.settle();
    const chip = page.$('#map-combat li.timed-row[data-on] .timed-chip');
    assert.match(chip.textContent, /^Dodge · until the start of its next turn/);
    assert.equal(t.maps.get(t.campaign.id, map.id).timed[0].name, 'Dodge');

    // The DM sets the goblin alight: Sam sees it under the goblin.
    await t.request('POST', `${base}/timed`, { body: { on: goblin.id, preset: 'burning' } });
    await page.waitFor(() => page.text('#map-combat').includes('Burning'), { what: 'the burning goblin' });
    assert.equal(page.$(`#map-combat li.timed-row[data-on="${goblin.id}"] button`), null, 'not his to end');

    page.click('#map-combat [aria-label="End Dodge on Thorin"]');
    await page.settle();
    assert.deepEqual(t.maps.get(t.campaign.id, map.id).timed.map((x) => x.name), ['Burning']);
  });
});

test('initiative extras: group identical creatures at the start; a player delays their turn and acts later', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      const thorin = await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      const g1 = await addToken(t, map, { kind: 'enemy', name: 'Goblin 1', x: 122.5, y: 52.5 });
      const g2 = await addToken(t, map, { kind: 'enemy', name: 'Goblin 2', x: 192.5, y: 52.5 });
      return { map, thorin, g1, g2 };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { map, thorin, g1, g2 }) => {
    const fight = (body) => t.request('POST', `/campaigns/${t.campaign.id}/maps/${map.id}/combat`, { body });
    await fight({ action: 'start', group: true });
    const entries = () => t.maps.get(t.campaign.id, map.id).combat.entries;
    assert.equal(entries().find((e) => e.id === g1.id).init, entries().find((e) => e.id === g2.id).init, 'grouped: one roll');
    await fight({ action: 'set', id: thorin.id, init: 30 });
    await fight({ action: 'next' });
    await openMapTab(page);
    await page.waitFor(() => panelButton(page, 'Delay'), { what: 'Delay on his turn' });
    page.click(panelButton(page, 'Delay'));
    await page.waitFor(() => entries().find((e) => e.id === thorin.id).delayed, { what: 'Thorin waiting' });
    await page.waitFor(() => page.$('#map-combat [aria-label="Thorin acts now"]'), { what: 'the Act button' });
    assert.match(page.text('#map-combat'), /waiting/);
    page.click('#map-combat [aria-label="Thorin acts now"]');
    await page.waitFor(() => !entries().find((e) => e.id === thorin.id).delayed, { what: 'Thorin back in the order' });
    const order = entries().map((e) => e.id);
    assert.deepEqual(order.slice(-1), [thorin.id], 'after the turn now (and the goblin sharing its number)');
  });
});

test('opportunity attacks: the goblin backs off from Thorin, so Sam\'s turn order asks him; Opportunity attack opens the picker, Let it go clears it', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      const thorin = await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      const goblin = await addToken(t, map, { kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5 });
      // A saved sheet to attack from.
      const got = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token })).json();
      await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...got.sheet, name: 'Thorin' }, version: got.version } });
      return { map, thorin, goblin };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { map, thorin, goblin }) => {
    const base = `/campaigns/${t.campaign.id}/maps/${map.id}`;
    const fight = (body) => t.request('POST', `${base}/combat`, { body });
    await fight({ action: 'start' });
    await fight({ action: 'set', id: goblin.id, init: 20 });
    await fight({ action: 'set', id: thorin.id, init: 5 });
    await fight({ action: 'next' });
    await openMapTab(page);
    await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { x: 192.5, y: 52.5 } });
    await page.waitFor(() => panelButton(page, 'Opportunity attack'), { what: 'the prompt' });
    assert.match(page.text('#map-combat .opportunity'), /Goblin left Thorin's reach/);
    page.click(panelButton(page, 'Opportunity attack'));
    await page.waitFor(() => dialog(page).open, { what: 'the attack picker' });
    assert.match(page.text('#map-dialog'), /Thorin|Goblin/);
    dialog(page).close();
    page.click(panelButton(page, 'Let it go'));
    await page.waitFor(() => !t.maps.get(t.campaign.id, map.id).combat.provoked, { what: 'let go' });
    await page.waitFor(() => !page.$('#map-combat .opportunity'), { what: 'the prompt gone' });
  });
});

test('mounted combat: Sam picks Ride… under More to get on the warhorse next to him, and Get off', async () => {
  await withPage({
    setup: { llm: mapLLM() },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      const thorin = await addToken(t, map, { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
      const horse = await addToken(t, map, { kind: 'npc', name: 'Warhorse', size: 2, x: 105, y: 70 });
      return { map, thorin, horse };
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { map, thorin, horse }) => {
    await openMapTab(page);
    page.pointer(tokenEl(page, 'Thorin'), 'pointerdown', { clientX: 52, clientY: 52 });
    page.pointer('#map-view', 'pointerup', { clientX: 52, clientY: 52 });
    await page.waitFor(() => page.$('#map-selection [aria-label="Thorin rides…"]'), { what: 'Ride…' });
    page.type('#map-selection [aria-label="Thorin rides…"]', horse.id);
    await page.waitFor(() => t.maps.get(t.campaign.id, map.id).tokens.find((x) => x.id === thorin.id).riding, { what: 'on the horse' });
    await page.waitFor(() => selectionButton(page, 'Get off'), { what: 'Get off' });
    assert.match(page.text('#map-selection'), /Riding Warhorse/);
    assert.ok(tokenEl(page, 'Thorin').classList.contains('riding'));
    page.click(selectionButton(page, 'Get off'));
    await page.waitFor(() => !t.maps.get(t.campaign.id, map.id).tokens.find((x) => x.id === thorin.id).riding, { what: 'off' });
  });
});
