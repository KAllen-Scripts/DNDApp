/**
 * Campaign modules (owner, 2026-11-30: "an AI assistant that added, changed, or removed features specifically for
 * a campaign… like how foundry works… except you can just say what module you want"; research:
 * /mnt/project-files/research/campaign-modules/, SPEC §6.13, docs/spec/modules.md).
 *
 * A module is data, not code: rules (when something happens, if this is true, do that), roll tables, fields it
 * keeps on characters, creatures or the campaign, buttons, and a few settings the DM can change. The server runs
 * the rules at fixed moments (EVENTS) and does what they say (ACTIONS) through its own code, so privacy, logging
 * and undo work as for anything else. One escape hatch: a condition or action can be a short `script` (JavaScript
 * the server runs with a time limit, given the same facts; owner, 2026-11-30: the app is private, so security
 * isn't the worry), for what the blocks can't say.
 *
 * This file is shared: the server checks and runs modules with it; the page shows the vocabulary and checks a
 * module before sending it. Nothing here touches the map, the sheets or the network.
 */
import { CONDITIONS } from './map.js';
import { parseRoll, rollDice } from './dice.js';

/** Which version of the vocabulary a module was written for; a change of meaning bumps it and migrates. */
export const MODULE_API = 1;
export const MAX_MODULES = 60;
export const MAX_RULES = 30;
export const MAX_ACTIONS_PER_RULE = 12;
export const MAX_TABLE_ROWS = 100;
export const MAX_SCRIPT = 4000;

/**
 * The moments a module can join in at. `before` events can change what happens (an attack's roll); the rest
 * react. `facts`: what its conditions and texts can read (see factsHelp). `who`: who its actions can act on.
 */
export const EVENTS = {
  'attack.before': { label: 'Before an attack or spell is rolled', before: true, who: ['attacker', 'target'], facts: ['attacker', 'target', 'attack', 'map'] },
  'attack.after': { label: 'After an attack or spell lands, once for each target', who: ['attacker', 'target'], facts: ['attacker', 'target', 'attack', 'result', 'map'] },
  'creature.down': { label: 'A creature drops to 0 hit points', who: ['creature'], facts: ['creature', 'map'] },
  'turn.start': { label: 'A creature’s turn starts in a fight', who: ['creature'], facts: ['creature', 'combat', 'map'] },
  'round.start': { label: 'A new round of a fight starts', who: [], facts: ['combat', 'map'] },
  'turn.end': { label: 'A creature’s turn ends in a fight (the DM or its player presses Next)', who: ['creature'], facts: ['creature', 'combat', 'map'] },
  'fight.started': { label: 'A fight starts on a map (after the creatures not played by the players roll initiative)', who: [], facts: ['combat', 'map'] },
  'fight.ended': { label: 'A fight on a map ends', who: [], facts: ['combat', 'map'] },
  'damage.taken': { label: 'A creature takes damage, however it happened (an attack, the DM by hand, a spell)', who: ['creature'], facts: ['creature', 'change', 'map'] },
  healed: { label: 'A creature gets hit points back (healing, a rest, the DM by hand)', who: ['creature'], facts: ['creature', 'change', 'map'] },
  'condition.added': { label: 'A creature gets a condition, once for each condition', who: ['creature'], facts: ['creature', 'condition', 'map'] },
  'condition.removed': { label: 'A creature loses a condition, once for each condition', who: ['creature'], facts: ['creature', 'condition', 'map'] },
  'level.up': { label: 'A character gains a level', who: ['creature'], facts: ['creature', 'level_up'] },
  'death_save.made': { label: 'A dying character makes a death save (a success or failure is ticked)', who: ['creature'], facts: ['creature', 'death_save'] },
  'concentration.ended': { label: 'A creature stops concentrating on a spell (a failed save, a new spell, by hand)', who: ['creature'], facts: ['creature', 'spell', 'map'] },
  'spell.ended': { label: 'A lasting spell on a map ends (its time is up, concentration lost, or ended by hand); creature is its caster', who: ['creature'], facts: ['creature', 'spell', 'map'] },
  'item.used': { label: 'A character uses an item from their sheet (a charge, a potion, a wand)', who: ['creature'], facts: ['creature', 'item'] },
  'item.bought': { label: 'A character buys something from a merchant', who: ['creature'], facts: ['creature', 'item'] },
  'item.sold': { label: 'A character sells something to a merchant', who: ['creature'], facts: ['creature', 'item'] },
  'initiative.rolled': { label: 'A creature’s initiative is rolled or set, once for each creature', who: ['creature'], facts: ['creature', 'initiative', 'map'] },
  'rest.short': { label: 'A character takes a short rest, once for each character', who: ['creature'], facts: ['creature', 'rest'] },
  'rest.long': { label: 'A character takes a long rest, once for each character', who: ['creature'], facts: ['creature', 'rest'] },
  'roll.made': { label: 'Someone rolls dice (the tray or the sheet)', who: ['creature'], facts: ['creature', 'roll'] },
  'button.pressed': { label: 'Someone presses one of the module’s buttons', who: ['creature'], facts: ['creature', 'button'] },
  'check.before': { label: 'Before a character’s ability check, skill check or saving throw is rolled (from the sheet)', before: true, who: ['creature'], facts: ['creature', 'check'] },
  'check.made': { label: 'After a character’s ability check, skill check or saving throw is rolled', who: ['creature'], facts: ['creature', 'check'] },
  'spell.cast': { label: 'A spell is cast (from the sheet or on the map)', who: ['creature'], facts: ['creature', 'spell', 'map'] },
  'token.moved': { label: 'A creature moves on a map', who: ['creature'], facts: ['creature', 'move', 'map'] },
  sheet: { label: 'While a character’s sheet is worked out (its numbers: AC, speed, saves…)', who: [], facts: ['character'] },
  'token.arrived': { label: 'A creature arrives on another map (through a door or link, into or out of a place, brought by the party panel) or at the end of a journey', who: ['creature'], facts: ['creature', 'arrival', 'map'] },
  'map.brought': { label: 'The DM brings the players to a map', who: [], facts: ['map'] },
  'time.passed': { label: 'The DM moves the in-game clock forward', who: [], facts: ['clock'] },
  'day.started': { label: 'A new day dawns on the in-game clock, once for each character', who: ['creature'], facts: ['creature', 'clock'] },
};

