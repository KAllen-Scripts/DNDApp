/**
 * Dropping to 0 hit points and dying (PHB 2014 and 2024 read the same here): what the sheet's Damage
 * button, map attacks and the death save roll all use, so a character goes down, fails saves and dies
 * the same way wherever the damage comes from.
 *
 * - At 0 hit points a character is unconscious (and falls prone).
 * - Damage while at 0 is a failed death save; a critical hit is two.
 * - Massive damage: damage left over after dropping to 0 (or taken while at 0) that is at least the
 *   hit point maximum kills outright.
 * - A death save: 10 or more is a success, under 10 a failure; a natural 1 is two failures; a natural 20
 *   brings the character back up with 1 hit point. Three successes: stable. Three failures: dead.
 * - Any healing brings them back up and clears the saves (conditions.js changeHp).
 *
 * The DM can switch each part off in the campaign settings (`dying`), and the pips stay editable by hand,
 * so a table's own ruling always wins.
 */

/**
 * The campaign's switches. on: damage at 0 ticks failed saves, the death save roll ticks the pips, and
 * going down puts on unconscious and prone. massive: massive damage kills. skip: monsters and NPCs at 0
 * hit points are passed over in the turn order.
 */
export const DYING_PARTS = {
  on: 'Damage at 0 hit points is a failed death save (a critical hit, two), and death save rolls tick the boxes',
  massive: 'Massive damage kills outright (what’s left after dropping to 0 is at least the hit point maximum)',
  skip: 'Monsters and NPCs at 0 hit points drop out of the turn order',
};
export const DEFAULT_DYING = Object.freeze({ on: true, massive: true, skip: true });
export const normalizeDying = (d = {}) => Object.fromEntries(Object.keys(DYING_PARTS).map((k) => [k, typeof d?.[k] === 'boolean' ? d[k] : DEFAULT_DYING[k]]));

const saves = (s = {}) => ({
  successes: Math.max(0, Math.min(3, Math.trunc(Number(s?.successes) || 0))),
  failures: Math.max(0, Math.min(3, Math.trunc(Number(s?.failures) || 0))),
});

/** Where a character at 0 hit points stands: 'up' (above 0), 'dying', 'stable' or 'dead'. */
export function dyingState(current, deathSaves) {
  const s = saves(deathSaves);
  if (s.failures >= 3) return 'dead';
  if (current == null || current > 0) return 'up';
  return s.successes >= 3 ? 'stable' : 'dying';
}

/**
 * Damage on a character with a sheet: temporary hit points first, then hit points (not below 0), then
 * the dying rules.
 * @param {{ current: number, temp?: number|null, max?: number|null, death_saves?: object }} hp
 * @param {number} amount
 * @param {{ crit?: boolean, rules?: object }} opts rules: the campaign's `dying` settings
 * @returns {{ current, temp, death_saves, down: boolean, failed: number, dead: boolean, massive: boolean }}
 *   down: dropped to 0 now; failed: failed saves this damage added; dead: died now; massive: from massive damage.
 */
export function damageCharacter({ current, temp = 0, max = null, death_saves = {} }, amount, { crit = false, rules = DEFAULT_DYING } = {}) {
  const r = normalizeDying(rules);
  const n = Math.max(0, Math.trunc(Number(amount) || 0));
  const now = Number(current) || 0;
  const fromTemp = Math.min(temp ?? 0, n);
  const rest = n - fromTemp;
  const ds = saves(death_saves);
  const out = { current: Math.max(0, now - rest), temp: (temp ?? 0) - fromTemp, death_saves: ds, down: false, failed: 0, dead: false, massive: false };
  if (!rest || ds.failures >= 3) return out;
  const big = r.massive && max > 0;
  if (now > 0) {
    out.down = out.current === 0;
    if (out.down && big && rest - now >= max) Object.assign(out, { dead: true, massive: true, death_saves: { successes: 0, failures: 3 } });
    return out;
  }
  // Already at 0.
  if (big && rest >= max) return Object.assign(out, { dead: true, massive: true, death_saves: { successes: 0, failures: 3 } });
  if (!r.on) return out;
  const failed = Math.min(crit ? 2 : 1, 3 - ds.failures);
  // A stable character hit again starts dying again: the saves start over.
  const successes = ds.successes >= 3 ? 0 : ds.successes;
  out.death_saves = { successes, failures: ds.failures + failed };
  out.failed = failed;
  out.dead = out.death_saves.failures >= 3;
  return out;
}

/**
 * A death save rolled: `natural` the d20 kept, `total` with any bonus.
 * @returns {{ death_saves, result: 'success'|'failure'|'stable'|'dead'|'up', regain: number }} regain: hit points
 *   back (1 on a natural 20, the saves cleared)
 */
export function rollDeathSave(deathSaves, natural, total = natural) {
  const ds = saves(deathSaves);
  if (natural === 20) return { death_saves: { successes: 0, failures: 0 }, result: 'up', regain: 1 };
  if (natural === 1 || total < 10) {
    const failures = Math.min(3, ds.failures + (natural === 1 ? 2 : 1));
    return { death_saves: { ...ds, failures }, result: failures >= 3 ? 'dead' : 'failure', regain: 0 };
  }
  const successes = Math.min(3, ds.successes + 1);
  return { death_saves: { ...ds, successes }, result: successes >= 3 ? 'stable' : 'success', regain: 0 };
}

/** What a death save did, in words. */
export const DEATH_SAVE_WORDS = {
  success: 'a success',
  failure: 'a failure',
  stable: 'a third success: stable',
  dead: 'a third failure: dead',
  up: 'a natural 20: back up with 1 hit point',
};

/**
 * A character's conditions as their hit points move: dropping to 0 puts on unconscious and prone; coming
 * back up above 0 takes unconscious off (they stay prone until they stand up). `on` false: unchanged.
 */
export function conditionsAtHp(conditions = [], before, after, on = true) {
  const list = [...conditions];
  if (!on || before == null || after == null) return list;
  if (before > 0 && after <= 0) {
    for (const c of ['unconscious', 'prone']) if (!list.includes(c)) list.push(c);
    return list;
  }
  if (before <= 0 && after > 0) return list.filter((c) => c !== 'unconscious');
  return list;
}

/**
 * Whether a token is out of the turn order: a monster, NPC or companion at 0 hit points (a player character
 * at 0 still has turns, for death saves).
 */
export const outOfFight = (token) => !!token && token.kind !== 'pc' && token.hp?.current != null && token.hp.current <= 0;
