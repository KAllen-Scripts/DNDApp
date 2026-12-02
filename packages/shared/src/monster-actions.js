/**
 * Monster turns (owner, 2026-11-30, gaps list pick 5: "Monster turns in one go"). What a stat block says
 * about how a creature acts, beyond its single attacks (creatureActions in attacks.js):
 * - Multiattack: "makes three attacks: one with its bite and two with its claws" → the attacks to roll in one go.
 * - Recharge: "Fire Breath (Recharge 5–6)" → spent once used; a d6 at the start of its turn brings it back.
 * - X/Day: "Web (Recharge 5–6)", "Teleport (2/Day)" → counted until the DM resets them.
 * - Legendary actions ("can take 3 legendary actions", 2024's "Legendary Action Uses: 3"), each option's cost
 *   ("Wing Attack (Costs 2 Actions)"), and Legendary Resistance ("(3/Day)").
 * - Lair actions (a "Lair Actions" part): the fight gets a lair turn on initiative 20 (losing ties).
 * - A Spellcasting trait's slots ("3rd level (3 slots)") and N/day spells ("1/day each").
 *
 * What a creature has used is kept on its token (`spent`, normalizeSpent) and changed by the server
 * (routes/attacks.js, routes/combat.js). Pure functions here; the server rolls the d6.
 */