/** What each group of facts holds, for the DM and the module builder. */
export const FACTS = {
  creature: 'name, kind (pc, npc, enemy, companion), side (party, enemy or none), is_pc, hp, hp_max, hp_ratio (0 to 1), bloodied (at half or less), down, conditions (a list), ac, level and classes (a character’s: a list like ["sorcerer"]), fields (this module’s fields on it)',
  attacker: 'the creature attacking (as creature); in an effect from nobody (a trap), kind is "dm"',
  target: 'the creature attacked (as creature)',
  attack: 'name, kind (attack, save, heal, auto, effect), melee, ranged, spell, source (sheet, stat block, spell, custom), mode (normal, advantage, disadvantage), gap (feet apart), flanking (an ally of the attacker is directly opposite, within 5 ft of the target), ally_near (an ally of the attacker within 5 ft of the target)',
  result: 'hit, miss, critical, natural (the d20), total, saved (a save succeeded), damage (taken), down (dropped to 0 by it)',
  map: 'name, in_combat, round',
  combat: 'round, turn (whose turn: as creature, in creature), count (how many creatures are in the fight)',
  change: 'amount (how many hit points), before, after (hit points)',
  condition: 'name (e.g. prone, poisoned, concentrating)',
  level_up: 'from, to (the character’s level), class (the class that went up, e.g. "fighter")',
  death_save: 'success, failure (this one), successes, failures (now), stable (3 successes), dead (3 failures)',
  item: 'name, kind (weapon, armor, potion…), action (what it did, at item.used), charges_left (null without charges), qty, paid (copper pieces, at item.bought and item.sold), merchant (its name)',
  initiative: 'd20 (the die, null when set by hand), mod, total, by (roll or set)',
  rest: 'kind (short or long), by_dm (the DM called it)',
  roll: 'label, notation, total, natural (the d20 when there was one), d20 (it had one)',
  button: 'id, label, by_dm (the DM pressed it)',
  check: 'kind (check, save or skill), ability (str, dex, con, int, wis, cha), skill (e.g. stealth; for a skill check), label; after it’s rolled: total, natural (the d20)',
  spell: 'name, level (the slot it used; 0 for a cantrip), cantrip, school, concentration, ritual, from (sheet or map); when a spell or concentration ends, only name (and level, concentration)',
  move: 'feet (how far this move went), in_combat, from and to ({ x, y } on the map)',
  character: 'at sheet: name, level, classes (a list, e.g. ["fighter", "wizard"]), class_levels ({ "fighter": 3 }), race, conditions, armored (wearing armour), shield; no fields or scripts here',
  arrival: 'how (link, place, leave, party or journey), from_map (the map’s name it came from)',
  clock: 'minutes_passed, day (from 1), hour, minute, dawn (a dawn passed), days_passed',
  settings: 'this module’s settings, by key',
  campaign: 'this module’s campaign-wide fields, by key',
};

/**
 * What a rule can do. `on`: only at these events (null: any). Each takes the parameters listed; `who` picks one
 * of the event's creatures (EVENTS[..].who), `to` who hears a message: table (everyone), dm, owner (the
 * creature's player and the DM).
 */
