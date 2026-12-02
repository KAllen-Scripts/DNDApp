/**
 * Senses on the map (the gaps list, 2026-11-30): blindsight, tremorsense and truesight, and See Invisibility.
 * A token's senses are its own (`senses`, set in the token dialog: a Blind Fighting style, a homebrew) or its
 * stat block's "Senses" line, whichever reaches further, in the map's unit.
 *
 * What they do (SPEC docs/spec/maps.md "Senses"):
 * - In the dark (fog `dark` with line of sight), blindsight and truesight see out to their range like
 *   darkvision does (map-sight.js sightOf).
 * - An invisible creature (the condition) that isn't one of the party is hidden from a player unless one of
 *   their own tokens perceives it (`perceives`): truesight or blindsight in range, tremorsense in range with both
 *   on the ground, or See Invisibility on it (a spell in play it cast, or a timed effect of that name). The party
 *   always see each other (a ghostly token), as they know where their friends are.
 * - Tremorsense also finds a creature on the ground in range that's out of sight (round a corner, in the dark).
 * - Attacking an invisible creature you perceive has no disadvantage for it (attacks.js attackSituation).
 */

export const SENSES = ['blindsight', 'tremorsense', 'truesight'];

/** A stat block's senses: "Senses blindsight 30 ft., tremorsense 60 ft." → { blindsight: 30, tremorsense: 60, truesight: 0 }. */
export function sensesFromText(text) {
  const out = { blindsight: 0, tremorsense: 0, truesight: 0 };
  for (const s of SENSES) {
    const m = new RegExp(`\\b${s}\\s+(\\d+)\\s*(?:ft|feet)`, 'i').exec(String(text ?? ''));
    if (m) out[s] = Math.min(10_000, Number(m[1]));
  }
  return out;
}

/** A token's senses: its own, or its stat block's, whichever is further. */
export function tokenSenses(t) {
  const fromText = sensesFromText(t?.stats?.text);
  return Object.fromEntries(SENSES.map((s) => [s, Math.max(t?.senses?.[s] ?? 0, fromText[s])]));
}

/** Normalised `senses` on a token (map unit), or null when it has none. */
export function normalizeSenses(s) {
  if (!s || typeof s !== 'object') return null;
  const out = Object.fromEntries(SENSES.map((k) => [k, Math.max(0, Math.min(10_000, Math.round(Number(s[k]) || 0)))]));
  return SENSES.some((k) => out[k] > 0) ? out : null;
}

/** Has this token See Invisibility going: a spell in play it cast or is under, or a timed effect of that name on it? */
export function seesInvisibility(map, t) {
  const named = (n) => /^see invisibility\b/i.test(String(n ?? ''));
  return (map.spells ?? []).some((sp) => named(sp.name) && (sp.caster === t.id || (sp.affected ?? []).some((a) => a.id === t.id)))
    || (map.timed ?? []).some((x) => x.on === t.id && named(x.name));
}

const grounded = (t) => (t.elevation ?? 0) <= 0;

/**
 * Does `viewer` perceive `target` with a special sense or See Invisibility (given it's within `gap`, in the
 * map's unit, edge to edge)? { sees: true | false, by: 'truesight' | ... | '' }. Doesn't look at walls or light.
 */
export function perceives(map, viewer, target, gap) {
  const s = tokenSenses(viewer);
  if (s.truesight >= gap && s.truesight > 0) return { sees: true, by: 'truesight' };
  if (s.blindsight >= gap && s.blindsight > 0) return { sees: true, by: 'blindsight' };
  if (s.tremorsense >= gap && s.tremorsense > 0 && grounded(viewer) && grounded(target)) return { sees: true, by: 'tremorsense' };
  if (seesInvisibility(map, viewer)) return { sees: true, by: 'See Invisibility' };
  return { sees: false, by: '' };
}

/** Within tremorsense of the viewer, both on the ground (it's felt even out of sight). */
export function feels(viewer, target, gap) {
  const s = tokenSenses(viewer);
  return s.tremorsense > 0 && s.tremorsense >= gap && grounded(viewer) && grounded(target);
}