const NUMBER_WORDS = { a: 1, an: 1, one: 1, once: 1, two: 2, twice: 2, three: 3, thrice: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const count = (w) => (w == null ? null : /^\d+$/.test(w) ? Number(w) : NUMBER_WORDS[String(w).toLowerCase()] ?? null);
const COUNT_RE = String.raw`(\d{1,2}|a|an|one|two|three|four|five|six|seven|eight|nine|ten)`;

const clean = (s) => String(s ?? '').replace(/[−–—]/g, '-').replace(/ /g, ' ');
const bare = (line) => line.replace(/[*_#>|]/g, '').replace(/^[\s-]+/, '').trim();
const nameOf = (line) => line.replace(/^[\s>*_#|-]+/, '').match(/^([^.:*_|]{1,60}?)[*_]*\s*[.:]/)?.[1].trim() ?? null;

/** An action's name without its notes: "Fire Breath (Recharge 5-6)" → "Fire Breath". */
export const baseName = (name) => String(name ?? '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
/** The key a use is kept under on the token: the lower-case base name. */
export const useKey = (name) => baseName(name).toLowerCase().slice(0, 60);

export const SECTIONS = ['traits', 'actions', 'bonus', 'reactions', 'legendary', 'mythic', 'lair', 'regional'];
const HEADINGS = {
  traits: 'traits', actions: 'actions', 'bonus actions': 'bonus', reactions: 'reactions', 'legendary actions': 'legendary',
  'mythic actions': 'mythic', 'lair actions': 'lair', 'regional effects': 'regional',
};

/** The part of a stat block a heading line starts ("## Legendary Actions", "**ACTIONS**"), or null. */
export function headingOf(line) {
  const s = bare(clean(line)).replace(/[:.]$/, '').toLowerCase();
  return HEADINGS[s] ?? null;
}

/** "(Recharge 5-6)" → { min: 5 }; "(Recharge 6)" → { min: 6 }; "(Recharge after a Short or Long Rest)" → { rest: true }; else null. */
export function rechargeOf(line) {
  const s = clean(line);
  const d6 = s.match(/\(\s*recharge\s+([1-6])(?:\s*-\s*6)?\s*\)/i);
  if (d6) return { min: Number(d6[1]) };
  if (/\(\s*recharges? after a (?:short|long)/i.test(s)) return { rest: true };
  return null;
}

/** "Teleport (2/Day)." → 2; null if the name doesn't say. */
export function perDayOf(line) {
  const m = clean(nameOf(line) ?? '').match(/\((\d{1,2})\s*\/\s*day/i);
  return m ? Number(m[1]) : null;
}

/** A legendary option's cost: "(Costs 2 Actions)" → 2; 1 otherwise. */
export function legendaryCost(line) {
  return count(clean(line).match(/\(\s*costs?\s+(\d|two|three)\s+actions?\s*\)/i)?.[1]) ?? 1;
}

/** Each line of a stat block with the part it's in: [{ line, section }]. Before any heading: traits (actions once one is found). */
export function sectionLines(text) {
  const out = [];
  let section = 'traits';
  for (const raw of clean(text).split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const head = headingOf(line);
    if (head) {
      section = head;
      continue;
    }
    // A stat block with no headings: "The dragon can take 3 legendary actions…" starts them.
    if (/can take \S+ legendary actions|legendary action uses\s*:/i.test(line) && section !== 'legendary') section = 'legendary';
    else if (/on initiative count 20/i.test(line) && section !== 'lair') section = 'lair';
    out.push({ line, section });
  }
  return out;
}

/**
 * The attacks a Multiattack makes, from its text and the creature's actions (creatureActions):
 * { text, steps: [{ id, name, count }], also: [names of non-attacks it uses first], guess }.
 * "one with its bite and two with its claws" → bite ×1, claw ×2; 2024's "makes three Rend attacks" → Rend ×3;
 * "makes two melee attacks" (no names) → the first melee attack twice (`guess`). Of "X or Y", the first.
 * Null without a Multiattack or with nothing it can roll.
 */
export function multiattackOf(text, actions) {
  const line = sectionLines(text).find((x) => /^multiattack$/i.test(baseName(nameOf(x.line) ?? '')))?.line;
  if (!line) return null;
  const said = clean(line).replace(/[*_]/g, '').replace(/^[^.:]*[.:]\s*/, '');
  const attacks = actions.filter((a) => a.kind === 'attack' || a.kind === 'save');
  // The sentence that makes the attacks; the first choice of "X or Y".
  const sentences = said.split(/(?<=\.)\s+/);
  const main = sentences.find((s) => /\bmakes?\b.*\battacks?\b/i.test(s)) ?? sentences[0] ?? '';
  const first = main.split(/,?\s+or\s+/i)[0];
  const total = count(first.match(new RegExp(String.raw`makes?\s+${COUNT_RE}\b`, 'i'))?.[1]) ?? null;
  const steps = [];
  const mentioned = [];
  for (const a of attacks) {
    const base = baseName(a.name).toLowerCase();
    if (!base || base === 'multiattack') continue;
    const word = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/s$/, '');
    const name = String.raw`${word}(?:e?s)?\b`;
    const re = new RegExp(String.raw`(?:${COUNT_RE}\s+(?:(?:attacks?\s+)?with\s+(?:its|their|his|her)\s+|\w+\s+)?)?\b${name}`, 'i');
    const m = first.match(re);
    if (!m) continue;
    mentioned.push({ a, n: count(m[1]), at: m.index });
  }
  mentioned.sort((x, y) => x.at - y.at);
  for (const { a, n } of mentioned) {
    if (a.kind !== 'attack') continue;
    steps.push({ id: a.id, name: a.name, count: n ?? (mentioned.length === 1 ? total ?? 1 : 1) });
  }
  // What it uses besides attacks ("uses its Frightful Presence"): named, for the DM to do first.
  const also = attacks.filter((a) => a.kind !== 'attack' && new RegExp(String.raw`\buses?\s+(?:its\s+)?${baseName(a.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(said)).map((a) => baseName(a.name));
  let guess = false;
  if (!steps.length && total) {
    const ranged = /\branged\b/i.test(first) && !/\bmelee\b/i.test(first);
    const pick = attacks.find((a) => a.kind === 'attack' && !!a.ranged === ranged) ?? attacks.find((a) => a.kind === 'attack');
    if (pick) {
      steps.push({ id: pick.id, name: pick.name, count: total });
      guess = true;
    }
  }
  if (!steps.length) return null;
  for (const s of steps) s.count = Math.max(1, Math.min(6, s.count));
  return { text: said.slice(0, 400), steps, also, guess };
}

/**
 * Everything a stat block says about a creature's turns (null fields when it hasn't them):
 * { multiattack, legendary: { per_round, options: [{ name, cost, text, action }] }, resistance (a day),
 *   lair: { options: [{ name, text }] }, slots: { level: max } }.
 * `action` on a legendary option: the id of the action it rolls (its own line when it has a roll, else the
 * attack it names: "makes one Tail attack").
 */
export function monsterFeatures(text, actions = []) {
  const lines = sectionLines(text);
  const multiattack = multiattackOf(text, actions);
  // Legendary actions.
  let perRound = null;
  for (const { line } of lines) {
    const m = line.match(new RegExp(String.raw`can take ${COUNT_RE} legendary actions`, 'i')) ?? line.replace(/[*_]/g, '').match(/legendary action uses\s*:\s*(\d{1,2})/i);
    if (m) {
      perRound = count(m[1]);
      break;
    }
  }
  const options = [];
  for (const { line, section } of lines) {
    if (section !== 'legendary') continue;
    const name = nameOf(line);
    if (!name || /legendary action|^the\s|^immediately/i.test(name) || name.split(' ').length > 8) continue;
    const said = clean(line).replace(/[*_]/g, '').replace(/^[^.:]*[.:]\s*/, '');
    const own = actions.find((a) => a.section === 'legendary' && baseName(a.name) === baseName(name));
    const named = own ?? actions.find((a) => a.kind === 'attack' && a.section !== 'legendary' && new RegExp(String.raw`\b${baseName(a.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/s$/i, '')}(?:e?s)?\b`, 'i').test(said));
    options.push({ name: baseName(name), cost: legendaryCost(line), text: said.slice(0, 300), action: named?.id ?? null });
    if (options.length >= 8) break;
  }
  const legendary = perRound || options.length ? { per_round: perRound ?? 3, options } : null;
  // Legendary Resistance (3/Day), 2024's "(3/Day, or 4/Day in Lair)".
  const lr = clean(text).replace(/[*_]/g, '').match(/legendary resistance\s*\((\d{1,2})\s*\/\s*day/i);
  const resistance = lr ? Number(lr[1]) : 0;
  // Lair actions: the bullet points (or named lines) under the heading.
  const lairOptions = [];
  let lairMentioned = false;
  for (const { line, section } of lines) {
    if (section !== 'lair') continue;
    lairMentioned = true;
    if (/on initiative count 20|takes a lair action|can't use the same effect|can’t use the same effect/i.test(line) && !/^[-*•]/.test(line)) continue;
    const t = clean(line).replace(/^[-*•\s]+/, '').replace(/[*_]/g, '').trim();
    if (!t) continue;
    const n = nameOf(line);
    lairOptions.push({ name: n && n.split(' ').length <= 6 ? baseName(n) : '', text: t.slice(0, 300) });
    if (lairOptions.length >= 8) break;
  }
  const lair = lairMentioned || /\blair actions?\b/i.test(clean(text)) ? { options: lairOptions } : null;
  return { multiattack, legendary, resistance, lair, slots: spellSlotsOf(text) };
}

/** A Spellcasting trait's slots: "1st level (4 slots)" → { 1: 4 }; {} without. */
export function spellSlotsOf(text) {
  const out = {};
  for (const m of clean(text).replace(/[*_]/g, '').matchAll(/(\d)(?:st|nd|rd|th)[- ]level\s*\((\d{1,2})\s*slots?\)/gi)) out[m[1]] = Number(m[2]);
  return out;
}

/** "1/day each" → 1; "3/day" → 3; else null. */
export const spellPerDay = (uses) => Number(String(uses ?? '').match(/(\d+)\s*\/\s*day/i)?.[1]) || null;

/**
 * What a creature has used, on its token: { recharge: [keys spent, waiting for a 5-6], daily: { key: used },
 * slots: { level: used }, legendary: used this round, resistance: used today, rolled: { key: d6 } (its last
 * recharge rolls, for the DM) }. Null when nothing's used.
 */
export function normalizeSpent(s) {
  if (!s || typeof s !== 'object') return null;
  const int = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v)) || 0));
  const keys = (o, max) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k]) => /^[\w' -]{1,60}$/.test(k)).slice(0, 30).map(([k, v]) => [k, int(v, max)]).filter(([, v]) => v > 0));
  const out = {
    recharge: [...new Set((Array.isArray(s.recharge) ? s.recharge : []).map((k) => String(k).slice(0, 60)).filter((k) => /^[\w' -]{1,60}$/.test(k)))].slice(0, 20),
    daily: keys(s.daily, 99),
    slots: Object.fromEntries(Object.entries(keys(s.slots, 99)).filter(([k]) => /^[1-9]$/.test(k))),
    legendary: int(s.legendary, 9),
    resistance: int(s.resistance, 9),
    rolled: keys(s.rolled, 6),
  };
  const empty = !out.recharge.length && !Object.keys(out.daily).length && !Object.keys(out.slots).length && !out.legendary && !out.resistance && !Object.keys(out.rolled).length;
  return empty ? null : out;
}

const blank = () => ({ recharge: [], daily: {}, slots: {}, legendary: 0, resistance: 0, rolled: {} });

/**
 * Whether a creature can use an action now, and what using it spends: { ok, why, spend }.
 * spend: { recharge: key } | { daily: key, max } | { slot: level, max } | { legendary: cost }, several at once.
 * features: monsterFeatures; legendary: the action is used as a legendary action (its cost).
 */
export function useCheck(action, spent, features, { legendary = null, slot = null } = {}) {
  const s = spent ?? blank();
  const spend = {};
  const key = useKey(action.name);
  if (action.recharge?.min || action.recharge?.rest) {
    if (s.recharge.includes(key)) return { ok: false, why: `${baseName(action.name)} hasn't recharged yet${action.recharge.min ? ` (it rolls a d6 at the start of its turn: ${action.recharge.min === 6 ? '6' : `${action.recharge.min}-6`})` : ' (it needs a rest)'}.`, spend };
    spend.recharge = key;
  }
  const perDay = action.per_day ?? (action.source === 'spell' ? spellPerDay(action.uses) : null);
  if (perDay) {
    const k = action.source === 'spell' ? `spell ${key}` : key;
    if ((s.daily[k] ?? 0) >= perDay) return { ok: false, why: `${baseName(action.name)} is used up for today (${perDay}/day).`, spend };
    spend.daily = k;
    spend.max = perDay;
  }
  const slots = features?.slots ?? {};
  if (action.source === 'spell' && action.level >= 1 && !perDay && Object.keys(slots).length && !/at will/i.test(action.uses ?? '')) {
    const level = slot ?? action.slot ?? action.level;
    const max = slots[level] ?? 0;
    if (!max) return { ok: false, why: `It has no ${ordinal(level)}-level spell slots.`, spend };
    if ((s.slots[level] ?? 0) >= max) return { ok: false, why: `It has no ${ordinal(level)}-level spell slots left (${max}).`, spend };
    spend.slot = level;
  }
  const cost = legendary ?? (action.section === 'legendary' ? action.legendary_cost ?? 1 : null);
  if (cost) {
    const per = features?.legendary?.per_round ?? 0;
    if (!per) return { ok: false, why: 'It has no legendary actions.', spend };
    if (s.legendary + cost > per) return { ok: false, why: `Not enough legendary actions left (${per - s.legendary} of ${per}; this costs ${cost}).`, spend };
    spend.legendary = cost;
  }
  return { ok: true, why: '', spend };
}

/** Spend what useCheck said, on a copy. */
export function spendUses(spent, spend) {
  const s = structuredClone(spent ?? blank());
  if (spend.recharge && !s.recharge.includes(spend.recharge)) s.recharge.push(spend.recharge);
  if (spend.daily) s.daily[spend.daily] = (s.daily[spend.daily] ?? 0) + 1;
  if (spend.slot) s.slots[spend.slot] = (s.slots[spend.slot] ?? 0) + 1;
  if (spend.legendary) s.legendary += spend.legendary;
  if (spend.resistance) s.resistance += spend.resistance;
  return normalizeSpent(s);
}

/** Give back what spendUses took (Undo). */
export function refundUses(spent, spend) {
  const s = structuredClone(spent ?? blank());
  if (spend.recharge) s.recharge = s.recharge.filter((k) => k !== spend.recharge);
  if (spend.daily) s.daily[spend.daily] = Math.max(0, (s.daily[spend.daily] ?? 0) - 1);
  if (spend.slot) s.slots[spend.slot] = Math.max(0, (s.slots[spend.slot] ?? 0) - 1);
  if (spend.legendary) s.legendary = Math.max(0, s.legendary - spend.legendary);
  if (spend.resistance) s.resistance = Math.max(0, s.resistance - spend.resistance);
  return normalizeSpent(s);
}

/**
 * The start of a creature's turn: its legendary actions come back, and each spent Recharge ability rolls a d6
 * (d6: a function giving 1-6). Returns { spent, rolls: [{ name: key, d6, min, back }] }.
 */
export function turnStartUses(spent, actions, d6) {
  if (!spent) return { spent: null, rolls: [] };
  const s = structuredClone(spent);
  s.legendary = 0;
  s.rolled = {};
  const rolls = [];
  for (const key of [...s.recharge]) {
    const a = actions.find((x) => useKey(x.name) === key);
    const min = a?.recharge?.min;
    if (!min) continue; // recharges on a rest, or gone from the stat block: the DM resets it
    const roll = d6();
    const back = roll >= min;
    rolls.push({ name: key, d6: roll, min, back });
    s.rolled[key] = roll;
    if (back) s.recharge = s.recharge.filter((k) => k !== key);
  }
  return { spent: normalizeSpent(s), rolls };
}

/** A fight starting: its Recharge abilities are ready and its legendary actions full (uses a day and slots stay). */
export function fightStartUses(spent) {
  if (!spent) return null;
  return normalizeSpent({ ...spent, recharge: [], legendary: 0, rolled: {} });
}

/**
 * What a creature has left, for the DM's page: { legendary: { left, of } | null, resistance: { left, of } | null,
 * recharge: [{ name, ready, rolled }], daily: [{ name, left, of }], slots: [{ level, left, of }], lair }.
 */
export function usesLeft(spent, features, actions) {
  const s = spent ?? blank();
  const per = features.legendary?.per_round ?? 0;
  const recharge = actions.filter((a) => a.recharge).map((a) => ({ name: baseName(a.name), ready: !s.recharge.includes(useKey(a.name)), rolled: s.rolled[useKey(a.name)] ?? null, min: a.recharge.min ?? null }));
  const daily = actions.filter((a) => a.per_day || (a.source === 'spell' && spellPerDay(a.uses))).map((a) => {
    const of = a.per_day ?? spellPerDay(a.uses);
    const k = a.source === 'spell' ? `spell ${useKey(a.name)}` : useKey(a.name);
    return { name: baseName(a.name), left: Math.max(0, of - (s.daily[k] ?? 0)), of };
  });
  const slots = Object.entries(features.slots ?? {}).map(([level, of]) => ({ level: Number(level), of, left: Math.max(0, of - (s.slots[level] ?? 0)) }));
  return {
    legendary: per ? { left: Math.max(0, per - s.legendary), of: per } : null,
    resistance: features.resistance ? { left: Math.max(0, features.resistance - s.resistance), of: features.resistance } : null,
    recharge,
    daily,
    slots,
    lair: !!features.lair,
  };
}

const ordinal = (n) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