export const ACTIONS = {
  advantage: { label: 'Give the roll advantage', on: ['attack.before', 'check.before'], params: { reason: 'text' } },
  disadvantage: { label: 'Give the roll disadvantage', on: ['attack.before', 'check.before'], params: { reason: 'text' } },
  add_to_roll: { label: 'Add to a check or save before it’s rolled', on: ['check.before'], params: { amount: 'number or dice', reason: 'text' } },
  add_to_hit: { label: 'Add to the roll to hit', on: ['attack.before'], params: { amount: 'number', reason: 'text' } },
  add_damage: { label: 'Add damage on a hit (doubled on a critical)', on: ['attack.before'], params: { dice: 'dice', type: 'text', reason: 'text' } },
  crit_on: { label: 'Critical hit on this natural roll or higher', on: ['attack.before'], params: { at: 'number' } },
  cancel: { label: 'Stop it happening (with a reason)', on: ['attack.before'], params: { reason: 'text' } },
  message: { label: 'Tell someone something', on: null, params: { text: 'text', to: 'audience' } },
  ask_ai: { label: 'Ask the AI to say something fitting (a few seconds later; a few times an hour at most)', on: null, params: { prompt: 'text', to: 'audience', who: 'who' } },
  roll: { label: 'Roll some dice and say what came up', on: null, params: { dice: 'dice', label: 'text', to: 'audience' } },
  roll_table: { label: 'Roll on one of the module’s tables', on: null, params: { table: 'table', who: 'who', to: 'audience' } },
  set_field: { label: 'Set one of the module’s fields', on: null, params: { field: 'field', who: 'who', value: 'any' } },
  add_field: { label: 'Add to (or take from) a number field', on: null, params: { field: 'field', who: 'who', amount: 'number or dice' } },
  add_condition: { label: 'Give a condition', on: ['attack.after', 'creature.down', 'turn.start', 'turn.end', 'token.moved', 'token.arrived', 'damage.taken', 'healed', 'condition.added', 'condition.removed', 'death_save.made', 'concentration.ended', 'spell.ended'], params: { who: 'who', condition: 'condition' } },
  remove_condition: { label: 'Take a condition off', on: ['attack.after', 'creature.down', 'turn.start', 'turn.end', 'token.moved', 'token.arrived', 'damage.taken', 'healed', 'condition.added', 'condition.removed', 'death_save.made', 'concentration.ended', 'spell.ended'], params: { who: 'who', condition: 'condition' } },
  change_hp: { label: 'Change hit points (damage, or healing with heal: true)', on: ['attack.after', 'turn.start', 'turn.end', 'token.moved', 'token.arrived', 'damage.taken', 'healed', 'condition.added', 'condition.removed', 'death_save.made', 'concentration.ended', 'spell.ended'], params: { who: 'who', amount: 'number or dice', heal: 'yes/no' } },
  set_initiative: { label: 'Set a creature’s initiative (or add to it with add: true)', on: ['initiative.rolled', 'turn.start', 'turn.end'], params: { who: 'who', amount: 'number or dice', add: 'yes/no' } },
  start_fight: { label: 'Start a fight on this map with every creature on it that isn’t hidden (nothing if one is on)', on: ['token.moved', 'token.arrived', 'map.brought'], params: { reason: 'text' } },
  give_item: { label: 'Give a player’s character an item (the DM’s own item of that name, else a plain one)', on: null, params: { who: 'who', item: 'text', qty: 'number', text: 'text' } },
  give_coins: { label: 'Give a player’s character coins (a negative amount takes them, if they have enough)', on: null, params: { who: 'who', amount: 'number or dice', coin: 'cp, sp, ep, gp or pp' } },
  sheet_bonus: { label: 'Add to one of a character’s numbers on their sheet', on: ['sheet'], params: { stat: 'one of SHEET_STATS', amount: 'number', reason: 'text' } },
  script: { label: 'Run a short script that returns more actions (not at sheet)', on: null, params: { code: 'javascript' } },
};

/** The sheet numbers a module can add to (sheet_bonus), as the sheet's own effects (shared/sheet.js). */
export const SHEET_STATS = {
  ac: 'Armour Class', speed: 'Speed (feet)', initiative: 'Initiative', hp_max: 'Hit point maximum', saves: 'Every saving throw',
  'save.str': 'Strength saves', 'save.dex': 'Dexterity saves', 'save.con': 'Constitution saves', 'save.int': 'Intelligence saves', 'save.wis': 'Wisdom saves', 'save.cha': 'Charisma saves',
  spell_dc: 'Spell save DC', spell_attack: 'Spell attack bonus',
};

export const AUDIENCES = { table: 'Everyone', dm: 'Only the DM', owner: 'The creature’s player and the DM' };
export const FIELD_TYPES = { number: 'A number', counter: 'A number with a most', check: 'A tick box', text: 'Text', list: 'A list of lines' };
export const FIELD_ON = { character: 'Each player character', creature: 'Each creature on a map', campaign: 'The campaign (one value)' };
export const FIELD_SEE = { owner: 'The player and the DM', party: 'Everyone', dm: 'Only the DM' };

export class ModuleError extends Error {
  constructor(problems) {
    super(problems.join(' '));
    this.problems = problems;
  }
}

const text = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const slug = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Dice notation, or a whole number (as text). Throws the dice library's message when it's neither. */
function diceOrNumber(v, where) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  const s = String(v ?? '').trim();
  if (/^-?\d+$/.test(s)) return Number(s);
  try {
    return parseRoll(s).notation;
  } catch (err) {
    throw new ModuleError([`${where}: ${err.message}`]);
  }
}

const COMPARE = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte'];

/** Check a condition's shape (the operators and paths it uses); returns it cleaned. */
function checkCondition(c, where, problems, depth = 0) {
  if (depth > 8) { problems.push(`${where}: nested too deeply.`); return true; }
  if (c === true || c === false || c == null) return c ?? true;
  if (!isObj(c)) { problems.push(`${where}: a condition is an object like { "eq": [{ "var": "attack.natural" }, 20] }.`); return true; }
  const [op, ...more] = Object.keys(c);
  if (more.length) { problems.push(`${where}: one operator per condition (found ${Object.keys(c).join(', ')}); wrap several in "all".`); return true; }
  const v = c[op];
  if (op === 'all' || op === 'any') {
    if (!Array.isArray(v)) { problems.push(`${where}.${op}: a list of conditions.`); return true; }
    return { [op]: v.slice(0, 20).map((x, i) => checkCondition(x, `${where}.${op}[${i}]`, problems, depth + 1)) };
  }
  if (op === 'not') return { not: checkCondition(v, `${where}.not`, problems, depth + 1) };
  if (op === 'var') return { var: checkPath(v, `${where}.var`, problems) };
  if (op === 'setting') return { setting: slug(v) };
  if (op === 'chance') {
    const n = Number(v);
    if (!(n >= 0 && n <= 100)) problems.push(`${where}.chance: a percentage from 0 to 100.`);
    return { chance: Math.max(0, Math.min(100, n || 0)) };
  }
  if (op === 'script') {
    if (typeof v !== 'string' || !v.trim()) problems.push(`${where}.script: the code, as text.`);
    return { script: String(v ?? '').slice(0, MAX_SCRIPT) };
  }
  if (COMPARE.includes(op) || op === 'has' || op === 'in') {
    if (!Array.isArray(v) || v.length !== 2) { problems.push(`${where}.${op}: two things to compare, in a list.`); return true; }
    return { [op]: v.map((x, i) => checkOperand(x, `${where}.${op}[${i}]`, problems)) };
  }
  problems.push(`${where}: unknown operator "${op}" (use all, any, not, eq, ne, gt, gte, lt, lte, has, in, var, setting, chance or script).`);
  return true;
}

