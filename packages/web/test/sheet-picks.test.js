/**
 * Class picks on the sheet (sheet/traits.js, shared/attack-extras.js CHOICES): manoeuvres, Metamagic and
 * invocations as picks with a count from the class, the long lists folded.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage } from './helpers.js';
import { emptySheet } from '@dndapp/shared/sheet.js';

const NO_3D = { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false }) };

test('sheet picks: a Battle Master picks three manoeuvres from a folded list; the picked ones show with what they do', async () => {
  await withPage({
    before: async (t) => {
      t.sheets.save(t.campaign.id, t.sam.id, { ...emptySheet({ name: 'Bryn' }), classes: [{ name: 'Fighter', subclass: 'Battle Master', level: 3 }] });
    },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t) => {
    page.click('[data-tab=sheet]');
    const group = () => page.el('#sheet .auto-choice[data-group="maneuver"]');
    assert.match(page.text(group()), /Manoeuvres \(3\)/);
    assert.match(page.text(group()), /None picked yet/);
    for (const name of ['Trip Attack', 'Riposte', 'Parry']) page.click(page.el(`#sheet [aria-label="Manoeuvres: ${name}"]`));
    assert.match(page.text(group().querySelector('.picked')), /Trip Attack Add the die to damage/);
    assert.match(page.text(group().querySelector('summary')), /3 of 3/);
    await page.waitFor(() => page.text('#sheet-status') === 'Saved', { what: 'the save' });
    assert.deepEqual(t.sheets.get(t.campaign.id, t.sam.id).sheet.combat.choices.sort(), ['parry', 'riposte', 'trip_attack']);
  });
});

test('sheet picks: a 2014 warlock picks a Pact Boon, an artificer the infusions they know', async () => {
  await withPage({
    before: async (t) => {
      t.sheets.save(t.campaign.id, t.sam.id, { ...emptySheet({ name: 'Vex' }), classes: [{ name: 'Warlock', level: 3 }, { name: 'Artificer', level: 2 }] });
    },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t) => {
    page.click('[data-tab=sheet]');
    assert.match(page.text(page.el('#sheet .auto-choice[data-group="pact"]')), /Pact Boon \(1\)/);
    assert.match(page.text(page.el('#sheet .auto-choice[data-group="infusion"]')), /Infusions known \(4\)/);
    page.type(page.el('#sheet select[aria-label="Pact Boon"]'), 'pact_of_the_blade');
    assert.match(page.text(page.el('#sheet .auto-choice[data-group="pact"]')), /make a pact weapon/);
    page.click(page.el('#sheet [aria-label="Infusions known: Enhanced Defense"]'));
    await page.waitFor(() => page.text('#sheet-status') === 'Saved', { what: 'the save' });
    assert.deepEqual(t.sheets.get(t.campaign.id, t.sam.id).sheet.combat.choices.sort(), ['inf_enhanced_defense', 'pact_of_the_blade']);
  });
});
