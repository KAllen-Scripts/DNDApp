/**
 * Things on a sheet that last a while, run out on the campaign's clock (minutes since day 1 began, the
 * DM's clock in settings): a concentration spell (Fly for 10 minutes), a spell cast with a long duration
 * (Mage Armor for 8 hours), a Wild Shape form (hours equal to half the druid level) and a companion whose
 * "until" is a time ("1 hour"). Each is a timer on the sheet, `timers: [{ id, kind, name, ref, ends }]`.
 *
 * The server starts them when a save starts the thing (stampTimers: concentration set, a form taken, a
 * companion added) or a spell is cast (spellTimer), and ends them when the clock passes `ends`
 * (expireTimers: concentration cleared, the form dropped, the companion gone, a Fly spell's flying stopped).
 * Only the clock moving ends anything: a fight that isn't timed changes nothing.
 */
import { str, int, newId } from './clean.js';

export const TIMER_KINDS = ['concentration', 'spell', 'wild_shape', 'companion'];
const MAX_TIMERS = 30;
/** Spells cast without concentration get a timer from this long up (shorter ones are a fight's business). */
export const SPELL_TIMER_MIN = 10;

/** A duration in words in minutes: "1 hour" 60, "Concentration, up to 10 minutes" 10, "8 hours" 480, "24 hours"; null for instantaneous, rounds, "until dispelled" and the like. */
export function durationMinutes(text) {
  const t = String(text ?? '').toLowerCase();
  const m = t.match(/(\d+)\s*(minute|hour|day)s?/);
  if (!m) return null;
  return Number(m[1]) * { minute: 1, hour: 60, day: 1440 }[m[2]];
}

/** The sheet's timers, cleaned. */
export function normalizeTimers(list) {
  return (Array.isArray(list) ? list : []).flatMap((t) => {
    const kind = TIMER_KINDS.includes(t?.kind) ? t.kind : null;
    const ends = int(t?.ends, { min: 0, max: 1e9 });
    if (!kind || ends == null) return [];
    return [{ id: str(t.id, 64) || newId(), kind, name: str(t.name, 120), ref: str(t.ref, 64), ends }];
  }).slice(-MAX_TIMERS);
}

const druidLevel = (sheet) => (sheet.classes ?? []).filter((c) => /druid/i.test(c.name ?? '')).reduce((n, c) => n + (Number(c.level) || 0), 0);

/**
 * Start and stop timers for what a save changed (before → after), the clock at `now`.
 * @returns the sheet after, with its timers
 */
export function stampTimers(before, after, now) {
  if (now == null) return after;
  let timers = normalizeTimers(after.timers);
  const drop = (kind, ref = null) => { timers = timers.filter((t) => !(t.kind === kind && (ref == null || t.ref === ref))); };
  // Concentration: a new spell starts its own; none ends it.
  if ((before?.concentration ?? '') !== (after.concentration ?? '')) {
    drop('concentration');
    const name = after.concentration ?? '';
    const spell = (after.spells ?? []).find((s) => s.name === name);
    const mins = durationMinutes(spell?.duration);
    if (name && mins) timers.push({ id: newId(), kind: 'concentration', name, ref: spell.id ?? '', ends: now + mins });
  }
  // Wild Shape: hours equal to half the druid level (at least 1).
  const was = before?.wild_shape?.active ?? null;
  const is = after.wild_shape?.active ?? null;
  if (!is) drop('wild_shape');
  else if (!was || was.form !== is.form || !timers.some((t) => t.kind === 'wild_shape')) {
    drop('wild_shape');
    const name = (after.wild_shape.forms ?? []).find((f) => f.id === is.form)?.name ?? 'a beast';
    timers.push({ id: newId(), kind: 'wild_shape', name: `Wild Shape (${name})`, ref: '', ends: now + Math.max(1, Math.floor(druidLevel(after) / 2)) * 60 });
  }
  // Companions with a time in "until".
  const had = new Set((before?.companions ?? []).map((c) => c.id));
  const has = new Set((after.companions ?? []).map((c) => c.id));
  timers = timers.filter((t) => t.kind !== 'companion' || has.has(t.ref));
  for (const c of after.companions ?? []) {
    if (had.has(c.id) || c.expires === 'dawn') continue;
    const mins = durationMinutes(c.until);
    if (mins) timers.push({ id: newId(), kind: 'companion', name: c.name, ref: c.id, ends: now + mins });
  }
  return { ...after, timers: normalizeTimers(timers) };
}

/** A spell just cast without concentration that lasts a while (Mage Armor): its timer added (replacing one for the same spell). */
export function spellTimer(sheet, spell, now) {
  const mins = durationMinutes(spell?.duration);
  if (now == null || spell?.concentration || !mins || mins < SPELL_TIMER_MIN) return sheet;
  const timers = normalizeTimers(sheet.timers).filter((t) => !(t.kind === 'spell' && t.name === spell.name));
  return { ...sheet, timers: [...timers, { id: newId(), kind: 'spell', name: spell.name, ref: spell.id ?? '', ends: now + mins }] };
}

/**
 * The clock is at `now`: what has run out ends. @returns { sheet, ended: [names] }
 */
export function expireTimers(sheet, now) {
  const timers = normalizeTimers(sheet.timers);
  const done = timers.filter((t) => t.ends <= now);
  if (!done.length) return { sheet, ended: [] };
  let out = { ...sheet, timers: timers.filter((t) => t.ends > now) };
  for (const t of done) {
    if (t.kind === 'concentration' && out.concentration === t.name) {
      out = { ...out, concentration: '' };
      // The Fly spell's flight ends with it.
      if (/^fly$/i.test(t.name) && out.flying === 'fly_spell') out = { ...out, flying: '' };
    }
    if (t.kind === 'wild_shape' && out.wild_shape?.active) out = { ...out, wild_shape: { ...out.wild_shape, active: null } };
    if (t.kind === 'companion') out = { ...out, companions: (out.companions ?? []).filter((c) => c.id !== t.ref) };
  }
  return { sheet: out, ended: done.map((t) => t.name) };
}
