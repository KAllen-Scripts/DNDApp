/**
 * Badges on tokens (SPEC §6.13): a campaign module's field marked `badge` shows on the token it's kept on
 * ("Morale 3", "Marked"), to whoever may see that field. The server decides which ones each viewer gets
 * (`GET …/maps/:mid/badges`); they're fetched when a map is shown, when a module's fields change, and when
 * the tokens this viewer sees change.
 */
import { api } from '../page/api.js';
import { h } from '../page/dom.js';
import { onModuleData } from '../campaign/modules.js';
import { base, state } from './state.js';

let badges = {}; // { token id: [{ module, field, label, text }] }
let forMap = null;
let seen = '';
let asked = 0;
let redraw = () => {};

/** Fetch the badges for the map on screen (call when it's shown or its tokens change). */
export async function loadBadges() {
  const map = state.current;
  const ids = map ? map.tokens.map((t) => t.id).join(',') : '';
  if (!map) { badges = {}; forMap = null; seen = ''; return; }
  if (forMap === map.id && seen === ids) return;
  forMap = map.id;
  seen = ids;
  await fetchBadges();
}

async function fetchBadges() {
  const map = state.current;
  if (!map) return;
  const n = ++asked;
  try {
    const got = await api('GET', `${base()}/${map.id}/badges`);
    if (n !== asked || state.current?.id !== map.id) return;
    badges = got.badges ?? {};
    redraw();
  } catch { /* no badges this time */ }
}

/** The renderer to call when badges arrive (map.js renderTokens). */
export function onBadges(fn) {
  redraw = fn;
}

/** A token's badges in words, for its tooltip ([] for none). */
export const badgeWords = (t) => (forMap === state.current?.id ? badges[t.id] ?? [] : []).map((b) => b.text);

/** A token's badges, as an element (or null). */
export function tokenBadges(t) {
  const list = forMap === state.current?.id ? badges[t.id] : null;
  if (!list?.length) return null;
  return h('span', { class: 'token-badges', 'aria-hidden': 'true' },
    ...list.slice(0, 2).map((b) => h('span', { class: 'token-badge' }, b.text)),
    list.length > 2 ? h('span', { class: 'token-badge more' }, `+${list.length - 2}`) : null);
}

// A module's fields changed, or a module was switched on or off: fetch them again.
onModuleData(() => { if (state.current) fetchBadges(); });
