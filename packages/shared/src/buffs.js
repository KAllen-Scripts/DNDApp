/**
 * Buffs and auras that change the numbers (SPEC §6.6 "Buffs and auras"; gaps list pick 6, 2026-11-30).
 *
 * A spell in play on a map (`spells`, spell-effects.js) already knows who's under it. The spells below change
 * what those creatures roll or how hard they are to hit while it lasts: Bless's d4 on attacks and saves, Bane's
 * d4 off them, Shield's +5 AC, Shield of Faith's +2, Haste's +2 AC and advantage on Dexterity saves, and so on.
 * A paladin's Aura of Protection (6th level) adds their Charisma modifier to the saves of friends near them
 * (their own is on their sheet already). Everything here is worked out on the server: the map's attacks and
 * saves use it, and so do the rolls a player makes from their sheet (routes/table.js).
 */
import { PLAYER_KINDS } from './map.js';
import { tokenGap } from './attacks.js';

/**
 * The spells that change numbers, by name (lower case). Each may have:
 * attack / save / check: dice added to that kind of d20 roll ('1d4', '-1d4');
 * ac: added to AC; ac_min: AC is at least this; save_bonus: { ability: n };
 * save_adv: abilities saved with advantage ('all' for every one); attacked: advantage or disadvantage on
 * attacks made against it; attack_adv / check_adv: advantage on its own attacks / checks;
 * once: used up by the first roll it adds to (the 2014 cantrips Guidance and Resistance).
 * edition: only in that edition's rules. text: what it does, for the sheet and the cards.
 */
export const BUFF_SPELLS = {
  bless: { attack: '1d4', save: '1d4', text: '+1d4 to attacks and saves' },
  bane: { attack: '-1d4', save: '-1d4', text: '−1d4 to attacks and saves' },
  shield: { ac: 5, text: '+5 AC until the start of their next turn' },
  'shield of faith': { ac: 2, text: '+2 AC' },
  haste: { ac: 2, save_adv: ['dex'], text: '+2 AC, advantage on Dexterity saves, speed doubled' },
  slow: { ac: -2, save_bonus: { dex: -2 }, text: '−2 AC and Dexterity saves, speed halved' },
  'warding bond': { ac: 1, save_bonus: { all: 1 }, text: '+1 AC and saves' },
  barkskin: { ac_min: { 2014: 16, 2024: 17 }, text: 'AC at least 16 (2024: 17)' },
  'beacon of hope': { save_adv: ['wis'], text: 'advantage on Wisdom saves and death saves' },
  'faerie fire': { attacked: 'advantage', text: 'attacks against it have advantage' },
  blur: { attacked: 'disadvantage', text: 'attacks against it have disadvantage' },
  'holy aura': { attacked: 'disadvantage', save_adv: 'all', text: 'advantage on saves, attacks against it have disadvantage' },
  foresight: { attacked: 'disadvantage', save_adv: 'all', attack_adv: true, check_adv: true, text: 'advantage on attacks, checks and saves; attacks against it have disadvantage' },
  guidance: { check: '1d4', once: { 2014: true }, text: '+1d4 to an ability check' },
  resistance: { save: '1d4', once: { 2014: true }, edition: '2014', text: '+1d4 to a saving throw' },
  // Timed effects from the turn order (turn-effects.js TIMED_PRESETS) work the same way.
  dodge: { attacked: 'disadvantage', save_adv: ['dex'], text: 'attacks against it have disadvantage, advantage on Dexterity saves' },
  'reckless attack': { attacked: 'advantage', text: 'attacks against it have advantage' },
};

