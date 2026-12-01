/**
 * Start and end of turn in a fight (gap 4, 2026-11-30): what happens on a creature's turn, and effects that
 * last "until the start of your next turn" or "until the end of its next turn". SPEC docs/spec/map-combat.md
 * "Start and end of turn".
 *
 * Two kinds of thing act on a turn:
 * - Spells in play (`m.spells`) whose text says so (spell-effects.js spellTurns): the save again at the end of
 *   each of its turns (Hold Person), damage on each of its turns (Phantasmal Killer). They act on each creature
 *   under the spell, on that creature's turn.
 * - Timed effects (`m.timed`, normalized in map.js normalizeTimed): something on one token that ends at the
 *   start or end of someone's turn (Dodge, Shield, Sap, Vex), can be saved off on its own turns, and can do
 *   damage on them (burning, Acid Arrow's second hit).
 *
 * This file works out what's due at a moment (the start or end of a token's turn) and ends what has run out;
 * the server rolls the saves and the damage (routes/turns.js), because those need sheets and stat blocks.
 */

/** Ready-made timed effects, for the turn order's form. `self`: it goes on the creature whose turns time it. */
export const TIMED_PRESETS = {
  dodge: { name: 'Dodge', note: 'Attacks against it have disadvantage (if it can see the attacker); advantage on Dexterity saves.', until: 'start', self: true },
  shield: { name: 'Shield', note: '+5 AC, and no damage from Magic Missile.', until: 'start', self: true },
  reckless: { name: 'Reckless Attack', note: 'Attacks against it have advantage.', until: 'start', self: true },
  disengage: { name: 'Disengage', note: 'Its movement doesn’t provoke opportunity attacks this turn.', until: 'end', self: true, thisTurn: true },
  vex: { name: 'Vex', note: 'Advantage on the next attack against it by whoever vexed it.', until: 'end' },
  sap: { name: 'Sap', note: 'Disadvantage on its next attack roll.', until: 'start' },
  slow: { name: 'Slow (mastery)', note: 'Speed 10 feet lower.', until: 'start' },
  stunned: { name: 'Stunning Strike', note: '', condition: 'stunned', until: 'start' },
  burning: { name: 'Burning', note: 'An action (a DC 10 Dexterity check) puts it out.', damage: { at: 'start', dice: '1d4', type: 'fire' } },
  held: { name: 'Held', note: 'Saves again at the end of each of its turns.', save: { at: 'end', ability: 'wis', dc: 13 } },
};

/**
 * How many moments to wait: "until the end of your next turn" made on your own turn skips this turn's end;
 * "until the start of your next turn" is always the next start. `turns`: of that creature's turns (1 for
 * "next turn"; 10 for a minute).
 */
export function untilLeft({ at, of, turns = 1, thisTurn = false }, combat) {
  const n = Math.max(1, Math.trunc(Number(turns) || 1));
  if (thisTurn) return n;
  return at === 'end' && combat?.turn != null && combat.turn === of ? n + 1 : n;
}

/** Whether a token's condition is still given by something else: another timed effect, or a spell in play. */
function stillGiven(m, tokenId, condition, exceptId) {
  return (m.timed ?? []).some((x) => x.id !== exceptId && x.on === tokenId && x.condition === condition)
    || (m.spells ?? []).some((sp) => (sp.affected ?? []).some((a) => a.id === tokenId && a.conditions.includes(condition)));
}

/** Put a timed effect on (changed in place): its condition goes on the token. */
export function addTimed(m, effect) {
  m.timed = [...(m.timed ?? []), effect];
  const token = m.tokens.find((t) => t.id === effect.on);
  if (token && effect.condition && !token.conditions.includes(effect.condition)) token.conditions = [...token.conditions, effect.condition];
  return effect;
}

/** End a timed effect (changed in place): its condition comes off unless something else still gives it. Returns it, or null. */
export function endTimed(m, id) {
  const x = (m.timed ?? []).find((e) => e.id === id);
  if (!x) return null;
  m.timed = m.timed.filter((e) => e.id !== id);
  const token = m.tokens.find((t) => t.id === x.on);
  if (token && x.condition && !stillGiven(m, x.on, x.condition, x.id)) token.conditions = token.conditions.filter((c) => c !== x.condition);
  return x;
}

