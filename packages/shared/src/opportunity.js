/**
 * Opportunity attacks (the gaps list, 2026-11-30: "a prompt when a token leaves an enemy's reach"). In a fight,
 * a creature that moves out of a hostile creature's reach gives that creature the chance to use its reaction on
 * one melee attack. The server works out who could (`provokedBy`, after each move) and keeps them on the fight
 * (`combat.provoked`, map.js normalizeCombat) for the turn they happened in; the page offers each the attack
 * (its reaction) or "Let it go". Nothing is rolled by itself: the table decides.
 *
 * Who could: on the other side (the party, or the enemies: an NPC is neither), in the fight, not incapacitated,
 * stunned, paralyzed, petrified, unconscious, blinded or down, with its reaction unused, and the mover was within
 * its reach (5 ft, or more for a reach weapon or a stat block's "reach 10 ft.") somewhere along the move and then
 * outside it. Not when the mover took the Disengage action (the timed effect), is invisible, or has Flyby.
 */
import { PLAYER_KINDS, squarePx } from './map.js';
import { tokenGap } from './attacks.js';

/** Conditions that stop a creature taking an opportunity attack (it can't react, or can't see). */
export const NO_REACTION = ['incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious', 'blinded'];

/** How many prompts a fight keeps at once. */
export const MAX_PROVOKED = 20;

const sideOf = (t) => (PLAYER_KINDS.includes(t?.kind) ? 'party' : t?.kind === 'enemy' ? 'enemy' : null);

/** A stat block's longest melee reach in feet ("reach 10 ft."); 5 when it says none. */
export function creatureReach(text) {
  let reach = 5;
  for (const m of String(text ?? '').matchAll(/\breach\s+(\d+)\s*(?:ft|feet)/gi)) reach = Math.max(reach, Number(m[1]));
  return Math.min(reach, 30);
}

/** Points every `step` pixels from a to b (b included, a not). */
function along(a, b, step) {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
  return Array.from({ length: n }, (_, i) => ({ x: a.x + ((b.x - a.x) * (i + 1)) / n, y: a.y + ((b.y - a.y) * (i + 1)) / n }));
}

/** Does a move along `route` (image pixels; the first point is where it was) take `mover` out of `by`'s reach (feet)? */
export function leavesReach(map, mover, by, route, reach) {
  const up = Math.abs((mover.elevation ?? 0) - (by.elevation ?? 0));
  const near = (p) => Math.max(tokenGap(map, { ...mover, x: p.x, y: p.y }, by), up) <= reach;
  let inside = near(route[0]);
  const step = squarePx(map) / 4;
  for (let i = 1; i < route.length; i++) {
    for (const p of along(route[i - 1], route[i], step)) {
      if (near(p)) inside = true;
      else if (inside) return true;
    }
  }
  return false;
}

/**
 * Who a move gives an opportunity attack (token ids), in turn order. `map` is the map before the move (its
 * fight, timed effects and tokens); `route` the move's points; `reachOf(token)` its reach in feet.
 */
export function provokedBy(map, mover, route, { reachOf = (t) => creatureReach(t.stats?.text) } = {}) {
  const c = map.combat;
  const side = sideOf(mover);
  if (!c?.turn || !side || route.length < 2 || !c.entries.some((e) => e.id === mover.id)) return [];
  if ((mover.conditions ?? []).includes('invisible')) return [];
  if ((map.timed ?? []).some((x) => x.on === mover.id && /^disengage\b/i.test(x.name))) return [];
  if (/\bflyby\b/i.test(mover.stats?.text ?? '')) return [];
  const out = [];
  for (const e of c.entries) {
    if (e.id === mover.id || (e.used ?? []).includes('reaction')) continue;
    const t = map.tokens.find((x) => x.id === e.id);
    const theirs = sideOf(t);
    if (!t || !theirs || theirs === side) continue;
    if (NO_REACTION.some((k) => (t.conditions ?? []).includes(k)) || (t.hp?.current != null && t.hp.current <= 0)) continue;
    if (leavesReach(map, mover, t, route, reachOf(t))) out.push(t.id);
  }
  return out;
}
