/**
 * Monster turns on the map (map/attacks.js, map/combat.js): the DM's picker for a creature offers its
 * Multiattack in one tap, greys out a Recharge ability that's spent, lists legendary actions; a card offers
 * Legendary Resistance; the turn order shows the lair's turn and what a creature has left.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm, importMap, addToken, mapReading, createFakeLLM } from './helpers.js';

const mapLLM = () => createFakeLLM({ structured: async () => mapReading() });
const SHOWN = { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } };
const NO_3D = { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false, effects: false }) };

function scripted() {
  const queue = [];
  return { random: (sides) => Math.min(sides, queue.length ? queue.shift() : 10), next: (...n) => queue.push(...n) };
}

const DRAKE = `**Cinder Drake**
**Armor Class** 17
***Legendary Resistance (2/Day).*** If the drake fails a saving throw, it can choose to succeed instead.
### Actions
***Multiattack.*** The drake makes three attacks: one with its bite and two with its claws.
***Bite.*** *Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 9 (1d10 + 4) piercing damage.
***Claw.*** *Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 7 (1d6 + 4) slashing damage.
***Fire Breath (Recharge 5–6).*** The drake exhales fire in a 15-foot cone. Each creature in that area must make a DC 13 Dexterity saving throw, taking 14 (4d6) fire damage on a failed save, or half as much damage on a successful one.
### Legendary Actions
The drake can take 2 legendary actions, choosing from the options below.
***Detect.*** The drake makes a Wisdom (Perception) check.
***Claw Attack.*** The drake makes one claw attack.
### Lair Actions
On initiative count 20 (losing initiative ties), the drake takes a lair action:
- Smoke fills a 20-foot-radius sphere.`;

async function openMapTab(page) {
  page.click('[data-tab=map]');
  page.setRect('#map-view', { width: 700, height: 490 });
  page.click('#map-fit');
  await page.settle();
}
const tap = (page, name, x, y) => {
  page.pointer(page.$(`#map-tokens .token[aria-label="${name}"]`), 'pointerdown', { clientX: x, clientY: y });
  page.pointer('#map-view', 'pointerup', { clientX: x, clientY: y });
};
const goButton = (page, name) => [...page.$('#map-dialog').querySelectorAll('.attack-go')].find((b) => b.querySelector('strong')?.textContent.startsWith(name));
const all = (page, sel) => [...page.document.querySelectorAll(sel)];

test('the DM\'s drake: Multiattack in one tap, a spent breath greyed with Recharged, legendary actions, Legendary Resistance on a card, the lair in the turn order', async () => {
  const dice = scripted();
  await withPage({
    setup: { llm: mapLLM(), random: dice.random },
    before: async (t) => {
      const map = await importMap(t, { patch: SHOWN });
      const drake = await addToken(t, map, { kind: 'enemy', name: 'Drake', x: 52.5, y: 52.5, hp: { current: 60, max: 60 }, stats: { text: DRAKE } });
      const ogre = await addToken(t, map, { kind: 'npc', name: 'Ogre', x: 87.5, y: 52.5, hp: { current: 50, max: 50 }, stats: { text: '**Ogre**\n**Armor Class** 11' } });
      return { map, drake, ogre, dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana, storage: NO_3D }),
  }, async (page, t, { map, drake, ogre }) => {
    await openMapTab(page);
    const base = `/campaigns/${t.campaign.id}/maps/${map.id}`;
    const tokenNow = (id) => t.maps.get(t.campaign.id, map.id).tokens.find((x) => x.id === id);
    tap(page, 'Drake', 52, 52);
    await page.settle();
    page.click('#map-selection [data-attack="with"]');
    await page.waitFor(() => page.$('#map-dialog').open && goButton(page, 'Multiattack'), { what: 'the picker with Multiattack' });
    assert.match(page.text('#map-dialog'), /Bite, Claw ×2/);
    assert.match(page.text('#map-dialog'), /Legendary actions \(2 of 2 left\)/);
    assert.match(page.text('#map-dialog'), /Legendary Resistance 2 of 2 today/);
    assert.match(page.text('#map-dialog'), /recharge 5–6/);
    // Multiattack, then tap the ogre: three cards. Bite hits (15, 6), claw misses (2), claw hits (15, 3).
    dice.next(15, 6, 2, 15, 3);
    page.click(goButton(page, 'Multiattack'));
    await page.waitFor(() => !page.$('#map-targeting').hidden, { what: 'tap who' });
    tap(page, 'Ogre', 87, 52);
    await page.waitFor(() => all(page, '#map-attack-cards .attack-card').length === 3, { what: 'three cards' });
    assert.match(page.text('#map-attack-cards'), /Multiattack 3 of 3/);
    assert.equal(tokenNow(ogre.id).hp.current, 33);

    // The breath, used from the server: greyed in the picker, with Recharged for the DM.
    const acts = (await t.request('GET', `${base}/tokens/${drake.id}/actions`)).json();
    const breath = acts.actions.find((x) => x.name.startsWith('Fire Breath'));
    await t.request('POST', `${base}/attack`, { body: { attacker: drake.id, action: breath.id, targets: [ogre.id] } });
    await page.waitFor(() => tokenNow(drake.id).spent?.recharge.length === 1, { what: 'breath spent' });
    tap(page, 'Drake', 52, 52);
    await page.settle();
    page.click('#map-selection [data-attack="with"]');
    await page.waitFor(() => page.$('#map-dialog').open && page.$('#map-dialog [data-ready]'), { what: 'Recharged' });
    assert.equal(goButton(page, 'Fire Breath').disabled, true);
    page.click('#map-dialog [data-ready]');
    await page.waitFor(() => page.$('#map-dialog').open && !page.$('#map-dialog [data-ready]') && goButton(page, 'Fire Breath') && !goButton(page, 'Fire Breath').disabled, { what: 'breath back' });
    // Detect: a legendary action with nothing to roll, spent with Use.
    page.click([...page.$('#map-dialog').querySelectorAll('[data-legendary] button')].find((b) => b.textContent === 'Use'));
    await page.waitFor(() => tokenNow(drake.id).spent?.legendary === 1, { what: 'a legendary action spent' });

    // Legendary Resistance on a card where the drake failed a save (damage 12, save 2).
    dice.next(3, 3, 3, 3, 2);
    await t.request('POST', `${base}/attack`, { body: { custom: { name: 'Firebomb', kind: 'save', dc: 15, save: 'dex', damage: '4d6 fire', half: true }, attacker: ogre.id, targets: [drake.id] } });
    await page.waitFor(() => page.$('#map-attack-cards [data-resist]'), { what: 'the Legendary Resistance button' });
    page.click('#map-attack-cards [data-resist]');
    await page.waitFor(() => /Legendary Resistance: succeeds instead/.test(page.text('#map-attack-cards')), { what: 'resisted' });
    assert.equal(tokenNow(drake.id).spent.resistance, 1);

    // A fight: the lair's turn on 20, and the drake's row says what it has left.
    await t.request('POST', `${base}/combat`, { body: { action: 'start' } });
    await t.request('POST', `${base}/combat`, { body: { action: 'set', id: drake.id, init: 12 } });
    await t.request('POST', `${base}/combat`, { body: { action: 'set', id: ogre.id, init: 22 } });
    // Ogre 22, the lair on 20 (losing ties), Drake 12.
    await page.waitFor(() => all(page, '#map-combat ol > li').map((li) => li.dataset.id).join() === [ogre.id, 'lair', drake.id].join(), { what: 'the lair row in its place' });
    assert.equal(page.$('#map-combat [data-lair]').checked, true);
    assert.match(page.text(`#map-combat li[data-id="${drake.id}"]`), /LR 1\/2/);
    await t.request('POST', `${base}/combat`, { body: { action: 'next' } });
    await t.request('POST', `${base}/combat`, { body: { action: 'next' } });
    await page.waitFor(() => /Smoke fills/.test(page.text('#map-combat')), { what: 'the lair options on its turn' });
  });
});
