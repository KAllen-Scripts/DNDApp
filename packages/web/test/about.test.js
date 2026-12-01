/**
 * About the app (page/about.js, page/about-guide.js): every feature, a line each, with examples.
 *
 * The first tests are cheap checks that the guide keeps up with the app (owner, 2026-11-30: "This must update any
 * time we add or change features"): a tab, a ⚙ menu or admin button, a wiki view, a catalogue module or a
 * docs/spec area that the guide doesn't name fails here. Fix it by adding a line to page/about-guide.js.
 * They also hold the guide to short lines (the owner: "No big blocks of text").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GUIDE, WHO } from '../public/page/about-guide.js';
import { CATALOGUE } from '../../shared/src/module-catalogue.js';
import { withPage, addAccount } from './helpers.js';
import { pageCss, cssFile } from './css.js';

const read = (rel) => fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const html = read('../public/index.html');
const textOf = (sections) => sections.flatMap((s) => [s.title, s.intro, ...s.items.flatMap((i) => [i.name, i.what, i.example ?? ''])]).join(' \n ').toLowerCase();
const all = textOf(GUIDE);
const section = (id) => GUIDE.find((s) => s.id === id);
const missing = (names, text = all) => [...new Set(names)].filter((n) => !text.includes(n.toLowerCase()));

test('about: every tab of the page is in the guide', () => {
  const tabs = [...html.matchAll(/data-tab="[^"]+"[^>]*>.*?data-label="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(tabs.length >= 8, 'found the tabs');
  assert.deepEqual(missing(tabs), [], 'add these tabs to page/about-guide.js');
});

test('about: every button in the ⚙ menu and along the admin screen\'s top is in the guide', () => {
  const block = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
  const labels = (part) => [...part.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1].trim()).filter(Boolean);
  const menu = labels(block('<div id="account-menu"', '</div>'));
  const admin = labels(block('<div id="admin-view"', '</header>'));
  assert.ok(menu.includes('Modules') && admin.includes('Module requests'), 'found the buttons');
  assert.deepEqual(missing([...menu, ...admin]), [], 'add these buttons to page/about-guide.js');
});

test('about: every view of the wiki is in its section', () => {
  const space = read('../public/wiki/space.js');
  const views = [...space.matchAll(/item\([^,]+,\s*'[^']*',\s*(?:state\.dm \? )?'([^']+)'(?:\s*:\s*'([^']+)')?/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean);
  const panels = [...read('../public/wiki/panels.js').matchAll(/label: '([^']+)'/g)].map((m) => m[1]);
  assert.ok(views.includes('Timeline') && views.includes('Boards'), 'found the views');
  assert.deepEqual(missing(views, textOf([section('wiki')])), [], 'add these wiki views to the wiki section');
  assert.deepEqual(missing(panels), [], 'add these to page/about-guide.js');
});

test('about: every module in the catalogue is in the house rules section', () => {
  const names = CATALOGUE.map((c) => c.module.name);
  assert.ok(names.length >= 10);
  assert.deepEqual(missing(names, textOf([section('modules')])), [], 'add these modules to the modules section');
});

test('about: every feature area in docs/spec has a section', () => {
  const areas = fs.readdirSync(fileURLToPath(new URL('../../../docs/spec/', import.meta.url))).filter((f) => f.endsWith('.md'));
  const covered = GUIDE.flatMap((s) => s.spec);
  assert.deepEqual(areas.filter((a) => !covered.includes(a)), [], 'add a section (or a spec: entry) for these docs/spec files');
  assert.deepEqual(covered.filter((a) => !areas.includes(a)), [], 'these spec: entries name no docs/spec file');
});

test('about: short lines, every section in order with an id, an icon and who it\'s for', () => {
  const ids = GUIDE.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, 'section ids are unique');
  for (const s of GUIDE) {
    assert.ok(s.icon && s.title && s.intro, `${s.id} has an icon, a title and an intro`);
    assert.ok(WHO.includes(s.who), `${s.id}: who is one of ${WHO.join(', ')}`);
    assert.ok(s.intro.length <= 120, `${s.id}: the intro is one short line`);
    assert.ok(s.items.length >= 1 && s.items.length <= 18, `${s.id}: 1 to 18 lines (split a bigger section)`);
    for (const i of s.items) {
      assert.ok(i.name && i.what, `${s.id}: every line has a name and what it does`);
      assert.ok(i.name.length <= 32, `${s.id} / ${i.name}: a short name`);
      assert.ok(i.what.length <= 200, `${s.id} / ${i.name}: what it does in under 200 characters (${i.what.length})`);
      assert.ok(!i.example || i.example.length <= 140, `${s.id} / ${i.name}: the example is one line (${i.example?.length})`);
    }
  }
});

test('about: anyone opens it from the ⚙ menu: an index, sections, For and Find', async () => {
  await withPage({
    before: async (t) => ({ pat: await addAccount(t, 'Pat', { role: 'player', character: 'Pip' }) }),
    page: (t, { pat }) => ({ as: pat }),
  }, async (page) => {
    page.click('#about-open');
    const dialog = page.$('#about-dialog');
    assert.equal(dialog.open, true);
    assert.equal(dialog.querySelectorAll('.about-index a').length, GUIDE.length, 'the index lists every section');
    assert.equal(dialog.querySelectorAll('.about-section').length, GUIDE.length);
    assert.ok(dialog.querySelectorAll('.about-example').length > 50, 'lines come with examples');
    const shown = () => [...dialog.querySelectorAll('.about-section')].filter((s) => !s.hidden).map((s) => s.id);

    // For: the DM's shows the DM's sections and everyone's, not the players' or the admin's.
    page.click(dialog.querySelector('.about-chip[data-who="The DM"]'));
    assert.ok(shown().includes('about-fog') && shown().includes('about-dice'));
    assert.ok(!shown().includes('about-sheet') && !shown().includes('about-admin'));

    // Find narrows to the lines with every word typed.
    page.click(dialog.querySelector('.about-chip[data-who=""]'));
    page.type('.about-find', 'hero points');
    assert.deepEqual(shown(), ['about-modules']);
    assert.ok(dialog.querySelector('.about-index a[data-section="about-sheet"]').parentElement.hidden, 'the index follows');
    page.type('.about-find', 'zzzz');
    assert.equal(shown().length, 0);
    assert.equal(dialog.querySelector('.about-none').hidden, false, 'says nothing matches');
    page.type('.about-find', '');
    assert.equal(shown().length, GUIDE.length);

    page.click('.about-close');
    assert.equal(dialog.open, false);
  });
});

test('about: the admin screen has it too', async () => {
  await withPage({ page: (t) => ({ as: { token: t.dmToken } }) }, async (page) => {
    page.click('#admin-about-open');
    assert.equal(page.$('#about-dialog').open, true);
    assert.match(page.text('#about-admin'), /Module requests/);
  });
});

/** The page's top-level CSS rules (outside @media), in the order applied: [{ selectors, body }]. */
function topLevelRules(css) {
  let flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // Take out @media/@supports blocks (one level of nesting).
  flat = flat.replace(/@[a-z-]+[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  return [...flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].split(',').map((x) => x.trim()), body: m[2] }));
}
/** [ids, classes and attributes, tags] of a simple compound selector. */
const specificity = (sel) => [(sel.match(/#/g) ?? []).length, (sel.match(/\.|\[|:(?!:)/g) ?? []).length, /^[a-z]/.test(sel) ? 1 : 0];
const outranks = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

test('regression: the About dialog is a large panel, not squeezed into .map-dialog\'s 32rem strip', () => {
  // Owner, 2026-12-01: on a 2560px screen the guide was ~500px wide (map/map.css's .map-dialog width won, being
  // linked later), the index took half of it and the text wrapped a word a line.
  const dialogSelector = /^(dialog)?(\.map-dialog|\.about-dialog)(\[open\])?$/;
  let winner = null;
  topLevelRules(pageCss()).forEach((rule, order) => {
    const width = rule.body.match(/(?:^|;)\s*width\s*:\s*([^;]+)/);
    if (!width) return;
    for (const sel of rule.selectors.filter((x) => dialogSelector.test(x))) {
      const spec = specificity(sel);
      if (!winner || outranks(spec, winner.spec) >= 0) winner = { sel, spec, value: width[1].trim(), order };
    }
  });
  assert.ok(winner, 'found the dialog\'s width rules');
  assert.match(winner.sel, /about-dialog/, `the About dialog's own width wins (won: ${winner.sel})`);
  assert.match(winner.value, /100vw/, 'it follows the window, nearly full width');

  const css = cssFile('page/about.css');
  const body = topLevelRules(css).find((r) => r.selectors.includes('.about-body'))?.body ?? '';
  const indexWidth = Number(body.match(/grid-template-columns:\s*([\d.]+)rem/)?.[1]);
  assert.ok(indexWidth > 0 && indexWidth <= 16, 'the index is a narrow fixed column');
  const item = topLevelRules(css).find((r) => r.selectors.includes('.about-item'))?.body ?? '';
  assert.doesNotMatch(item, /grid-template-columns/, 'a feature reads top to bottom (name, text, example under it), not in squeezed side columns');
});
