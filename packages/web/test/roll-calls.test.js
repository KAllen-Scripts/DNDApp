/**
 * Rolls the DM calls for, on the page: the DM's Call roll dialog and the list that fills in live; a
 * player's prompt in the corner, rolled from their sheet with one tap.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm } from './helpers.js';

const NO_3D = { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false }) };
const VEX = { name: 'Vex', classes: [{ name: 'Rogue', subclass: '', level: 3 }], abilities: { str: 10, dex: 16, con: 12, int: 14, wis: 12, cha: 10 } };
const giveSheet = (t) => t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: VEX, version: 0 } });

test('a player gets the DM’s call live and rolls it from their sheet with one tap; the DC stays hidden', async () => {
  await withPage({ before: (t) => giveSheet(t), page: (t) => ({ as: t.sam, storage: NO_3D }) }, async (page, t) => {
    assert.equal(page.$('#roll-call-open').hidden, true, 'only the DM calls for rolls');
    assert.equal(page.$('#roll-calls').hidden, true);
    await t.request('POST', `/campaigns/${t.campaign.id}/roll-calls`, { body: { kind: 'save', ability: 'dex', dc: 15, hide_dc: true } });
    await page.waitFor(() => page.$('#roll-calls .rc-roll'), { what: 'the prompt' });
    assert.match(page.text('#roll-calls'), /The DM calls for Dexterity save/);
    assert.doesNotMatch(page.text('#roll-calls'), /15/, 'the DC is hidden');
    assert.match(page.text('#dice-toast'), /The DM calls for a roll: Dexterity save/);
    page.click('#roll-calls .rc-roll', { shiftKey: true });
    await page.settle();
    const sent = page.requests.filter((r) => /\/roll-calls\/\w+\/roll$/.test(r.path)).at(-1);
    assert.deepEqual(sent.body, { mode: 'advantage', visibility: 'party' });
    await page.waitFor(() => page.$('#roll-calls .rc-mine'), { what: 'the result on the card' });
    const total = Number(page.text('#roll-calls .rc-mine strong'));
    assert.equal(page.text('#dice-result .dr-label'), 'Dexterity save');
    assert.ok(total >= 6 && total <= 25, 'd20 + 5 (Dex +3, a rogue’s save proficiency +2)');
    // Hidden once the player is done with it.
    page.click('#roll-calls .rc-dismiss');
    assert.equal(page.$('#roll-calls').hidden, true);
  });
});

test('the DM calls for a skill check from chosen players; the results fill in live; Put away ends it', async () => {
  await withPage({ before: async (t) => { await giveSheet(t); return { dana: await addDm(t) }; }, page: (t, { dana }) => ({ as: dana, storage: NO_3D }) }, async (page, t) => {
    assert.equal(page.$('#roll-call-open').hidden, false);
    page.click('#roll-call-open');
    await page.settle();
    assert.ok(page.$('#roll-call-dialog').hasAttribute('open'));
    page.type('#roll-call-dialog [name=kind]', 'skill');
    page.type('#roll-call-dialog [name=skill]', 'stealth');
    page.type('#roll-call-dialog [name=dc]', '12');
    page.type('#roll-call-dialog [name=hide_dc]', true);
    const ticks = page.$$('#roll-call-dialog .rest-who input');
    assert.deepEqual(ticks.map((x) => x.getAttribute('aria-label')), ['Lyra', 'Thorin']);
    page.click(ticks[0]); // not Lyra
    page.click('#roll-call-dialog .rc-call');
    await page.settle();
    assert.deepEqual(page.requests.filter((r) => r.path.endsWith('/roll-calls') && r.method === 'POST').at(-1).body,
      { kind: 'skill', skill: 'stealth', dc: 12, hide_dc: true, mode: 'normal', visibility: 'party', to: [t.sam.id] });
    assert.equal(page.$('#roll-call-dialog').hasAttribute('open'), false);
    assert.match(page.text('#roll-calls'), /^Stealth0 of 1 rolledDC 12 \(hidden from players\)Thorinwaiting…/);

    // Sam rolls from their page: the DM's list fills in live, with whether it made 12.
    const call = (await t.request('GET', `/campaigns/${t.campaign.id}/roll-calls`)).json().calls[0];
    const r = (await t.request('POST', `/campaigns/${t.campaign.id}/roll-calls/${call.id}/roll`, { as: t.sam.token, body: {} })).json();
    await page.waitFor(() => page.$('#roll-calls li.rolled'), { what: 'Sam’s result' });
    assert.equal(page.text('#roll-calls li.rolled .rc-total strong'), String(r.total));
    assert.equal(page.text('#roll-calls .rc-made'), r.total >= 12 ? '✓' : '✗');
    assert.match(page.text('#roll-calls'), /1 of 1 rolled/);

    page.click('#roll-calls .rc-close');
    await page.settle();
    assert.equal(page.$('#roll-calls').hidden, true);
  });
});
