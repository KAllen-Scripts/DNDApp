/**
 * What happened on the maps during a session, for the archivist: fights
 * starting and ending, tokens going down or getting up, doors opened, secret doors found,
 * characters taking stairs to another map, and so on.
 *
 * Attacks, spells, falls and grapples made from the map are told too, once each is settled (the gaps list,
 * 2026-11-30), with what they did: hit or missed, saved or not, damage, conditions; and when the DM undid one.
 * Never the AC, the dice or hit points: the table hears those from the cards.
 *
 * Worked out from the archived change lines (maps/<id>/changes.jsonl), so
 * a rebuild gives the same events. Only maps players could see at the time,
 * and never hidden tokens: the archivist only hears about what the table saw.
 * A map shown only to some players says so on each line ("[seen only by user 3,
 * user 5]"), so what happened there is known only to them.
 */
import { MARCH_HOURS, PACES, TRAVEL_BY, normalizeMap } from '@dndapp/shared/map.js';
import { clockText, durationText } from '@dndapp/shared/settings.js';
import { sessionDateFor } from '../store.js';
import { applyJson } from '../sheets/store.js';

export const MAX_MAP_EVENTS = 300;

const who = (t) => (t.kind === 'pc' ? t.name : `${t.name} (${{ enemy: 'enemy', companion: 'a companion or summon' }[t.kind] ?? 'NPC'})`);
const down = (t) => t.hp?.current != null && t.hp.current <= 0;

/** The events in one change: before -> after (both normalised maps). */
function eventsOf(before, after, reason, calendar = null) {
  const out = [];
  const on = `on "${after.name}"`;
  if (!before.shown) {
    if (after.shown) out.push(`The DM showed the map "${after.name}"${after.description ? ` (${after.description.split('\n')[0].slice(0, 200)})` : ''}${after.brought_at !== before.brought_at ? ' and brought the players there' : ''}.`);
    return out;
  }
  if (after.brought_at && after.brought_at !== before.brought_at) out.push(`The DM brought the players to the map "${after.name}".`);
  if (after.variant !== before.variant) {
    const v = after.variants.find((x) => x.id === after.variant);
    out.push(v ? `The map "${after.name}" changed to its "${v.name}" picture.` : `The map "${after.name}" went back to its usual picture.`);
  }
  if (!before.combat && after.combat) {
    const names = after.tokens.filter((t) => !t.hidden).map(who);
    out.push(`A fight began ${on}${names.length ? `: ${names.join(', ')}` : ''}.`);
  }
  if (before.combat && !after.combat) out.push(`The fight ${on} ended after ${before.combat.round} round${before.combat.round === 1 ? '' : 's'}.`);
  const was = new Map(before.tokens.map((t) => [t.id, t]));
  const arrivedFrom = /^arrived from ([a-f0-9]{10})$/.exec(reason ?? '')?.[1];
  for (const t of after.tokens) {
    if (t.hidden) continue;
    const b = was.get(t.id);
    if (!b) {
      out.push(arrivedFrom ? { arrived: arrivedFrom, text: (from) => `${who(t)} went from "${from}" to "${after.name}".` } : `${who(t)} appeared ${on}.`);
      continue;
    }
    if (b.hidden) out.push(`${who(t)} was revealed ${on}.`);
    if (!down(b) && down(t)) out.push(`${who(t)} went down ${on}.`);
    if (down(b) && !down(t)) out.push(`${who(t)} got back up ${on}.`);
    const added = t.conditions.filter((c) => !b.conditions.includes(c));
    if (added.length) out.push(`${who(t)} became ${added.join(', ')} ${on}.`);
  }
  out.push(...attackEvents(before, after));
  out.push(...travelEvents(before, after, reason, was, calendar));
  const doors = new Map(before.walls.filter((w) => w.door).map((w) => [w.id, w]));
  const opened = after.walls.filter((w) => w.door && w.open && doors.has(w.id) && !doors.get(w.id).open).length;
  if (opened) out.push(`${opened === 1 ? 'A door was' : `${opened} doors were`} opened ${on}.`);
  const found = after.walls.filter((w) => w.secret && w.revealed && doors.get(w.id)?.secret && !doors.get(w.id).revealed).length;
  if (found) out.push(`${found === 1 ? 'A secret door was' : `${found} secret doors were`} found ${on}.`);
  return out;
}

const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

/** What an attack did to one target, in words: "Goblin (enemy): critical hit, 14 slashing damage". */
function attackLine(t) {
  const bits = [];
  if (t.crit) bits.push('critical hit');
  else if (t.hit === true) bits.push('hit');
  else if (t.hit === false) bits.push('missed');
  if (t.save?.contest) bits.push(t.save.success ? 'resisted' : 'lost the contest');
  else if (t.save) bits.push(t.save.check ? (t.save.success ? 'broke free' : 'failed the check') : t.save.success ? 'saved' : 'failed the save');
  if (t.conditions?.length) bits.push(t.conditions.join(', '));
  const types = [...new Set((t.rolled ?? []).map((p) => p.type).filter(Boolean))].join(', ');
  if (t.amount > 0 && t.status !== 'skipped') bits.push(t.heal ? `healed ${t.amount}` : `${t.amount}${types ? ` ${types}` : ''} damage`);
  if (t.status === 'skipped') bits.push('the DM didn\'t apply it');
  bits.push(...(t.notes ?? []).filter(Boolean));
  return `${who(t)}${bits.length ? `: ${bits.join(', ')}` : ''}`;
}

