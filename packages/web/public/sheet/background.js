/**
 * Backgrounds on the sheet: the names the Background box suggests (the books'
 * for the campaign's edition and the DM's own, campaign settings), and picking
 * one in the builder's Background step (creation-help.js) applies it to the
 * sheet (shared/backgrounds.js `applyBackground`): skills ticked, its feature
 * or feat in Features & traits, tools and languages, Equipment and gold only
 * where they're empty. Picking another takes the old one back off. Typing in
 * the sheet's Background box only names it (owner 2026-12-02: the builder's
 * is the one place it's applied).
 */
import { applyBackground, backgroundsFor, findBackground, removeBackground } from '/shared/backgrounds.js';

// What was last applied, kept across redraws of the sheet: { name, changes, notes, before, ticked, gold }.
let applied = null;

const editionOf = (state) => state.settings?.edition || state.edition || '2014';
const customOf = (state) => state.settings?.backgrounds ?? [];

/** The names the Background box suggests. */
export const backgroundNames = (state) => backgroundsFor(editionOf(state), customOf(state)).map((b) => b.name);

/** The background typed on the sheet, if the books or the DM know it. */
export const sheetBackground = (state) => findBackground(state.sheet?.background, { edition: editionOf(state), custom: customOf(state) });

/** A new sheet was loaded (another character, or another campaign): forget the last Undo. */
export function forgetApplied() {
  applied = null;
}

/** Apply a background to the sheet now (picked in the builder's Background step). */
export function pickBackground({ state, changed, redraw }, b) {
  const old = sheetBackground(state); // typed in the box, it's already the new one: nothing to take off
  if (old && old.name !== b.name) takeOff(state, old);
  const before = structuredClone(state.sheet);
  state.sheet.background = b.name;
  const res = applyBackground(state.sheet, b);
  const ticked = (b.skills ?? []).filter((k) => !before.skills?.[k]);
  const gold = res.sheet.coins?.gp !== before.coins?.gp;
  applied = { name: b.name, changes: res.changes, notes: res.notes, before: res.changes.length ? before : null, ticked, gold };
  if (res.changes.length) Object.assign(state.sheet, res.sheet);
  redraw();
  changed();
}

// Take a background back off the sheet (what it filled in that's still as it wrote it).
function takeOff(state, b) {
  if (!b) return;
  const mine = applied?.name === b.name ? applied : {};
  const out = removeBackground(state.sheet, b, { ticked: mine.ticked ?? [], gold: !!mine.gold });
  for (const k of Object.keys(state.sheet)) delete state.sheet[k];
  Object.assign(state.sheet, out);
  applied = null;
}

/** Clear the background (the Help panel's Clear): its name and what it filled in go. */
export function clearBackground({ state, changed, redraw }) {
  takeOff(state, sheetBackground(state));
  state.sheet.background = '';
  redraw();
  changed();
}