/** A fight ended: every timed effect goes with it. Returns the ended ones. */
export function endAllTimed(m) {
  return [...(m.timed ?? [])].map((x) => endTimed(m, x.id)).filter(Boolean);
}

/**
 * The start or end of a token's turn: what's due for the server to roll (saves and damage, on that token), and
 * timed effects that run out then (ended here, in place, after what's due was taken). A timed effect that does
 * its damage once (Acid Arrow) ends after it.
 * Returns { saves: [{ token, ability, dc, spell? | timed? , name }], damage: [{ token, dice, type, save, dc,
 * name, spell? | timed? }], ended: [timed effects] }.
 */
export function turnMoment(m, at, tokenId) {
  const saves = [];
  const damage = [];
  if (!tokenId) return { saves, damage, ended: [] };
  for (const sp of m.spells ?? []) {
    if (!(sp.affected ?? []).some((a) => a.id === tokenId)) continue;
    if (sp.ongoing?.at === at) damage.push({ token: tokenId, dice: sp.ongoing.dice, type: sp.ongoing.type, save: sp.ongoing.save, dc: sp.ongoing.dc ?? sp.dc, name: sp.name, spell: sp.id });
    if (sp.repeat?.at === at && sp.dc != null && (sp.repeat.ability || sp.save)) saves.push({ token: tokenId, ability: sp.repeat.ability || sp.save, dc: sp.dc, name: sp.name, spell: sp.id });
  }
  for (const x of m.timed ?? []) {
    if (x.on !== tokenId) continue;
    if (x.damage?.at === at) damage.push({ token: tokenId, dice: x.damage.dice, type: x.damage.type, save: x.damage.save, dc: x.damage.dc ?? null, name: x.name, timed: x.id, once: x.damage.once });
    if (x.save?.at === at) saves.push({ token: tokenId, ability: x.save.ability, dc: x.save.dc, name: x.name, timed: x.id });
  }
  return { saves, damage, ended: [] };
}

/**
 * Count down the timed effects timed by this moment (the start or end of `tokenId`'s turn), ending the ones
 * that reach it. Effects timed by a token that isn't in the fight count down when a round starts instead
 * (roundUp). Returns the ended ones.
 */
export function countDown(m, at, tokenId, { roundUp = false } = {}) {
  const inFight = new Set((m.combat?.entries ?? []).map((e) => e.id));
  const ended = [];
  for (const x of [...(m.timed ?? [])]) {
    if (!x.until) continue;
    const mine = x.until.of ? inFight.has(x.until.of) && x.until.of === tokenId && x.until.at === at : false;
    const byRound = roundUp && at === 'start' && (!x.until.of || !inFight.has(x.until.of));
    if (!mine && !byRound) continue;
    x.until.left -= 1;
    if (x.until.left <= 0) ended.push(endTimed(m, x.id));
  }
  return ended.filter(Boolean);
}

/** Words for how long it lasts: "until the end of Mira's next turn". */
export function untilText(x, nameOf = () => 'someone') {
  if (!x.until) return x.save ? 'until it saves' : 'until ended';
  if (!x.until.of && !x.until.unseen) return x.until.left > 1 ? `${x.until.left} rounds` : 'until the next round';
  const who = x.until.unseen ? 'someone’s' : x.until.of === x.on ? 'its' : `${nameOf(x.until.of)}’s`;
  const turns = x.until.left > 1 && x.until.at === 'start' ? ` (${x.until.left} turns)` : '';
  return `until the ${x.until.at} of ${who} next turn${turns}`;
}

/**
 * Timed effects as one viewer may see them: the DM all; a player those on tokens they get (visible or their
 * own), with whose turn times it only when they can see that token too.
 */
export function timedFor(list, { dm, visible, own }) {
  if (dm) return list ?? [];
  const sees = (id) => visible.has(id) || own.has(id);
  return (list ?? []).filter((x) => sees(x.on)).map((x) => ({
    ...x,
    by: sees(x.by) ? x.by : null,
    until: x.until && (x.until.of && !sees(x.until.of) ? { ...x.until, of: null, unseen: true } : x.until),
  }));
}