/**
 * Attacks (and spells, falls, grapples) from the map, as the archivist hears them: one line each when it's
 * settled (made, or the DM applied the damage it waited for), and when the DM undid one. Hidden creatures
 * aren't named: a hidden attacker is "someone unseen", hidden targets are left out (and an attack only on
 * them isn't told at all).
 */
function attackEvents(before, after) {
  const out = [];
  const on = `on "${after.name}"`;
  const hidden = new Set(after.tokens.filter((t) => t.hidden).map((t) => t.id));
  const was = new Map((before.attacks ?? []).map((e) => [e.id, e]));
  for (const e of after.attacks ?? []) {
    const b = was.get(e.id);
    const settled = e.status === 'done' && (!b || b.status === 'pending');
    const undone = e.status === 'undone' && !!b && b.status !== 'undone';
    if (!settled && !undone) continue;
    const free = e.attacker.id == null;
    const unseen = !free && hidden.has(e.attacker.id);
    const targets = e.targets.filter((t) => !hidden.has(t.id));
    if (!targets.length && (free || unseen)) continue;
    const what = [e.action.name, e.action.slot ? `at ${ORDINAL[e.action.slot] ?? e.action.slot} level` : '', e.action.riders?.length ? `with ${e.action.riders.join(' and ')}` : ''].filter(Boolean).join(' ');
    const by = free ? `${what}${e.attacker.name ? ` (${e.attacker.name})` : ''}` : `${unseen ? 'Someone unseen' : who(e.attacker)} used ${what}`;
    if (undone) {
      out.push(`The DM undid ${free ? what : `${unseen ? 'someone unseen' : e.attacker.name}'s ${what}`}${targets.length ? ` on ${joinNames(targets.map((t) => t.name))}` : ''} ${on}.`);
      continue;
    }
    out.push(`${by} ${on}.${targets.length ? ` ${targets.map(attackLine).join('; ')}.` : ''}`);
  }
  return out;
}

/** Names in a list: "Thorin", "Thorin and Lyra", "Thorin, Lyra and Mira". */
const joinNames = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0]);

/**
 * Journeys on the map (the world's travel): who set off, where to, how far and when they're due, and who
 * arrived or stopped, with the in-game day and time. Those going together are said together.
 */
function travelEvents(before, after, reason, was, calendar) {
  const out = [];
  const on = `on "${after.name}"`;
  const groups = new Map();
  const add = (key, t, text) => {
    if (!groups.has(key)) groups.set(key, { who: [], text });
    groups.get(key).who.push(who(t));
  };
  for (const t of after.tokens) {
    const b = was.get(t.id);
    if (t.hidden || !b) continue;
    const j = t.journey;
    if (j && (!b.journey || b.journey.leaves !== j.leaves || b.journey.arrives !== j.arrives)) {
      const mode = TRAVEL_BY[j.by] ?? TRAVEL_BY.foot;
      const far = j.miles != null ? `${j.miles} miles${j.road_miles ? `, ${j.road_miles} of them ${mode.water ? 'by river' : 'by road'}` : ''}, ` : '';
      const how = [j.by !== 'foot' ? `by ${mode.name.toLowerCase()}` : '', j.hours > MARCH_HOURS && !mode.water ? `pushing on ${j.hours} hours a day` : '', mode.water ? '' : `at a ${PACES[j.pace].name.toLowerCase()} pace`].filter(Boolean).join(', ');
      add(`go:${j.to_name}:${j.leaves}:${j.arrives}`, t, (w) => `${w} set off ${j.to_name ? `for ${j.to_name}` : 'on a journey'} ${on} (${far}${durationText(j.arrives - j.leaves)}${how ? ` ${how}` : ''}; left ${clockText(j.leaves, calendar)}, due ${clockText(j.arrives, calendar)}).`);
    } else if (!j && b.journey) {
      const bj = b.journey;
      const where = bj.to_name ? ` at ${bj.to_name}` : '';
      if (reason === 'journey stopped') add(`stop:${bj.to_name}`, t, (w) => `${w} stopped on the way${bj.to_name ? ` to ${bj.to_name}` : ''} ${on}.`);
      else if (reason === 'clock' || reason === 'arrived') add(`at:${bj.to_name}:${bj.arrives}`, t, (w) => `${w} arrived${where} ${on}${reason === 'clock' ? ` (${clockText(bj.arrives, calendar)})` : ''}.`);
    }
  }
  for (const { who: w, text } of groups.values()) out.push(text(joinNames(w)));
  return out;
}