function checkOperand(x, where, problems) {
  if (isObj(x)) {
    if ('var' in x) return { var: checkPath(x.var, `${where}.var`, problems) };
    if ('setting' in x) return { setting: slug(x.setting) };
    problems.push(`${where}: a value, { "var": "…" } or { "setting": "…" }.`);
    return null;
  }
  if (Array.isArray(x)) return x.slice(0, 50).map((y) => (isObj(y) ? null : y));
  return x;
}

// Every group of facts an event can have (FACTS), plus `table` (a table row's roll) and `event`.
const ROOTS = [...Object.keys(FACTS), 'table', 'event'];
function checkPath(p, where, problems) {
  const s = String(p ?? '').trim();
  if (!/^[a-z_][a-z0-9_]*(\.[a-z0-9_]+){0,4}$/i.test(s)) problems.push(`${where}: "${s}" isn't a fact's name (like attack.natural or target.conditions).`);
  else if (!ROOTS.includes(s.split('.')[0])) problems.push(`${where}: "${s}" starts with an unknown group (use ${ROOTS.join(', ')}).`);
  return s;
}

/** Check one action, at this event; returns it cleaned. */
function checkAction(a, where, event, mod, problems) {
  if (!isObj(a)) { problems.push(`${where}: an action is an object like { "message": { "text": "…" } }.`); return null; }
  const [kind, ...more] = Object.keys(a);
  if (more.length) { problems.push(`${where}: one action per object (found ${Object.keys(a).join(', ')}).`); return null; }
  const def = ACTIONS[kind];
  if (!def) { problems.push(`${where}: unknown action "${kind}" (use ${Object.keys(ACTIONS).join(', ')}).`); return null; }
  if (def.on && !def.on.includes(event)) { problems.push(`${where}: "${kind}" only works at ${def.on.join(' or ')}, not ${event}.`); return null; }
  // The sheet is worked out on the page too, so only sheet_bonus there: no messages, rolls, fields or scripts.
  if (event === 'sheet' && kind !== 'sheet_bonus') { problems.push(`${where}: only sheet_bonus works at sheet.`); return null; }
  const p = isObj(a[kind]) ? a[kind] : kind === 'script' ? { code: a[kind] } : {};
  const who = (v, fallback) => {
    const w = String(v ?? fallback ?? '');
    const allowed = EVENTS[event].who;
    if (!allowed.length) { problems.push(`${where}: ${event} has no creature to act on.`); return null; }
    if (!allowed.includes(w)) { problems.push(`${where}.who: one of ${allowed.join(', ')} at ${event} (not "${w}").`); return allowed[0]; }
    return w;
  };
  const to = (v) => (String(v ?? 'table') in AUDIENCES ? String(v ?? 'table') : (problems.push(`${where}.to: one of ${Object.keys(AUDIENCES).join(', ')}.`), 'table'));
  const field = (v) => {
    const f = slug(v);
    if (!mod.fields[f]) problems.push(`${where}.field: "${v}" isn't one of the module's fields (${Object.keys(mod.fields).join(', ') || 'it has none'}).`);
    return f;
  };
  const defaultWho = EVENTS[event].who[0];
  try {
    switch (kind) {
      case 'advantage': case 'disadvantage': case 'cancel':
        return { [kind]: { reason: text(p.reason, 120) } };
      case 'add_to_roll':
        return { add_to_roll: { amount: diceOrNumber(p.amount, `${where}.amount`), reason: text(p.reason, 120) } };
      case 'sheet_bonus': {
        const stat = String(p.stat ?? '');
        if (!(stat in SHEET_STATS)) problems.push(`${where}.stat: one of ${Object.keys(SHEET_STATS).join(', ')}.`);
        const n = Math.round(Number(p.amount));
        if (!Number.isFinite(n) || Math.abs(n) > 30) problems.push(`${where}.amount: a whole number from -30 to 30.`);
        return { sheet_bonus: { stat, amount: Number.isFinite(n) ? Math.max(-30, Math.min(30, n)) : 0, reason: text(p.reason, 120) } };
      }
      case 'add_to_hit': {
        const n = Math.round(Number(p.amount));
        if (!Number.isFinite(n) || Math.abs(n) > 20) problems.push(`${where}.amount: a whole number from -20 to 20.`);
        return { add_to_hit: { amount: Number.isFinite(n) ? Math.max(-20, Math.min(20, n)) : 0, reason: text(p.reason, 120) } };
      }
      case 'add_damage':
        return { add_damage: { dice: String(diceOrNumber(p.dice, `${where}.dice`)), type: slug(p.type).replace(/_/g, ' '), reason: text(p.reason, 120) } };
      case 'crit_on': {
        const n = Math.round(Number(p.at));
        if (!(n >= 2 && n <= 20)) problems.push(`${where}.at: a natural roll from 2 to 20.`);
        return { crit_on: { at: Math.max(2, Math.min(20, n || 20)) } };
      }
      case 'ask_ai':
        if (!text(p.prompt)) problems.push(`${where}.prompt: what to ask the AI for.`);
        return { ask_ai: { prompt: text(p.prompt, 600), to: to(p.to), ...(p.who && { who: who(p.who) }) } };
      case 'message':
        if (!text(p.text)) problems.push(`${where}.text: what to say.`);
        return { message: { text: text(p.text, 500), to: to(p.to) } };
      case 'roll':
        return { roll: { dice: String(diceOrNumber(p.dice, `${where}.dice`)), label: text(p.label, 80), to: to(p.to) } };
      case 'roll_table': {
        const t = slug(p.table);
        if (!mod.tables[t]) problems.push(`${where}.table: "${p.table}" isn't one of the module's tables (${Object.keys(mod.tables).join(', ') || 'it has none'}).`);
        return { roll_table: { table: t, who: EVENTS[event].who.length ? who(p.who, defaultWho) : null, to: to(p.to) } };
      }
      case 'set_field': {
        const f = field(p.field);
        return { set_field: { field: f, who: mod.fields[f]?.on === 'campaign' ? null : who(p.who, defaultWho), value: p.value ?? null } };
      }
      case 'add_field': {
        const f = field(p.field);
        return { add_field: { field: f, who: mod.fields[f]?.on === 'campaign' ? null : who(p.who, defaultWho), amount: diceOrNumber(p.amount ?? 1, `${where}.amount`) } };
      }
      case 'add_condition': case 'remove_condition': {
        const c = String(p.condition ?? '').toLowerCase();
        if (!CONDITIONS.includes(c)) problems.push(`${where}.condition: one of ${CONDITIONS.join(', ')}.`);
        return { [kind]: { who: who(p.who, defaultWho), condition: c } };
      }
      case 'set_initiative':
        return { set_initiative: { who: who(p.who, defaultWho), amount: diceOrNumber(p.amount, `${where}.amount`), add: !!p.add } };
      case 'give_item': {
        if (!text(p.item)) problems.push(`${where}.item: the item's name.`);
        const q = Math.round(Number(p.qty ?? 1));
        if (!(q >= 1 && q <= 100)) problems.push(`${where}.qty: how many, 1 to 100.`);
        return { give_item: { who: who(p.who, defaultWho), item: text(p.item, 80), qty: Math.max(1, Math.min(100, q || 1)), text: text(p.text, 500) } };
      }
      case 'give_coins': {
        const coin = String(p.coin ?? 'gp');
        if (!['cp', 'sp', 'ep', 'gp', 'pp'].includes(coin)) problems.push(`${where}.coin: one of cp, sp, ep, gp, pp.`);
        return { give_coins: { who: who(p.who, defaultWho), amount: diceOrNumber(p.amount, `${where}.amount`), coin } };
      }
      case 'start_fight':
        return { start_fight: { reason: text(p.reason, 120) } };
      case 'change_hp':
        return { change_hp: { who: who(p.who, defaultWho), amount: diceOrNumber(p.amount, `${where}.amount`), heal: !!p.heal } };
      case 'script':
        if (typeof p.code !== 'string' || !p.code.trim()) problems.push(`${where}.code: the script, as text.`);
        return { script: { code: String(p.code ?? '').slice(0, MAX_SCRIPT) } };
      default:
        return null;
    }
  } catch (err) {
    if (err instanceof ModuleError) problems.push(...err.problems);
    else throw err;
    return null;
  }
}

