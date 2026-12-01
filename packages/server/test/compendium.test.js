/**
 * The players' compendium: the SRD's spells, monsters, items, equipment,
 * conditions and rules, searched on the server for anyone in the campaign.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

test('compendium: a player lists and searches each part and reads an entry; outsiders get nothing', async () => {
  const t = await setup();
  const url = (p = '') => `/campaigns/${t.campaign.id}/compendium${p}`;
  const sam = { as: t.sam.token };
  try {
    const spells = (await t.request('GET', url(), sam)).json();
    assert.equal(spells.kind, 'spells');
    assert.ok(spells.counts.spells > 300 && spells.counts.monsters > 300 && spells.counts.conditions === 15);
    assert.ok(spells.entries.some((e) => e.name === 'Fireball' && e.level === 3));

    const fire = (await t.request('GET', url('?kind=spells&q=fire%20ball'), sam)).json().entries;
    assert.deepEqual(fire.map((e) => e.name), ['Delayed Blast Fireball', 'Fireball']);
    const inText = (await t.request('GET', url('?kind=conditions&q=automatically%20fails&text=1'), sam)).json().entries;
    assert.ok(inText.some((e) => e.name === 'Blinded'), 'searching inside the text');

    const goblin = (await t.request('GET', url('/monsters/goblin'), sam)).json();
    assert.equal(goblin.name, 'Goblin');
    assert.match(goblin.md, /\[\[1d20\+4\|\+4 to hit\]\]/, "attacks' dice are inline rolls");
    assert.match((await t.request('GET', url('/spells/Fireball'), sam)).json().md, /3rd-level evocation/);
    assert.equal((await t.request('GET', url('/items/Not a thing'), sam)).statusCode, 404);
    assert.equal((await t.request('GET', url('?kind=books'), sam)).statusCode, 400);

    const other = t.store.createCampaign('Other');
    assert.equal((await t.request('GET', `/campaigns/${other.id}/compendium`, sam)).statusCode, 403);
  } finally {
    await t.cleanup();
  }
});
