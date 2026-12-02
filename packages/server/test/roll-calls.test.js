/**
 * Rolls the DM calls for: the DM asks chosen players or everyone for a check, skill check or save (a DC
 * shown, hidden or none); each player rolls from their sheet on the server; results come back in one list.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

// Rogue 11, Dex 18 (+4), proficiency +4, expertise in Stealth: Stealth +12 with Reliable Talent; Dex save +8.
const VEX = {
  name: 'Vex',
  classes: [{ name: 'Rogue', subclass: '', level: 11 }],
  abilities: { str: 10, dex: 18, con: 12, int: 14, wis: 12, cha: 10 },
  skills: { stealth: 'expertise', perception: 'proficient' },
};

const saveSheet = async (t, who, sheet) => {
  const res = await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: who.token, body: { sheet, version: 0 } });
  assert.equal(res.statusCode, 200, res.body);
};

test('the DM calls a Dexterity save with a hidden DC: players roll from their sheets, the DM sees everyone, a player only themselves', async () => {
  const t = await setup();
  try {
    await saveSheet(t, t.sam, VEX);
    const base = `/campaigns/${t.campaign.id}/roll-calls`;
    const heard = [];
    t.rollCalls.events.on('call', (c) => heard.push(c));
    const made = await t.request('POST', base, { body: { kind: 'save', ability: 'dex', dc: 15, hide_dc: true } });
    assert.equal(made.statusCode, 201, made.body);
    const call = made.json();
    assert.equal(call.label, 'Dexterity save');
    assert.equal(call.dc, 15);
    assert.deepEqual(call.rows.map((r) => [r.name, r.rolled]), [['Thorin', false], ['Lyra', false]]);
    assert.equal(heard.length, 1);

    // Sam's prompt: no DC (hidden), only their own row.
    const samSees = (await t.request('GET', base, { as: t.sam.token })).json().calls;
    assert.equal(samSees.length, 1);
    assert.equal(samSees[0].dc, null);
    assert.equal(samSees[0].hide_dc, true);
    assert.deepEqual(samSees[0].rows.map((r) => r.user_id), [t.sam.id]);

    // Sam rolls: d20 + 8 (Dex +4, Rogue save proficiency +4), worked out by the server.
    const rolled = await t.request('POST', `${base}/${call.id}/roll`, { as: t.sam.token, body: {} });
    assert.equal(rolled.statusCode, 200, rolled.body);
    const r = rolled.json();
    assert.equal(r.notation, '1d20+8');
    assert.equal(r.roll.label, 'Dexterity save');
    assert.equal(r.call.rows[0].total, r.total);
    assert.equal(r.call.rows[0].made, undefined, 'a hidden DC: the player isn’t told whether they made it');
    // Once each.
    assert.match((await t.request('POST', `${base}/${call.id}/roll`, { as: t.sam.token, body: {} })).json().error, /already rolled/);
    // The DM can't roll for it; it's in the party's roll log like any roll.
    assert.equal((await t.request('POST', `${base}/${call.id}/roll`, { body: {} })).statusCode, 403);
    const log = (await t.request('GET', `/campaigns/${t.campaign.id}/rolls`, { as: t.alex.token })).json().rolls;
    assert.deepEqual(log.map((x) => x.label), ['Dexterity save']);

    // The DM's list: Sam's total and whether it made 15; Lyra still to roll.
    const dm = (await t.request('GET', base)).json().calls[0];
    assert.equal(dm.rows[0].total, r.total);
    assert.equal(dm.rows[0].made, r.total >= 15);
    assert.equal(dm.rows[1].rolled, false);

    // Alex (no sheet yet) rolls a plain d20, said in the label.
    const alex = (await t.request('POST', `${base}/${call.id}/roll`, { as: t.alex.token, body: {} })).json();
    assert.equal(alex.notation, '1d20');
    assert.match(alex.roll.label, /no character sheet yet/);

    // Put away: no more rolls, the prompt is gone (open: false).
    const closed = (await t.request('POST', `${base}/${call.id}/close`)).json();
    assert.equal(closed.open, false);
    assert.equal((await t.request('POST', `${base}/${call.id}/close`, { as: t.sam.token })).statusCode, 403);
    assert.equal((await t.request('GET', base, { as: t.sam.token })).json().calls[0].open, false);
  } finally {
    await t.cleanup();
  }
});

test('a call for chosen players, a skill with Reliable Talent, the DM’s advantage, a shown DC and secret rolls', async () => {
  const t = await setup();
  try {
    await saveSheet(t, t.sam, VEX);
    const base = `/campaigns/${t.campaign.id}/roll-calls`;
    const call = (await t.request('POST', base, { body: { kind: 'skill', skill: 'stealth', dc: 12, mode: 'advantage', visibility: 'dm', to: [t.sam.id] } })).json();
    assert.equal(call.label, 'Stealth');
    assert.deepEqual(call.rows.map((r) => r.user_id), [t.sam.id]);
    // Alex wasn't asked: nothing to see, can't roll.
    assert.deepEqual((await t.request('GET', base, { as: t.alex.token })).json().calls, []);
    assert.equal((await t.request('POST', `${base}/${call.id}/roll`, { as: t.alex.token, body: {} })).statusCode, 404);

    const r = (await t.request('POST', `${base}/${call.id}/roll`, { as: t.sam.token, body: {} })).json();
    assert.equal(r.notation, '1d20min10+12');
    assert.equal(r.roll.visibility, 'dm');
    assert.match(r.roll.label, /Stealth \(Reliable Talent\) \(advantage: the DM\)/);
    assert.equal(r.terms[0].dice.length, 2, 'rolled with advantage');
    assert.equal(r.call.dc, 12);
    assert.equal(r.call.rows[0].made, true, 'at least 10 + 12');
    // A secret roll: Alex doesn't see it in the log.
    assert.deepEqual((await t.request('GET', `/campaigns/${t.campaign.id}/rolls`, { as: t.alex.token })).json().rolls, []);

    // The player's own disadvantage and the DM's advantage cancel out.
    const again = (await t.request('POST', base, { body: { kind: 'check', ability: 'str', mode: 'advantage', to: [t.sam.id] } })).json();
    const both = (await t.request('POST', `${base}/${again.id}/roll`, { as: t.sam.token, body: { mode: 'disadvantage' } })).json();
    assert.equal(both.notation, '1d20');
    assert.equal(both.terms[0].dice.length, 1);
    assert.match(both.roll.label, /^Strength check \(advantage: the DM; disadvantage: you\)$/);

    // Refused: a skill call without a skill, someone not in the campaign, a player calling.
    assert.equal((await t.request('POST', base, { body: { kind: 'skill' } })).statusCode, 400);
    assert.equal((await t.request('POST', base, { body: { kind: 'save', ability: 'dex', to: [9999] } })).statusCode, 400);
    assert.equal((await t.request('POST', base, { as: t.sam.token, body: { kind: 'save', ability: 'dex' } })).statusCode, 403);
  } finally {
    await t.cleanup();
  }
});

test('a called roll is a check to campaign modules (check.before adds, check.made hears it); a secret call stays out', async () => {
  const t = await setup();
  try {
    await saveSheet(t, t.sam, VEX);
    const said = [];
    t.modules.events.on('message', (e) => said.push(e));
    const mods = `/campaigns/${t.campaign.id}/modules`;
    const res = await t.request('POST', mods, { body: { module: {
      key: 'lucky', name: 'Lucky saves',
      rules: [
        { when: 'check.before', if: { eq: [{ var: 'check.kind' }, 'save'] }, do: [{ add_to_roll: { amount: 1, reason: 'Charm' } }] },
        { when: 'check.made', do: [{ message: { text: '{creature.name}: {check.label} {check.total}', to: 'table' } }] },
      ],
    } } });
    assert.equal(res.statusCode, 201, res.body);
    await t.request('PATCH', `${mods}/${res.json().id}`, { body: { enabled: true } });
    const base = `/campaigns/${t.campaign.id}/roll-calls`;
    const call = (await t.request('POST', base, { body: { kind: 'save', ability: 'wis', to: [t.sam.id] } })).json();
    const r = (await t.request('POST', `${base}/${call.id}/roll`, { as: t.sam.token, body: {} })).json();
    assert.equal(r.notation, '1d20+1+1', 'Wis +1, then the module’s +1');
    assert.deepEqual(r.modules, ['Charm: +1']);
    assert.equal(said.length, 1);
    assert.match(said[0].text, new RegExp(`Vex: Wisdom save ${r.total}$`));
    // Only the DM sees the rolls: modules don't hear them.
    const secret = (await t.request('POST', base, { body: { kind: 'save', ability: 'wis', visibility: 'dm', to: [t.sam.id] } })).json();
    const s = (await t.request('POST', `${base}/${secret.id}/roll`, { as: t.sam.token, body: {} })).json();
    assert.equal(s.notation, '1d20+1');
    assert.equal(said.length, 1);
  } finally {
    await t.cleanup();
  }
});
