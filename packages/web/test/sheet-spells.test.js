/**
 * The Sheet's spells beyond rolling (sheet/spells.js): how many the class allows, rituals cast
 * without a slot, spell scrolls read from the Inventory.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage } from './helpers.js';
import { emptySheet } from '@dndapp/shared/sheet.js';

const NO_3D = { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false }) };
const byLabel = (page, label) => page.el(`#sheet [aria-label="${label}"]`);
const sheetPage = (opts = {}) => ({ ...opts, page: (t) => ({ as: t.sam, storage: { ...NO_3D, ...opts.storage } }) });
const add = async (page, name) => {
  page.type('#sheet .add-spell input', name);
  page.submit('#sheet .add-spell');
  return page.waitFor(() => page.$$('#sheet .spell').find((c) => c.querySelector('strong').textContent === name && c.querySelector('.source-srd')), { what: name });
};

test('sheet spells: the count of cantrips and prepared spells against the class limit, with a warning when over', async () => {
  await withPage(sheetPage(), async (page) => {
    page.click('[data-tab=sheet]');
    page.type(byLabel(page, 'Intelligence score'), '12');
    page.type(byLabel(page, 'Class'), 'Wizard');
    // Wizard 1, Int +1: two prepared spells, three cantrips.
    assert.match(page.text('#sheet .spell-counts'), /Cantrips 0 of 3 · Prepared 0 of 2/);
    for (const name of ['Shield', 'Sleep', 'Magic Missile']) {
      const card = await add(page, name);
      page.type(card.querySelector(`[aria-label="${name} prepared"]`), true);
    }
    assert.match(page.text('#sheet .spell-counts'), /Prepared 3 of 2/);
    assert.ok(page.el('#sheet .spell-counts').classList.contains('over'));
    assert.match(page.text('#sheet .spell-counts .spell-over'), /Over the limit/);
  });
});

test('sheet spells: a ritual is cast as a ritual without spending a slot, and offered as one when the slots run out', async () => {
  await withPage(sheetPage(), async (page) => {
    page.click('[data-tab=sheet]');
    page.type(byLabel(page, 'Intelligence score'), '16');
    page.type(byLabel(page, 'Class'), 'Wizard');
    const card = await add(page, 'Detect Magic');
    const pick = card.querySelector('[aria-label="Detect Magic slot level"]');
    assert.ok([...pick.options].some((o) => o.value === 'ritual'));
    page.type(pick, 'ritual');
    page.click(card.querySelector('[aria-label="Cast Detect Magic"]'));
    await page.settle();
    const sent = page.requests.filter((r) => r.path.endsWith('/sheet/spells/cantrip')).at(-1);
    assert.equal(sent.body.ritual, true);
    assert.equal(page.requests.filter((r) => r.path.endsWith('/sheet/spells/cast')).length, 0);

    // Slots all used: casting with one asks first whether to cast it as a ritual.
    page.type(byLabel(page, '1st level slot used 1'), true);
    page.type(byLabel(page, '1st level slot used 2'), true);
    page.type(pick, '1');
    page.answers.confirm = [true];
    const before = page.requests.filter((r) => r.path.endsWith('/sheet/spells/cantrip')).length;
    page.click(card.querySelector('[aria-label="Cast Detect Magic"]'));
    await page.settle();
    assert.match(page.dialogs.at(-1).message, /cast it as a ritual instead/);
    assert.equal(page.requests.filter((r) => r.path.endsWith('/sheet/spells/cantrip')).length, before + 1);
  });
});

test('sheet spells: a spell scroll is read from the Inventory: cast with its own DC, used up; above your level a check comes first', async () => {
  await withPage(sheetPage({
    before: async (t) => {
      t.sheets.save(t.campaign.id, t.sam.id, {
        ...emptySheet({ name: 'Lyra' }), classes: [{ name: 'Wizard', level: 1 }], abilities: { str: 10, dex: 10, con: 10, int: 16, wis: 10, cha: 10 },
        inventory: [{ name: 'Spell Scroll (Burning Hands)', kind: 'scroll', qty: 2 }, { name: 'Spell Scroll (Fireball)', kind: 'scroll', qty: 1 }],
      });
    },
  }), async (page, t) => {
    page.click('[data-tab=inventory]');
    const inv = (label) => page.el(`#inventory [aria-label="${label}"]`);
    page.answers.confirm = [true, true];
    page.click(inv('Read Spell Scroll (Burning Hands)'));
    await page.waitFor(() => /Cast Burning Hands from the scroll \(DC 13 Dex save\)/.test(page.text('#gear-status')), { what: 'the scroll cast' });
    assert.equal(page.requests.filter((r) => r.path.endsWith('/roll')).at(-1).body.notation, '3d6');
    let { sheet } = t.sheets.get(t.campaign.id, t.sam.id);
    assert.equal(sheet.inventory.find((g) => /Burning/.test(g.name)).qty, 1);

    // Fireball (3rd) is above a 1st-level wizard: an Int check against DC 13 first, rolled on the server; used up either way.
    page.click(inv('Read Spell Scroll (Fireball)'));
    await page.waitFor(() => /Check: \d+ against DC 13/.test(page.text('#gear-status')), { what: 'the check' });
    ({ sheet } = t.sheets.get(t.campaign.id, t.sam.id));
    assert.ok(!sheet.inventory.some((g) => /Fireball/.test(g.name)));
  });
});

test('sheet spells: Magic Missile rolls every dart; Scorching Ray rolls each ray to hit, spending the slot once', async () => {
  await withPage(sheetPage(), async (page) => {
    page.click('[data-tab=sheet]');
    page.type(byLabel(page, 'Intelligence score'), '16');
    page.type(byLabel(page, 'Class'), 'Wizard');
    page.type(byLabel(page, 'Level'), '5');
    const rolls = () => page.requests.filter((r) => r.path.endsWith('/roll'));
    const casts = () => page.requests.filter((r) => r.path.endsWith('/sheet/spells/cast'));

    // Magic Missile at 2nd level: four darts, 1d4+1 each, rolled together.
    let card = await add(page, 'Magic Missile');
    page.type(card.querySelector('[aria-label="Magic Missile slot level"]'), '2');
    page.click(card.querySelector('[aria-label="Roll Magic Missile damage"]'));
    await page.settle();
    assert.equal(rolls().at(-1).body.notation, '4d4+4');
    assert.match(rolls().at(-1).body.label, /4 darts, 1d4\+1 each/);

    // Scorching Ray: three rays, each its own attack; the slot is spent on the first.
    card = await add(page, 'Scorching Ray');
    const before = casts().length;
    for (let i = 1; i <= 3; i++) {
      page.click(card.querySelector('[aria-label="Roll Scorching Ray to hit"]'));
      await page.settle();
      assert.match(rolls().at(-1).body.label, new RegExp(`ray ${i} of 3`));
      assert.equal(rolls().at(-1).body.notation, '1d20+6');
    }
    assert.equal(casts().length, before + 1);
    assert.ok(card.querySelector('.shots-left').hidden);
  });
});

test('sheet spells: a costly component is checked in the Inventory (asked when missing) and used up when the spell consumes it', async () => {
  await withPage(sheetPage({
    before: async (t) => {
      t.sheets.save(t.campaign.id, t.sam.id, {
        ...emptySheet({ name: 'Brother Aldo' }), classes: [{ name: 'Cleric', level: 5 }], abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 16, cha: 10 },
        inventory: [{ name: 'Diamond (300 gp)', kind: 'gear', qty: 1 }],
        spells: [{ id: 'rv', name: 'Revivify', level: 3, prepared: true, material: 'Diamonds worth 300gp, which the spell consumes.', attack: '' }],
      });
    },
  }), async (page, t) => {
    page.click('[data-tab=sheet]');
    const card = (name) => page.$$('#sheet .spell').find((c) => c.querySelector('strong').textContent === name);
    page.click(card('Revivify').querySelector('[aria-label="Cast Revivify"]'));
    await page.waitFor(() => /used up Diamond \(300 gp\)/.test(page.text('#sheet-status')), { what: 'the diamond used up' });
    assert.equal(t.sheets.get(t.campaign.id, t.sam.id).sheet.inventory.length, 0);
    assert.equal(page.dialogs.length, 0);

    // No diamond left: asked first; saying no casts nothing.
    page.answers.confirm = [false];
    const casts = page.requests.filter((r) => r.path.endsWith('/sheet/spells/cast')).length;
    page.click(card('Revivify').querySelector('[aria-label="Cast Revivify"]'));
    await page.settle();
    assert.match(page.dialogs.at(-1).message, /nothing like it in your Inventory/);
    assert.equal(page.requests.filter((r) => r.path.endsWith('/sheet/spells/cast')).length, casts);
  });
});

test('sheet spells: what runs out on the campaign clock shows in the header with the time it ends', async () => {
  await withPage(sheetPage({
    before: async (t) => {
      t.sheets.save(t.campaign.id, t.sam.id, {
        ...emptySheet({ name: 'Lyra' }), classes: [{ name: 'Wizard', level: 5 }], concentration: 'Fly',
        timers: [{ kind: 'concentration', name: 'Fly', ends: 8 * 60 + 10 }, { kind: 'spell', name: 'Mage Armor', ends: 16 * 60 }],
      }, { timers: true });
    },
  }), async (page) => {
    page.click('[data-tab=sheet]');
    const chips = page.text('#sheet .sh-conditions');
    assert.match(chips, /Concentrating: Fly \(until Day 1, 08:10\)/);
    assert.match(chips, /Mage Armor \(until Day 1, 16:00\)/);
  });
});