function checkField(key, f, problems) {
  const where = `fields.${key}`;
  if (!isObj(f)) { problems.push(`${where}: a field is an object with on, type and label.`); return null; }
  const on = String(f.on ?? 'character');
  const type = String(f.type ?? 'number');
  if (!(on in FIELD_ON)) problems.push(`${where}.on: one of ${Object.keys(FIELD_ON).join(', ')}.`);
  if (!(type in FIELD_TYPES)) problems.push(`${where}.type: one of ${Object.keys(FIELD_TYPES).join(', ')}.`);
  const see = String(f.see ?? 'owner');
  return {
    on: on in FIELD_ON ? on : 'character',
    type: type in FIELD_TYPES ? type : 'number',
    label: text(f.label, 60) || key.replace(/_/g, ' '),
    see: see in FIELD_SEE ? see : 'owner',
    // A player may change their own character's value on the sheet (hero points they spend by hand).
    player_edits: !!f.player_edits,
    // Shown on the token on the map (a creature's, or a character's on their token), to whoever may see the field.
    badge: !!f.badge,
    max: f.max == null || f.max === '' ? null : Math.round(Number(f.max)) || 0,
    start: f.start ?? (type === 'check' ? false : type === 'list' ? [] : type === 'text' ? '' : 0),
  };
}

function checkTable(key, t, problems) {
  const where = `tables.${key}`;
  if (!isObj(t)) { problems.push(`${where}: a table is an object with dice and rows.`); return null; }
  let dice = '1d20';
  try {
    dice = parseRoll(String(t.dice ?? '1d20')).notation;
  } catch (err) { problems.push(`${where}.dice: ${err.message}`); }
  const rows = (Array.isArray(t.rows) ? t.rows : []).slice(0, MAX_TABLE_ROWS).map((r, i) => {
    const range = Array.isArray(r?.range) ? r.range.map(Number) : [Number(r?.range ?? r?.roll ?? i + 1), Number(r?.range ?? r?.roll ?? i + 1)];
    if (!Number.isFinite(range[0]) || !Number.isFinite(range[1] ?? range[0])) problems.push(`${where}.rows[${i}].range: [from, to].`);
    const row = { range: [range[0], range[1] ?? range[0]], text: text(r?.text, 400) };
    if (r?.then) row.then = Array.isArray(r.then) ? r.then : [r.then];
    return row;
  });
  if (!rows.length) problems.push(`${where}.rows: at least one row.`);
  return { label: text(t.label, 60) || key.replace(/_/g, ' '), dice, rows };
}