/** A spell's name as BUFF_SPELLS has it: "Shield of Faith" → "shield of faith". */
const key = (name) => String(name ?? '').toLowerCase().replace(/[’']/g, '').replace(/\s*\(.*\)\s*$/, '').replace(/\s+/g, ' ').trim();

/** What a spell does to the numbers in this edition, or null. */
export function spellBuff(name, edition = '2014') {
  const b = BUFF_SPELLS[key(name)];
  if (!b || (b.edition && b.edition !== edition)) return null;
  const ed = edition === '2024' ? '2024' : '2014';
  return {
    ...b,
    ac_min: typeof b.ac_min === 'object' ? b.ac_min[ed] : b.ac_min,
    once: typeof b.once === 'object' ? !!b.once[ed] : !!b.once,
  };
}

/** Out of it: an aura's paladin doesn't protect anyone (2014: unconscious; 2024: incapacitated, which those include). */
const OUT = ['incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious'];
/** Friends: the party (characters and companions) look after each other. */
const side = (t) => (PLAYER_KINDS.includes(t?.kind) ? 'party' : t?.kind === 'enemy' ? 'enemy' : null);

/**
 * A paladin's Aura of Protection from their sheet: { bonus, radius } (feet), or null. Paladin 6th level: + their
 * Charisma modifier (at least +1) to the saves of friends within 10 feet; 30 feet from 18th level.
 * classes: [{ name, level }] (the sheet's); cha: their Charisma modifier.
 */
export function protectionAura(classes, cha) {
  const level = (classes ?? []).filter((c) => /^\s*paladin\b/i.test(c?.name ?? '')).reduce((n, c) => n + (Number(c.level) || 1), 0);
  if (level < 6) return null;
  return { bonus: Math.max(1, Number(cha) || 0), radius: level >= 18 ? 30 : 10 };
}

/**
 * What's working on a token: the spells in play it's under and its timed effects (BUFF_SPELLS), and the auras it stands in.
 * auras: [{ id (the paladin's token), name, bonus, radius }] (the server reads them from the sheets).
 * Returns { list: [{ name, text, spell? }], ac, ac_min, attack: [dice], save: [dice], check: [dice],
 * save_bonus: [{ ability (or 'all'), n, from }], save_adv: [{ ability (or 'all'), from }], attacked: [{ mode, why }], attack_adv, check_adv,
 * once: [spell ids used up by a roll] }.
 */
export function buffsOn(map, token, { auras = [], edition = '2014' } = {}) {
  const out = { list: [], ac: 0, ac_min: 0, attack: [], save: [], check: [], save_bonus: [], save_adv: [], attacked: [], attack_adv: false, check_adv: false, once: { attack: [], save: [], check: [] } };
  if (!token) return out;
  const seen = new Set();
  // Spells in play it's under, and timed effects on it (Shield or Dodge from the turn order).
  const timed = (map?.timed ?? []).filter((x) => x.on === token.id).map((x) => ({ id: x.id, name: x.name, affected: [{ id: token.id }], timed: true }));
  for (const sp of [...(map?.spells ?? []), ...timed]) {
    if (!(sp.affected ?? []).some((x) => x.id === token.id)) continue;
    const b = spellBuff(sp.name, edition);
    // The same spell twice doesn't stack (two Blesses are one d4; the PHB's "combining magical effects").
    if (!b || seen.has(key(sp.name))) continue;
    seen.add(key(sp.name));
    out.list.push({ name: sp.name, text: b.text, spell: sp.id });
    out.ac += b.ac ?? 0;
    out.ac_min = Math.max(out.ac_min, b.ac_min ?? 0);
    for (const k of ['attack', 'save', 'check']) {
      if (!b[k]) continue;
      out[k].push({ dice: b[k], from: sp.name });
      if (b.once) out.once[k].push(sp.id);
    }
    for (const [a, n] of Object.entries(b.save_bonus ?? {})) out.save_bonus.push({ ability: a, n, from: sp.name });
    for (const a of b.save_adv === 'all' ? ['all'] : b.save_adv ?? []) out.save_adv.push({ ability: a, from: sp.name });
    if (b.attacked) out.attacked.push({ mode: b.attacked, why: `${token.name} is under ${sp.name}` });
    if (b.attack_adv) out.attack_adv = true;
    if (b.check_adv) out.check_adv = true;
  }
  // Auras: the best one it stands in (Aura of Protection doesn't stack with another's). Not the paladin's own: their sheet has it.
  let best = null;
  for (const au of auras) {
    if (au.id === token.id) continue;
    const from = map?.tokens?.find((t) => t.id === au.id);
    if (!from || (from.conditions ?? []).some((c) => OUT.includes(c))) continue;
    if (!side(token) || side(token) !== side(from)) continue;
    if (tokenGap(map, from, token) > au.radius) continue;
    if (!best || au.bonus > best.bonus) best = { ...au, from };
  }
  if (best) {
    out.save_bonus.push({ ability: 'all', n: best.bonus, from: `${best.from.name}'s Aura of Protection` });
    out.list.push({ name: `${best.from.name}'s Aura of Protection`, text: `+${best.bonus} to saves` });
  }
  return out;
}

const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);
const withSign = (d) => (String(d).startsWith('-') ? d : `+${d}`);

/** The buffs for one kind of roll: { add: '+1d4-1d4+2' (notation to add), mode: 'advantage'|null, notes: ['Bless +1d4'], once: [spell ids] }. */
export function buffRoll(buffs, kind, ability = null) {
  const out = { add: '', mode: null, notes: [], once: [] };
  if (!buffs) return out;
  for (const d of buffs[kind] ?? []) {
    out.add += withSign(d.dice);
    out.notes.push(`${d.from} ${withSign(d.dice).replace('-', '−')}`);
  }
  out.once = [...(buffs.once?.[kind] ?? [])];
  if (kind === 'save') {
    const applies = (x) => x.ability === 'all' || x.ability === ability;
    for (const x of buffs.save_bonus.filter(applies)) {
      out.add += signed(x.n);
      out.notes.push(`${x.from} ${signed(x.n).replace('-', '−')}`);
    }
    const adv = buffs.save_adv.filter(applies);
    if (adv.length) {
      out.mode = 'advantage';
      out.notes.push(`advantage: ${[...new Set(adv.map((x) => x.from))].join(', ')}`);
    }
  }
  if (kind === 'attack' && buffs.attack_adv) { out.mode = 'advantage'; out.notes.push('advantage: Foresight'); }
  if (kind === 'check' && buffs.check_adv) { out.mode = 'advantage'; out.notes.push('advantage: Foresight'); }
  return out;
}

/** A creature's AC with its buffs: AC + the bonuses, at least ac_min. null stays null (unknown). */
export function buffedAc(ac, buffs) {
  if (ac == null || !buffs) return ac;
  return Math.max(ac + buffs.ac, buffs.ac_min || 0);
}

/** Advantage or disadvantage (or neither) from two lists of reasons, as 5e adds them up: one of each cancels out. */
export function combineModes(mode, extra) {
  const adv = (mode === 'advantage' ? 1 : 0) + (extra === 'advantage' ? 1 : 0);
  const dis = (mode === 'disadvantage' ? 1 : 0) + (extra === 'disadvantage' ? 1 : 0);
  return adv && !dis ? 'advantage' : dis && !adv ? 'disadvantage' : 'normal';
}

/** For the character sheet: { list: [{ name, text }] (what's working on them), effects (computeSheet's in_play) }. */
export const sheetInPlay = (buffs) => ({ list: (buffs?.list ?? []).map(({ name, text }) => ({ name, text })), effects: sheetBuffEffects(buffs) });

/** The sheet's numbers that buffs change, as computeSheet effects: [{ target: 'ac', value, from }]. */
export function sheetBuffEffects(buffs) {
  if (!buffs) return [];
  const out = [];
  for (const x of buffs.list) {
    const b = spellBuff(x.name);
    if (b?.ac) out.push({ target: 'ac', value: b.ac, from: x.name });
  }
  return out;
}

// Aura spells (Spirit Guardians): isAuraSpell in attacks.js, which reads the spell's range.
export { isAuraSpell } from './attacks.js';
