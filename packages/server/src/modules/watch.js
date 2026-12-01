/**
 * Campaign modules hear what changed on a map or a character, however it changed (an attack, the DM by hand, a
 * rest, a spell, the sheet): damage taken and healing, conditions on and off, a level gained, a death save, a
 * concentration or a spell ending. The maps and sheets stores tell this watcher each change (before, after);
 * it works out the moments and runs the modules.
 *
 * A player character's hit points and conditions live on their sheet (a token's are copied there), so those are
 * heard from the sheet; any other creature's from its token. What a module does in answer (a condition, hit
 * points) isn't heard again, so modules can't set each other off without end.
 */
import { classKey, computeSheet } from '@dndapp/shared/sheet.js';
import { characterFacts, mapFacts, sheetsFor, tokenFacts } from './facts.js';
import { applyToMap, applyToSheet } from './apply.js';

/** The moments heard here; with none of them in a running module, nothing is worked out. */
export const WATCHED = ['damage.taken', 'healed', 'condition.added', 'condition.removed', 'level.up', 'death_save.made', 'concentration.ended', 'spell.ended'];

const levelOf = (sheet) => (sheet?.classes ?? []).reduce((n, c) => n + (Number(c.level) || 0), 0);

export function createWatcher({ maps, sheets, store, modules }) {
  let busy = false;

  // The watched moments some running module has a rule for (one look at the modules per change).
  const heard = (cid) => {
    if (busy || modules.off) return null;
    const set = new Set(modules.enabled(cid).flatMap((m) => m.module.rules.map((r) => r.when)).filter((e) => WATCHED.includes(e)));
    return set.size ? set : null;
  };

  /** Run the moments (in order); each one's conditions and hit points are done as it goes. */
  function run(cid, moments, by, where, events) {
    busy = true;
    try {
      for (const { event, fx } of moments) {
        if (!events.has(event)) continue;
        const res = modules.emit(cid, event, fx, { by });
        if (where.mapId) applyToMap({ maps, cid, mapId: where.mapId, actions: res.actions, fx, by });
        else applyToSheet({ sheets, cid, actions: res.actions, fx, by });
      }
    } finally {
      busy = false;
    }
  }

  maps.watch((cid, before, after, { by, map }) => {
    const events = heard(cid);
    if (!events) return;
    const moments = [];
    const was = new Map((before.tokens ?? []).map((t) => [t.id, t]));
    const sheetOf = sheetsFor({ sheets, store }, cid);
    const mf = mapFacts(map);
    for (const t of after.tokens ?? []) {
      const old = was.get(t.id);
      // A player's character is heard from their sheet.
      if (!old || (t.kind === 'pc' && t.user_id != null)) continue;
      const creature = () => tokenFacts(map, map.tokens.find((x) => x.id === t.id) ?? t, { sheetOf });
      const hpBefore = old.hp?.current ?? old.hp?.max ?? null;
      const hpAfter = t.hp?.current ?? t.hp?.max ?? null;
      if (hpBefore != null && hpAfter != null && hpBefore !== hpAfter) {
        moments.push({ event: hpAfter < hpBefore ? 'damage.taken' : 'healed', fx: { creature: creature(), change: { amount: Math.abs(hpAfter - hpBefore), before: hpBefore, after: hpAfter }, map: mf } });
      }
      const on = new Set(t.conditions ?? []);
      const off = new Set(old.conditions ?? []);
      for (const c of on) if (!off.has(c)) moments.push({ event: 'condition.added', fx: { creature: creature(), condition: { name: c }, map: mf } });
      for (const c of off) if (!on.has(c)) moments.push({ event: 'condition.removed', fx: { creature: creature(), condition: { name: c }, map: mf } });
      if (off.has('concentrating') && !on.has('concentrating')) {
        const spell = (before.spells ?? []).find((s) => s.caster === t.id && s.concentration);
        moments.push({ event: 'concentration.ended', fx: { creature: creature(), spell: { name: spell?.name ?? '' }, map: mf } });
      }
    }
    const still = new Set((after.spells ?? []).map((s) => s.id));
    for (const s of before.spells ?? []) {
      if (still.has(s.id)) continue;
      const caster = map.tokens.find((x) => x.id === s.caster);
      const creature = caster ? tokenFacts(map, caster, { sheetOf }) : { key: null, user_id: s.user_id ?? null, name: s.caster_name ?? '', kind: null, conditions: [] };
      moments.push({ event: 'spell.ended', fx: { creature, spell: { name: s.name ?? '', level: Number(s.slot) || 0, concentration: !!s.concentration }, map: mf } });
    }
    if (moments.length) run(cid, moments, by, { mapId: map.id }, events);
  });

  sheets.watch((cid, userId, before, after, { by }) => {
    const events = heard(cid);
    if (!events) return;
    const moments = [];
    let facts = null;
    const creature = () => (facts ??= characterFacts({ sheets, store }, cid, userId));
    const hpOf = (sheet, max) => sheet.hp?.current ?? max;
    if ((before.hp?.current ?? null) !== (after.hp?.current ?? null)) {
      const settings = store.getSettings(cid);
      const a = hpOf(before, Number(computeSheet(before, settings).values.hp_max) || null);
      const b = hpOf(after, Number(computeSheet(after, settings).values.hp_max) || null);
      if (a != null && b != null && a !== b) moments.push({ event: b < a ? 'damage.taken' : 'healed', fx: { creature: creature(), change: { amount: Math.abs(b - a), before: a, after: b } } });
    }
    const on = new Set(after.conditions ?? []);
    const off = new Set(before.conditions ?? []);
    for (const c of on) if (!off.has(c)) moments.push({ event: 'condition.added', fx: { creature: creature(), condition: { name: c } } });
    for (const c of off) if (!on.has(c)) moments.push({ event: 'condition.removed', fx: { creature: creature(), condition: { name: c } } });
    if (before.concentration && before.concentration !== after.concentration) moments.push({ event: 'concentration.ended', fx: { creature: creature(), spell: { name: before.concentration } } });
    const was = levelOf(before);
    const now = levelOf(after);
    if (now > was && was > 0) {
      const old = new Map((before.classes ?? []).map((c) => [classKey(c.name ?? ''), Number(c.level) || 0]));
      const up = (after.classes ?? []).find((c) => (Number(c.level) || 0) > (old.get(classKey(c.name ?? '')) ?? 0));
      moments.push({ event: 'level.up', fx: { creature: creature(), level_up: { from: was, to: now, class: up ? classKey(up.name ?? '') : '' } } });
    }
    const ds = (s) => ({ successes: Number(s.death_saves?.successes) || 0, failures: Number(s.death_saves?.failures) || 0 });
    const d0 = ds(before);
    const d1 = ds(after);
    if (d1.successes > d0.successes || d1.failures > d0.failures) {
      moments.push({ event: 'death_save.made', fx: { creature: creature(), death_save: { success: d1.successes > d0.successes, failure: d1.failures > d0.failures, successes: d1.successes, failures: d1.failures, stable: d1.successes >= 3, dead: d1.failures >= 3 } } });
    }
    if (moments.length) run(cid, moments, by, {}, events);
  });
}