function checkSetting(key, s, problems) {
  if (!isObj(s)) { problems.push(`settings.${key}: a setting is an object with label, type and value.`); return null; }
  const type = ['choice', 'number', 'check', 'text'].includes(s.type) ? s.type : typeof s.value === 'boolean' ? 'check' : typeof s.value === 'number' ? 'number' : 'text';
  const options = type === 'choice' ? (Array.isArray(s.options) ? s.options.map((o) => text(o, 40)).filter(Boolean).slice(0, 12) : []) : null;
  if (type === 'choice' && !options.length) problems.push(`settings.${key}.options: the choices.`);
  let value = s.value;
  if (type === 'check') value = !!value;
  else if (type === 'number') value = Number(value) || 0;
  else if (type === 'choice') value = options.includes(value) ? value : options[0] ?? '';
  else value = text(value, 200);
  return { label: text(s.label, 80) || key.replace(/_/g, ' '), type, ...(options && { options }), value };
}

/**
 * Check a module and clean it: unknown events, actions, operators, fields or tables are problems, listed in
 * words the DM and the module builder can act on. Returns { module, problems } (module is usable only when
 * problems is empty). `keep` keeps the id, version, enabled and order of a module already saved.
 */
/** Where a module's page panel can go (PAGE_API panel). */
export const PANEL_PLACES = { sheet: 'The character sheet tab', map: 'Over the map', ask: 'The Ask tab', notes: 'The Notes tab', handouts: 'The Handouts tab', float: 'A box floating on every tab' };
export const PAGE_WHO = { everyone: 'Everyone', players: 'Only players', dm: 'Only the DM' };
export const MAX_PAGE_CSS = 20_000;
export const MAX_PAGE_SCRIPT = 30_000;

/**
 * What a module's page script gets (`app`), for the DM and the module builder. It runs in each viewer's browser
 * (`page.who`), after the page loads and again when the module changes; it only shows things: what it does goes
 * through the module's fields and buttons, which the server checks.
 */
export const PAGE_API = {
  'app.module': '{ id, key, name, settings (their values) }',
  'app.me': '{ user_id, is_dm, campaign_id }',
  'app.h(tag, attrs, ...children)': 'make an element (attrs: class, style, onclick…)',
  'app.panel(where, title)': `a box to fill, where: ${Object.keys(PANEL_PLACES).join(', ')}; returns the element`,
  'app.fields()': 'a promise: { values: { "<key>": { field: value } }, characters: [{ key, user_id, name }] } (what this viewer may see)',
  'app.setField(key, field, value)': 'a promise: change a field (the server checks who may)',
  'app.press(button, user_id?)': 'a promise: press one of the module’s buttons → { notes }',
  'app.on(what, fn)': 'what: message (this module’s, { text, to }), data (its fields changed), tab ({ tab }), map ({ id })',
  'app.toast(text)': 'a short message at the top of the screen',
  'app.onStop(fn)': 'called when the module is switched off or changed (remove what you added outside your panels)',
};

/** A module's page part: { css, script, who }. The script is only compiled here (a syntax check), never run. */
function checkPage(p, problems) {
  if (!isObj(p)) { problems.push('page: an object with css and/or script.'); return null; }
  const css = String(p.css ?? '');
  const script = String(p.script ?? '');
  if (css.length > MAX_PAGE_CSS) problems.push(`page.css: at most ${MAX_PAGE_CSS} characters.`);
  if (script.length > MAX_PAGE_SCRIPT) problems.push(`page.script: at most ${MAX_PAGE_SCRIPT} characters.`);
  if (/<\/style/i.test(css)) problems.push('page.css: plain CSS (no </style>).');
  if (script.trim()) {
    try {
      // The body of an async function (it may await), as the page runs it.
      const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
      new AsyncFunction('app', script);
    } catch (err) {
      // Only a syntax error counts (a page whose rules forbid compiling here can't check: the server does).
      if (err instanceof SyntaxError) problems.push(`page.script: ${err.message}`);
    }
  }
  const who = String(p.who ?? 'everyone');
  if (!(who in PAGE_WHO)) problems.push(`page.who: one of ${Object.keys(PAGE_WHO).join(', ')}.`);
  if (!css.trim() && !script.trim()) return null;
  return { css: css.slice(0, MAX_PAGE_CSS), script: script.slice(0, MAX_PAGE_SCRIPT), who: who in PAGE_WHO ? who : 'everyone' };
}