/**
 * The map events on a session date, as lines "[HH:MM] what happened", in order.
 * @param {{ id: string, entries: object[] }[]} histories  every map's archived change lines
 * @param {{ date: string, rolloverHour: number }} opts  the session's date; changes before rolloverHour count to the day before (as with notes)
 */
export function mapEvents(histories, { date, rolloverHour, calendar = null }) {
  const names = new Map();
  const found = [];
  for (const { id, entries } of histories) {
    let raw = {};
    for (const e of entries) {
      const when = new Date(e.saved_at);
      const today = !Number.isNaN(when.getTime()) && sessionDateFor(when, rolloverHour) === date;
      const before = today ? normalizeMap(structuredClone(raw)) : null;
      raw = applyJson(raw, e.changes);
      if (!today) continue;
      const after = normalizeMap(structuredClone(raw));
      // Shown to nobody in the list: as good as hidden.
      if (after.shown_to && !after.shown_to.length) continue;
      if (before.shown_to && !before.shown_to.length) before.shown = false;
      const only = after.shown_to ? ` [seen only by ${after.shown_to.map((u) => `user ${u}`).join(', ')}]` : '';
      for (const ev of eventsOf(before, after, e.reason, calendar)) found.push({ when, ev: !only ? ev : typeof ev === 'string' ? `${ev}${only}` : { ...ev, text: (from) => `${ev.text(from)}${only}` } });
    }
    names.set(id, normalizeMap(raw).name);
  }
  found.sort((a, b) => a.when - b.when);
  const p = (n) => String(n).padStart(2, '0');
  const lines = found.map(({ when, ev }) => `[${p(when.getHours())}:${p(when.getMinutes())}] ${typeof ev === 'string' ? ev : ev.text(names.get(ev.arrived) ?? 'another map')}`);
  // The same thing over and over (a door opened and closed all evening) only once in a row.
  const out = lines.filter((l, i) => i === 0 || l.slice(8) !== lines[i - 1].slice(8));
  return out.length > MAX_MAP_EVENTS ? [...out.slice(0, MAX_MAP_EVENTS), `(and ${out.length - MAX_MAP_EVENTS} more)`] : out;
}

export const MAX_JOURNEYS = 300;

/**
 * Past and current journeys on the maps (the Timeline's bars, wiki space stage 4d), worked out from the archived
 * change lines and never stored twice: who set off, where to, when they left and arrived (in clock minutes).
 * Those going together are one journey. `forUser`: a player's id, so only maps shown to them when the journey
 * began and tokens not hidden then; null for the DM (every token).
 * @param {{ id: string, entries: object[] }[]} histories  every map's archived change lines
 * @returns {{ id, map_id, map_name, who: string[], to_name, from: {x,y}, to: {x,y}, leaves, arrives, by, done, stopped }[]}
 */
export function mapJourneys(histories, { forUser = null } = {}) {
  const out = [];
  for (const { id, entries } of histories) {
    let raw = {};
    let before = normalizeMap({});
    const open = new Map(); // journey key -> journey
    for (const e of entries) {
      raw = applyJson(raw, e.changes);
      const after = normalizeMap(structuredClone(raw));
      const seen = forUser == null || (after.shown && (!after.shown_to || after.shown_to.includes(forUser)));
      const was = new Map(before.tokens.map((t) => [t.id, t]));
      for (const t of after.tokens) {
        const b = was.get(t.id);
        const j = t.journey;
        const bj = b?.journey;
        if (j && (!bj || bj.leaves !== j.leaves || bj.arrives !== j.arrives)) {
          if (!seen || (forUser != null && (t.hidden || t.hidden_from?.includes(forUser)))) continue;
          const key = `${j.to_name}:${j.leaves}:${j.arrives}`;
          if (!open.has(key)) {
            const journey = { id: `${id}:${j.leaves}:${out.length}`, map_id: id, map_name: after.name, who: [], tokens: new Set(), to_name: j.to_name ?? '', from: j.from, to: j.to, leaves: j.leaves, arrives: j.arrives, by: j.by, done: false, stopped: false };
            open.set(key, journey);
            out.push(journey);
          }
          const g = open.get(key);
          g.who.push(who(t));
          g.tokens.add(t.id);
        } else if (!j && bj) {
          const g = open.get(`${bj.to_name}:${bj.leaves}:${bj.arrives}`);
          if (!g || !g.tokens.has(t.id)) continue;
          g.tokens.delete(t.id);
          if (e.reason === 'journey stopped') g.stopped = true;
          if (!g.tokens.size) g.done = true;
        }
      }
      // A token taken off the map mid-journey ends its part in it.
      for (const [key, g] of open) {
        for (const tid of g.tokens) if (!after.tokens.some((t) => t.id === tid)) g.tokens.delete(tid);
        if (!g.tokens.size) {
          g.done = true;
          open.delete(key);
        }
      }
      before = after;
    }
    const name = normalizeMap(raw).name;
    for (const g of out) if (g.map_id === id) g.map_name = name;
  }
  out.sort((a, b) => a.leaves - b.leaves);
  return out.slice(-MAX_JOURNEYS).map(({ tokens: _t, ...g }) => g);
}
