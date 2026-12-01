/**
 * How hard a fight is for the party (the DM's encounter builder, creatures/encounter.js).
 *
 * 2014 (DMG ch. 3): each character's XP thresholds (easy, medium, hard, deadly) are added up for the
 * party; the monsters' XP is multiplied by how many there are (more for a party under 3, less for 6
 * or more) and compared against them. 2024 (DMG ch. 4): each character's XP budget (low, moderate,
 * high) is added up; the monsters' XP is compared as it is, with no multiplier.
 */
import { challengeValue } from './bestiary.js';

/** XP for a monster of each challenge rating (CR 0 counts 10, the DMG's figure for one that has an attack). */
export const XP_BY_CR = Object.freeze({
  0: 10, 0.125: 25, 0.25: 50, 0.5: 100, 1: 200, 2: 450, 3: 700, 4: 1100, 5: 1800, 6: 2300, 7: 2900, 8: 3900, 9: 5000, 10: 5900,
  11: 7200, 12: 8400, 13: 10000, 14: 11500, 15: 13000, 16: 15000, 17: 18000, 18: 20000, 19: 22000, 20: 25000,
  21: 33000, 22: 41000, 23: 50000, 24: 62000, 25: 75000, 26: 90000, 27: 105000, 28: 120000, 29: 135000, 30: 155000,
});

/** 2014: XP thresholds per character by level: [easy, medium, hard, deadly]. */
export const THRESHOLDS_2014 = Object.freeze([null,
  [25, 50, 75, 100], [50, 100, 150, 200], [75, 150, 225, 400], [125, 250, 375, 500], [250, 500, 750, 1100],
  [300, 600, 900, 1400], [350, 750, 1100, 1700], [450, 900, 1400, 2100], [550, 1100, 1600, 2400], [600, 1200, 1900, 2800],
  [800, 1600, 2400, 3600], [1000, 2000, 3000, 4500], [1100, 2200, 3400, 5100], [1250, 2500, 3800, 5700], [1400, 2800, 4300, 6400],
  [1600, 3200, 4800, 7200], [2000, 3900, 5900, 8800], [2100, 4200, 6300, 9500], [2400, 4900, 7300, 10900], [2800, 5700, 8500, 12700],
]);

/** 2024: XP budget per character by level: [low, moderate, high]. */
export const BUDGET_2024 = Object.freeze([null,
  [50, 75, 100], [100, 150, 200], [150, 225, 400], [250, 375, 500], [500, 750, 1100],
  [600, 1000, 1400], [750, 1300, 1700], [1000, 1700, 2100], [1300, 2000, 2600], [1600, 2300, 3100],
  [1900, 2900, 4100], [2200, 3700, 4700], [2600, 4200, 5400], [2900, 4900, 6200], [3300, 5400, 7800],
  [3800, 6100, 9800], [4500, 7200, 11700], [5000, 8700, 14200], [5500, 10700, 17200], [6400, 13200, 22000],
]);

export const LEVELS_2014 = Object.freeze(['easy', 'medium', 'hard', 'deadly']);
export const LEVELS_2024 = Object.freeze(['low', 'moderate', 'high']);

/** XP for a challenge as written ("1/4", "5 (1,800 XP)", 2), or null when it isn't one. */
export function xpForChallenge(challenge) {
  const cr = typeof challenge === 'number' ? challenge : challengeValue(challenge);
  if (cr == null) return null;
  return XP_BY_CR[cr] ?? null;
}

// The 2014 multipliers in order; a small party steps one up, a big one one down.
const STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5];
const stepFor = (n) => (n <= 1 ? 1 : n === 2 ? 2 : n <= 6 ? 3 : n <= 10 ? 4 : n <= 14 ? 5 : 6);

/** 2014: what the monsters' XP is multiplied by, for this many monsters against this many characters. */
export function multiplier2014(monsters, partySize) {
  if (monsters <= 0) return 1;
  let i = stepFor(monsters);
  if (partySize > 0 && partySize < 3) i += 1;
  else if (partySize >= 6) i -= 1;
  return STEPS[Math.max(0, Math.min(STEPS.length - 1, i))];
}

const clampLevel = (n) => Math.min(20, Math.max(1, Math.round(Number(n)) || 1));

/**
 * How hard an encounter is.
 * @param {{ edition?: '2014'|'2024', levels: number[], monsters: { challenge: string|number, count?: number }[] }} input
 * @returns {{ edition: string, xp: number, adjusted: number, multiplier: number, count: number, unknown: number,
 *   thresholds: Record<string, number>, rating: string, label: string }}
 *   rating: 'none' with no monsters; 2014 'trivial' (under easy), 'easy'…'deadly'; 2024 'under low', 'low', 'moderate',
 *   'high', 'beyond high'. unknown: monsters with no challenge (left out).
 */
export function encounterDifficulty({ edition = '2014', levels = [], monsters = [] }) {
  const party = levels.map(clampLevel);
  let xp = 0;
  let count = 0;
  let unknown = 0;
  for (const m of monsters) {
    const n = Math.max(0, Math.round(Number(m.count ?? 1)) || 0);
    const each = xpForChallenge(m.challenge);
    if (each == null) {
      unknown += n;
      continue;
    }
    xp += each * n;
    count += n;
  }
  const is2024 = String(edition) === '2024';
  const names = is2024 ? LEVELS_2024 : LEVELS_2014;
  const table = is2024 ? BUDGET_2024 : THRESHOLDS_2014;
  const thresholds = Object.fromEntries(names.map((name, i) => [name, party.reduce((sum, l) => sum + table[l][i], 0)]));
  const multiplier = is2024 ? 1 : multiplier2014(count, party.length);
  const adjusted = Math.round(xp * multiplier);
  let rating = 'none';
  if (count) {
    const met = names.filter((name) => adjusted >= thresholds[name]);
    if (is2024) rating = !met.length ? 'under low' : adjusted > thresholds.high ? 'beyond high' : met.at(-1);
    else rating = met.length ? met.at(-1) : 'trivial';
  }
  const label = { none: 'No monsters yet', trivial: 'Trivial', 'under low': 'Under low', 'beyond high': 'Beyond high' }[rating] ?? rating[0].toUpperCase() + rating.slice(1);
  return { edition: is2024 ? '2024' : '2014', xp, adjusted, multiplier, count, unknown, thresholds, rating, label };
}