export function checkModule(x, { keep = null } = {}) {
  const problems = [];
  if (!isObj(x)) return { module: null, problems: ['A module is a JSON object.'] };
  const name = text(x.name, 60);
  if (!name) problems.push('name: the module needs a name.');
  const mod = {
    key: slug(x.key ?? x.id ?? name) || 'module',
    name: name || 'Module',
    summary: text(x.summary, 600),
    api: MODULE_API,
    fields: {},
    tables: {},
    settings: {},
    buttons: [],
    rules: [],
  };
  for (const [k, f] of Object.entries(isObj(x.fields) ? x.fields : {}).slice(0, 20)) {
    const c = checkField(slug(k), f, problems);
    if (c) mod.fields[slug(k)] = c;
  }
  for (const [k, t] of Object.entries(isObj(x.tables) ? x.tables : {}).slice(0, 10)) {
    const c = checkTable(slug(k), t, problems);
    if (c) mod.tables[slug(k)] = c;
  }
  for (const [k, s] of Object.entries(isObj(x.settings) ? x.settings : {}).slice(0, 12)) {
    const c = checkSetting(slug(k), s, problems);
    if (c) mod.settings[slug(k)] = c;
  }
  for (const [i, b] of (Array.isArray(x.buttons) ? x.buttons : []).slice(0, 8).entries()) {
    const id = slug(b?.id ?? b?.label) || `button_${i + 1}`;
    const who = ['player', 'dm'].includes(b?.who) ? b.who : 'player';
    if (!text(b?.label)) problems.push(`buttons[${i}].label: what the button says.`);
    mod.buttons.push({ id, label: text(b?.label, 40) || 'Press', who, ...(b?.confirm && { confirm: text(b.confirm, 120) }) });
  }
  if (x.page != null) {
    const page = checkPage(x.page, problems);
    if (page) mod.page = page;
  }
  const rules = Array.isArray(x.rules) ? x.rules : [];
  if (rules.length > MAX_RULES) problems.push(`rules: at most ${MAX_RULES}.`);
  for (const [i, r] of rules.slice(0, MAX_RULES).entries()) {
    const where = `rules[${i}]`;
    if (!isObj(r)) { problems.push(`${where}: a rule is an object with when, if and do.`); continue; }
    const when = String(r.when ?? '');
    if (!EVENTS[when]) { problems.push(`${where}.when: unknown event "${when}" (use ${Object.keys(EVENTS).join(', ')}).`); continue; }
    const rule = { when, if: checkCondition(r.if ?? true, `${where}.if`, problems), do: [] };
    if (when === 'sheet' && JSON.stringify(rule.if).includes('"script"')) problems.push(`${where}.if: no scripts at sheet (the sheet is worked out on the page too).`);
    if (when === 'button.pressed') {
      rule.button = slug(r.button);
      if (!mod.buttons.some((b) => b.id === rule.button)) problems.push(`${where}.button: which of the module's buttons (${mod.buttons.map((b) => b.id).join(', ') || 'it has none'}).`);
    }
    const doing = Array.isArray(r.do) ? r.do : r.do ? [r.do] : [];
    if (!doing.length) problems.push(`${where}.do: at least one action.`);
    for (const [j, a] of doing.slice(0, MAX_ACTIONS_PER_RULE).entries()) {
      const c = checkAction(a, `${where}.do[${j}]`, when, mod, problems);
      if (c) rule.do.push(c);
    }
    if (r.note) rule.note = text(r.note, 200);
    mod.rules.push(rule);
  }
  // A table row's `then`: actions run after that row comes up, at the event the table was rolled at (checked there).
  for (const [k, t] of Object.entries(mod.tables)) {
    for (const [i, row] of t.rows.entries()) {
      if (!row.then) continue;
      const events = mod.rules.filter((r) => r.do.some((a) => a.roll_table?.table === k)).map((r) => r.when);
      const at = events[0] ?? 'button.pressed';
      row.then = row.then.slice(0, 6).map((a, j) => checkAction(a, `tables.${k}.rows[${i}].then[${j}]`, at, mod, problems)).filter(Boolean);
    }
  }
  if (keep) Object.assign(mod, { id: keep.id, enabled: keep.enabled, order: keep.order });
  return { module: mod, problems };
}

/** checkModule, throwing a ModuleError with every problem. */
export function normalizeModule(x, opts) {
  const { module, problems } = checkModule(x, opts);
  if (problems.length) throw new ModuleError(problems);
  return module;
}

// ---------- running rules ----------

/** A fact by its path ("attack.natural", "target.fields.injuries"); undefined when it isn't there. */
export function factAt(facts, path) {
  let v = facts;
  for (const part of String(path).split('.')) {
    if (v == null) return undefined;
    v = v[part];
  }
  return v;
}

const value = (x, ctx) => {
  if (isObj(x) && 'var' in x) return factAt(ctx.facts, x.var);
  if (isObj(x) && 'setting' in x) return ctx.facts.settings?.[x.setting];
  return x;
};
const num = (v) => (typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : Number(v));
const same = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b || (a != null && b != null && num(a) === num(b) && !Number.isNaN(num(a))));

/**
 * Is a condition true for these facts? ctx: { facts, random(sides), runScript(code, facts) → value }.
 */
export function evaluate(cond, ctx) {
  if (cond === true || cond == null) return true;
  if (cond === false) return false;
  const [op] = Object.keys(cond);
  const v = cond[op];
  switch (op) {
    case 'all': return v.every((c) => evaluate(c, ctx));
    case 'any': return v.some((c) => evaluate(c, ctx));
    case 'not': return !evaluate(v, ctx);
    case 'var': return !!factAt(ctx.facts, v) && !(Array.isArray(factAt(ctx.facts, v)) && !factAt(ctx.facts, v).length);
    case 'setting': return !!ctx.facts.settings?.[v];
    case 'chance': return ctx.random(100) <= v;
    case 'script': return !!ctx.runScript(v, ctx.facts, { condition: true });
    case 'eq': return same(value(v[0], ctx), value(v[1], ctx));
    case 'ne': return !same(value(v[0], ctx), value(v[1], ctx));
    case 'gt': return num(value(v[0], ctx)) > num(value(v[1], ctx));
    case 'gte': return num(value(v[0], ctx)) >= num(value(v[1], ctx));
    case 'lt': return num(value(v[0], ctx)) < num(value(v[1], ctx));
    case 'lte': return num(value(v[0], ctx)) <= num(value(v[1], ctx));
    case 'has': {
      const list = value(v[0], ctx);
      const x = value(v[1], ctx);
      return Array.isArray(list) ? list.some((y) => same(y, x)) : typeof list === 'string' && typeof x === 'string' && list.toLowerCase().includes(x.toLowerCase());
    }
    case 'in': {
      const x = value(v[0], ctx);
      const list = value(v[1], ctx);
      return Array.isArray(list) && list.some((y) => same(y, x));
    }
    default: return false;
  }
}

