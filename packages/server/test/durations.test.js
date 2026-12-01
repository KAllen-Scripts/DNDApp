/**
 * Durations on the campaign clock (shared/durations.js): the server starts a timer when a save starts
 * concentration or a spell is cast, keeps them from a page's save, and ends them when the DM moves the clock on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { emptySheet } from '@dndapp/shared/sheet.js';

const spells = [
  { id: 'fly', name: 'Fly', level: 3, duration: 'Concentration, up to 10 minutes', concentration: true },
  { id: 'ma', name: 'Mage Armor', level: 1, duration: '8 hours', concentration: false },
];

test('durations: concentrating on Fly and casting Mage Armor start timers; moving the clock on ends them, with a note for the DM', async () => {
  const t = await setup();
  try {
    const cid = t.campaign.id;
    const start = t.store.getSettings(cid).clock;
    t.sheets.save(cid, t.sam.id, { ...emptySheet({ name: 'Lyra' }), classes: [{ name: 'Wizard', level: 5 }], spells });
    const put = (sheet, version) => t.request('PUT', `/campaigns/${cid}/sheet`, { as: t.sam.token, body: { sheet, version } });

    // The page saves concentration (and timers of its own, which the server ignores).
    let cur = t.sheets.get(cid, t.sam.id);
    let res = await put({ ...cur.sheet, concentration: 'Fly', flying: 'fly_spell', timers: [{ kind: 'spell', name: 'Forever', ends: 1e8 }] }, cur.version);
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().sheet.timers.map((x) => [x.name, x.ends]), [['Fly', start + 10]]);

    res = await t.request('POST', `/campaigns/${cid}/sheet/spells/cast`, { as: t.sam.token, body: { id: 'ma' } });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().sheet.timers.map((x) => x.name).sort(), ['Fly', 'Mage Armor']);

    // Ten minutes on: Fly is over (and the flying with it); Mage Armor goes on.
    res = await t.request('POST', `/campaigns/${cid}/clock`, { body: { add: 10, stop: false } });
    assert.equal(res.statusCode, 200, res.body);
    assert.ok(res.json().notes.some((n) => n.kind === 'ended' && /Fly ended \(Lyra's\)/.test(n.text)));
    cur = t.sheets.get(cid, t.sam.id);
    assert.equal(cur.sheet.concentration, '');
    assert.equal(cur.sheet.flying, '');
    assert.deepEqual(cur.sheet.timers.map((x) => x.name), ['Mage Armor']);
    assert.match(t.sheets.history(cid, t.sam.id)[0].reason, /time ran out: Fly/);

    await t.request('POST', `/campaigns/${cid}/clock`, { body: { add: 8 * 60, stop: false } });
    assert.equal(t.sheets.get(cid, t.sam.id).sheet.timers.length, 0);
  } finally {
    await t.cleanup();
  }
});