/** "{target.name} falls" with the facts filled in; a missing fact becomes "". */
export function fillIn(textIn, facts) {
  return String(textIn ?? '').replace(/\{([a-z_][a-z0-9_.]*)\}/gi, (_, p) => {
    const v = factAt(facts, p);
    if (v == null) return '';
    if (Array.isArray(v)) return v.join(', ');
    if (typeof v === 'object') return '';
    return String(v);
  });
}

/** Roll a module's dice or take its number. */
export function rollAmount(amount, random) {
  if (typeof amount === 'number') return { total: amount, result: null };
  const result = rollDice(parseRoll(String(amount)), { mode: 'normal', random });
  return { total: result.total, result };
}

/** The row of a table that a total lands on (the nearest end when it's off the table). */
export function tableRow(table, total) {
  return table.rows.find((r) => total >= r.range[0] && total <= r.range[1])
    ?? (total < Math.min(...table.rows.map((r) => r.range[0])) ? table.rows[0] : table.rows.at(-1));
}

/**
 * The actions a module's rules call for at this event, in order: [{ kind, ...params, rule (its index), module
 * (its key) }]. Texts are filled in from the facts. A script action's returned actions are checked like a
 * module's own (an action the event can't take is dropped, with a problem noted). ctx: { facts, random,
 * runScript, button? }. Returns { actions, problems }.
 */
export function runModule(mod, event, ctx) {
  const actions = [];
  const problems = [];
  const facts = { ...ctx.facts, settings: Object.fromEntries(Object.entries(mod.settings ?? {}).map(([k, s]) => [k, s.value])), event };
  const run = { ...ctx, facts };
  for (const [i, rule] of mod.rules.entries()) {
    if (rule.when !== event) continue;
    if (event === 'button.pressed' && rule.button !== ctx.button) continue;
    let ok = false;
    try {
      ok = evaluate(rule.if, run);
    } catch (err) {
      problems.push(`rules[${i}].if: ${err.message}`);
    }
    if (!ok) continue;
    for (const a of rule.do) {
      const [kind] = Object.keys(a);
      if (kind === 'script') {
        let out;
        try {
          out = ctx.runScript(a.script.code, facts, { condition: false });
        } catch (err) {
          problems.push(`rules[${i}] script: ${err.message}`);
          continue;
        }
        for (const [j, more] of (Array.isArray(out) ? out : out ? [out] : []).slice(0, MAX_ACTIONS_PER_RULE).entries()) {
          const p = [];
          const c = isObj(more) && Object.keys(more)[0] !== 'script' ? checkAction(more, `rules[${i}] script result[${j}]`, event, mod, p) : null;
          if (!c) p.push(`rules[${i}] script result[${j}]: not an action this event can take.`);
          problems.push(...p);
          if (c && !p.length) actions.push(fill(c, facts, i, mod));
        }
        continue;
      }
      actions.push(fill(a, facts, i, mod));
    }
  }
  return { actions, problems };
}

function fill(a, facts, rule, mod) {
  const [kind] = Object.keys(a);
  const p = { ...a[kind] };
  for (const k of ['text', 'reason', 'label', 'prompt']) if (typeof p[k] === 'string') p[k] = fillIn(p[k], facts);
  return { kind, ...p, rule, module: mod.key };
}

/**
 * What a module is, in a few lines for people: its rules as "When …: …", its fields and buttons. For the DM's
 * list, and for Ask (a player asking how a house rule works).
 */
export function describeModule(mod) {
  const lines = [];
  if (mod.summary) lines.push(mod.summary);
  for (const r of mod.rules) {
    const what = r.do.map((a) => ACTIONS[Object.keys(a)[0]]?.label.toLowerCase()).filter(Boolean).join(', ');
    lines.push(`${EVENTS[r.when].label}${r.button ? ` (${mod.buttons.find((b) => b.id === r.button)?.label ?? r.button})` : ''}${r.if === true ? '' : ', when its condition holds'}: ${what}${r.note ? ` (${r.note})` : ''}.`);
  }
  const fields = Object.values(mod.fields).map((f) => f.label);
  if (fields.length) lines.push(`Keeps: ${fields.join(', ')}.`);
  if (mod.page) lines.push(`Changes the page (${[mod.page.css && 'its own look', mod.page.script && 'a script'].filter(Boolean).join(' and ')}), for ${PAGE_WHO[mod.page.who].toLowerCase()}.`);
  return lines;
}

/**
 * A fingerprint of what the engine offers (events, facts, actions and their parameters, sheet stats, the page's
 * `app`): it changes whenever the app's module vocabulary does, so the server knows to check every module again
 * after an update (server/src/modules/repair.js).
 */
export const ENGINE_VERSION = (() => {
  const text = JSON.stringify({
    api: MODULE_API,
    events: Object.entries(EVENTS).map(([k, e]) => [k, e.who, e.facts, !!e.before]),
    facts: Object.keys(FACTS),
    actions: Object.entries(ACTIONS).map(([k, a]) => [k, a.on, Object.keys(a.params)]),
    sheet: Object.keys(SHEET_STATS),
    page: Object.keys(PAGE_API),
    panels: Object.keys(PANEL_PLACES),
    fields: [Object.keys(FIELD_TYPES), Object.keys(FIELD_ON), Object.keys(FIELD_SEE)],
  });
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${MODULE_API}.${hash.toString(16).padStart(8, '0')}`;
})();
