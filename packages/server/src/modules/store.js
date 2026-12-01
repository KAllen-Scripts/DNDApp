/**
 * Campaign modules (SPEC §6.13, docs/spec/modules.md): the DM's house rules as data (shared/modules.js), kept per
 * campaign like items (library.js: archive first, the whole module after each change, so every version is kept),
 * their fields' values (one entry per module in module_data), and what they did (module_log, database only).
 *
 * `emit` is the engine: the server calls it at each moment a module can join in at (attacks, a creature going down,
 * turns, rests, rolls, buttons). It runs the enabled modules' rules in their order, does what any moment can do
 * itself (messages, rolls, tables, fields) and hands back what only the caller can do (an attack's advantage, a
 * condition on a token, hit points).
 */
import vm from 'node:vm';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createLibrary, isLibraryId } from '../library.js';
import { BadRequestError, NotFoundError, sessionDateFor } from '../store.js';
import { ENGINE_VERSION, EVENTS, MAX_MODULES, ModuleError, checkModule, fillIn, rollAmount, runModule, tableRow } from '@dndapp/shared/modules.js';

/** What each emit may do at most: actions in all, and how deep a table's `then` may chain. */
const MAX_ACTIONS_PER_EVENT = 40;
const MAX_DEPTH = 3;
/** How long a module's script may run, each time. */
export const SCRIPT_MS = 50;
/** How many times an hour a campaign's modules may ask the AI (ask_ai). */
export const AI_PER_HOUR = 30;

/** A module as stored: the checked module plus who made it, from what words, its version and whether it's on. */
export function normalizeStoredModule(x = {}) {
  const module = checkModule(x.module ?? {}).module ?? { key: 'module', name: 'Module', summary: '', api: 1, fields: {}, tables: {}, settings: {}, buttons: [], rules: [] };
  return {
    id: String(x.id),
    // The library lists by name.
    name: module.name,
    module,
    enabled: !!x.enabled,
    order: Number.isFinite(Number(x.order)) ? Number(x.order) : 0,
    version: Math.max(1, Number(x.version) || 1),
    source: {
      made_by: ['dm', 'ai', 'catalogue', 'import'].includes(x.source?.made_by) ? x.source.made_by : 'dm',
      asked: String(x.source?.asked ?? '').slice(0, 2000),
      catalogue: x.source?.catalogue ? String(x.source.catalogue).slice(0, 60) : null,
    },
    note: String(x.note ?? '').slice(0, 300),
    paused: x.paused ? String(x.paused).slice(0, 300) : null,
    created_by: x.created_by ?? null,
    updated_by: x.updated_by ?? x.created_by ?? null,
    created_at: String(x.created_at ?? ''),
    updated_at: String(x.updated_at ?? x.created_at ?? ''),
    removed: !!x.removed,
    // The engine it was last checked against (shared/modules.js ENGINE_VERSION; modules/repair.js).
    checked_with: x.checked_with ? String(x.checked_with).slice(0, 40) : null,
    // The AI tried and couldn't fix it after an update: why (kept until the next version).
    repair_failed: x.repair_failed && Number(x.repair_failed.version) === Math.max(1, Number(x.version) || 1) ? x.repair_failed : null,
    // The page script's first failure for this version (modules.pageError); a new version starts clean.
    page_error: x.page_error && Number(x.page_error.version) === Math.max(1, Number(x.version) || 1) ? x.page_error : null,
  };
}

const normalizeData = (x = {}) => ({
  id: String(x.id),
  name: '',
  values: x.values && typeof x.values === 'object' && !Array.isArray(x.values) ? x.values : {},
  created_at: String(x.created_at ?? ''),
  updated_at: String(x.updated_at ?? x.created_at ?? ''),
  removed: false,
});

/** A field's value made to fit its type (and its most, for a counter). */
export function fitValue(field, v) {
  switch (field.type) {
    case 'check': return !!v;
    case 'text': return String(v ?? '').slice(0, 500);
    case 'list': return (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).map((x) => String(x).slice(0, 300)).slice(-50);
    default: {
      const n = Math.round(Number(v) || 0);
      const top = field.max ?? Infinity;
      return Math.max(field.type === 'counter' ? 0 : -9999, Math.min(top, n));
    }
  }
}

/**
 * Run a module's script: `code` is a function body given `facts` (a copy) and `roll(dice)` (a total), returning
 * a value (a condition) or actions (an action: { "message": { "text": … } } or a list of them). Runs in its own
 * context with a time limit, so a loop can't hang the server; anything it returns is copied out as plain JSON.
 */
export function runScript(code, facts, { random = (sides) => crypto.randomInt(1, sides + 1), timeout = SCRIPT_MS } = {}) {
  const sandbox = {
    facts: JSON.parse(JSON.stringify(facts ?? {})),
    roll: (dice) => rollAmount(String(dice), random).total,
  };
  const out = vm.runInNewContext(`(function (facts, roll) {\n${code}\n})(facts, roll)`, sandbox, { timeout, filename: 'module-script.js' });
  return out === undefined ? undefined : JSON.parse(JSON.stringify(out));
}

export function createModules({ db, archive, store, rolls, off = false, random = (sides) => crypto.randomInt(1, sides + 1) }) {
  const events = new EventEmitter();
  events.setMaxListeners(0);
  const lib = createLibrary({ db, archive, store, folder: 'modules', normalize: normalizeStoredModule, noun: 'module', max: MAX_MODULES });
  const dataLib = createLibrary({ db, archive, store, folder: 'module_data', normalize: normalizeData, noun: 'module data', max: 100_000 });

  const slugOf = (cid) => store.getCampaign(cid).slug;
  const sorted = (list) => [...list].sort((a, b) => a.order - b.order || a.created_at.localeCompare(b.created_at));

  /** A module's field values: { key: { field: value } } (key: "c" for the campaign, "u:<user>" a character, "t:<map>:<token>" a creature). */
  const valuesOf = (cid, id) => {
    try {
      return dataLib.get(cid, id).values;
    } catch {
      return {};
    }
  };
  const writeValues = (cid, id, values) => {
    const now = new Date().toISOString();
    let created = now;
    try { created = dataLib.get(cid, id).created_at; } catch { /* first values */ }
    dataLib.write(cid, { id, values, created_at: created, updated_at: now });
    events.emit('data', { campaign_id: cid, module_id: id });
  };

  /** A field's value for one key, or its start. */
  const fieldValue = (mod, values, key, f) => {
    const field = mod.module.fields[f];
    const v = values[key]?.[f];
    return v === undefined ? fitValue(field, field.start) : fitValue(field, v);
  };
  /** Which fields a key holds: the campaign's; a character's (and creature fields, on their token); a creature's. */
  const kindsFor = (key) => (key === 'c' ? ['campaign'] : String(key).startsWith('u:') ? ['character', 'creature'] : ['creature']);
  const fieldsFor = (mod, values, key) => Object.fromEntries(
    Object.entries(mod.module.fields).filter(([, fd]) => kindsFor(key).includes(fd.on)).map(([f]) => [f, fieldValue(mod, values, key, f)]),
  );

  const log = (cid, moduleId, entry) => {
    db.prepare('INSERT INTO module_log (campaign_id, module_id, at, data) VALUES (?, ?, ?, ?)').run(cid, moduleId, new Date().toISOString(), JSON.stringify(entry));
  };

  // The enabled modules' sheet rules ride on the campaign settings (store.getSettings), so the sheet works them
  // out on the page and the server alike; a change to them is sent as new settings.
  const sheetRules = (cid) => (off ? [] : modules.enabled(cid))
    .map((m) => ({ key: m.module.key, name: m.module.name, settings: m.module.settings, rules: m.module.rules.filter((r) => r.when === 'sheet') }))
    .filter((m) => m.rules.length);
  const sheetSeen = new Map();
  const changed = (cid, out) => {
    // What shows modules' fields (the sheet's House rules box, badges on tokens) fills again.
    events.emit('data', { campaign_id: cid, module_id: null });
    try {
      const now = JSON.stringify(sheetRules(cid));
      if ((sheetSeen.get(cid) ?? '[]') !== now) {
        sheetSeen.set(cid, now);
        store.events.emit('settings', { campaign_id: cid, settings: store.getSettings(cid) });
      }
    } catch { /* the campaign is gone */ }
    return out;
  };
  store.sheetRules = sheetRules;

  // ask_ai: at most AI_PER_HOUR answers a campaign an hour, so a busy rule can't run up the bill.
  const aiCalls = new Map();
  const aiAllowed = (cid) => {
    const now = Date.now();
    const recent = (aiCalls.get(cid) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= AI_PER_HOUR) { aiCalls.set(cid, recent); return false; }
    aiCalls.set(cid, [...recent, now]);
    return true;
  };

  const modules = {
    events,
    sheetRules,
    /** Set by context.js (modules/play.js): (cid, { prompt, module, event, facts, userId }) → the AI's words. */
    askAi: null,
    /** Set by modules/repair.js: (cid, id, page_error) when a page script fails (the AI fixes it). */
    onPageError: null,
    /** The host switched every module off (MODULES=off): nothing runs, except a DM trying one. */
    off,

    list: (cid) => sorted(lib.list(cid)),
    enabled: (cid) => sorted(lib.list(cid).filter((m) => m.enabled && !m.paused)),
    get: (cid, id) => lib.get(cid, id),
    /** Whether a running module has a rule for this event (so a busy moment, a token moving, skips the work). */
    listens: (cid, event) => !off && modules.enabled(cid).some((m) => m.module.rules.some((r) => r.when === event)),
    valuesOf,
    fieldValue,
    fieldsFor,
    kindsFor,

    /** Add a module (off until the DM switches it on). raw: the module's JSON. Throws ModuleError with its problems. */
    create(cid, raw, { by, source = {} }) {
      const { module, problems } = checkModule(raw);
      if (problems.length) throw new ModuleError(problems);
      const all = lib.list(cid);
      return changed(cid, lib.create(cid, { module, enabled: false, order: all.length ? Math.max(...all.map((m) => m.order)) + 1 : 0, version: 1, source, updated_by: by, checked_with: ENGINE_VERSION }, { by }));
    },

    /**
     * Change a module: { module (a new version of its JSON), enabled, order, settings ({ key: value }: the DM's
     * choices), note }. A new version keeps the DM's setting values where the setting is still there.
     */
    update(cid, id, { module: raw, enabled, order, settings, note, source }, { by }) {
      const old = lib.get(cid, id);
      const next = { updated_by: by };
      if (raw !== undefined) {
        const { module, problems } = checkModule(raw);
        if (problems.length) throw new ModuleError(problems);
        for (const [k, s] of Object.entries(module.settings)) {
          const was = old.module.settings[k];
          if (was && was.type === s.type && (s.type !== 'choice' || s.options.includes(was.value))) s.value = was.value;
        }
        Object.assign(next, { module, version: old.version + 1, paused: null, checked_with: ENGINE_VERSION });
        if (source) next.source = { ...old.source, ...source };
      }
      if (settings && typeof settings === 'object') {
        const mod = structuredClone(next.module ?? old.module);
        for (const [k, v] of Object.entries(settings)) {
          const s = mod.settings[k];
          if (!s) throw new BadRequestError(`This module has no setting "${k}".`);
          if (s.type === 'check') s.value = !!v;
          else if (s.type === 'number') s.value = Number(v) || 0;
          else if (s.type === 'choice') {
            if (!s.options.includes(v)) throw new BadRequestError(`${s.label}: pick one of ${s.options.join(', ')}.`);
            s.value = v;
          } else s.value = String(v ?? '').slice(0, 200);
        }
        next.module = mod;
      }
      if (enabled !== undefined) Object.assign(next, { enabled: !!enabled, ...(enabled && { paused: null }) });
      if (order !== undefined) next.order = Number(order) || 0;
      if (note !== undefined) next.note = String(note ?? '').slice(0, 300);
      return changed(cid, lib.update(cid, id, next));
    },

    remove: (cid, id) => changed(cid, lib.remove(cid, id)),

    /** Every version kept (from the archive): [{ version, updated_at, updated_by, name, made_by, asked, module }], newest first. */
    history(cid, id) {
      lib.get(cid, id);
      const out = new Map();
      for (const line of archive.libraryLines(slugOf(cid), 'modules', id)) {
        const m = normalizeStoredModule(line);
        out.set(m.version, { version: m.version, updated_at: m.updated_at, updated_by: m.updated_by, name: m.module.name, made_by: m.source.made_by, asked: m.source.asked, module: m.module });
      }
      return [...out.values()].reverse();
    },

    /** Go back to an earlier version (as a new version, so going back can be undone too). */
    revert(cid, id, version, { by }) {
      const v = modules.history(cid, id).find((h) => h.version === Number(version));
      if (!v) throw new NotFoundError('No such version');
      return modules.update(cid, id, { module: v.module, note: `Back to version ${v.version}` }, { by });
    },

    /** Pause every running module (the DM's "Pause them all"). Returns how many. */
    pauseAll(cid, why) {
      const list = modules.enabled(cid);
      for (const m of list) lib.write(cid, { ...m, paused: why, updated_at: new Date().toISOString() });
      return changed(cid, list.length);
    },

    /** Pause a module that went wrong (its script failed or it hit a limit): it stays off until the DM switches it on. */
    pause(cid, id, why) {
      try {
        const m = lib.get(cid, id);
        lib.write(cid, { ...m, paused: why, updated_at: new Date().toISOString() });
        changed(cid);
        events.emit('message', { campaign_id: cid, module: m.module.name, module_id: m.id, text: `Paused: ${why}`, to: 'dm', user_id: null });
      } catch { /* gone */ }
    },

    /**
     * A module's page script failed in someone's browser: kept on the module (the first for its version), the DM
     * told. Returns whether it was new. err: { message, stack, version, role }.
     */
    pageError(cid, id, err) {
      const m = lib.get(cid, id);
      if (!m.module.page || Number(err.version) !== m.version || m.page_error?.version === m.version) return false;
      const page_error = { message: String(err.message ?? '').slice(0, 500), stack: String(err.stack ?? '').slice(0, 2000), version: m.version, role: err.role === 'dm' ? 'dm' : 'player', at: new Date().toISOString() };
      lib.write(cid, { ...m, page_error, updated_at: page_error.at });
      events.emit('message', { campaign_id: cid, module: m.module.name, module_id: m.id, text: `Its page code failed (${page_error.role === 'dm' ? 'on your page' : 'on a player’s page'}): ${page_error.message}`, to: 'dm', user_id: null });
      events.emit('data', { campaign_id: cid, module_id: null });
      modules.onPageError?.(cid, id, page_error);
      return true;
    },

    /**
     * Every module as saved, before today's checker cleans it (for modules/repair.js): [{ cid, id, raw, entry }]
     * (raw: the module JSON as stored; entry: as the app now reads it). Removed ones are left out.
     */
    saved() {
      return db.prepare('SELECT campaign_id, data FROM modules').all().map((r) => {
        const data = JSON.parse(r.data);
        return { cid: r.campaign_id, id: String(data.id), raw: data.module ?? {}, entry: normalizeStoredModule(data) };
      }).filter((x) => !x.entry.removed);
    },

    /** Note that a module was checked against this engine (no new version). why: the AI couldn't fix it, if so. */
    markChecked(cid, id, { failed = null } = {}) {
      const m = lib.get(cid, id);
      lib.write(cid, { ...m, checked_with: ENGINE_VERSION, repair_failed: failed ? { why: String(failed).slice(0, 600), version: m.version, at: new Date().toISOString() } : null });
    },

    /** Set a field (the DM, or a player on their own character when the field lets them). */
    setField(cid, id, key, field, value) {
      const m = lib.get(cid, id);
      const f = m.module.fields[field];
      if (!f) throw new NotFoundError('No such field');
      const values = structuredClone(valuesOf(cid, id));
      values[key] = { ...(values[key] ?? {}), [field]: fitValue(f, value) };
      writeValues(cid, id, values);
      return values[key][field];
    },

    /** What modules did lately (the DM's log): [{ id, module_id, at, ...entry }], newest first. */
    log(cid, { limit = 100, moduleId = null } = {}) {
      const rows = moduleId
        ? db.prepare('SELECT * FROM module_log WHERE campaign_id = ? AND module_id = ? ORDER BY id DESC LIMIT ?').all(cid, moduleId, limit)
        : db.prepare('SELECT * FROM module_log WHERE campaign_id = ? ORDER BY id DESC LIMIT ?').all(cid, limit);
      return rows.map((r) => ({ id: r.id, module_id: r.module_id, at: r.at, ...JSON.parse(r.data) }));
    },

    /**
     * Undo a field change a module made (from the log): the field goes back to what it was, if nothing has changed it
     * since. Conditions and hit points from an attack are undone with the attack (the DM's Undo on its card).
     */
    undo(cid, logId) {
      const row = db.prepare('SELECT * FROM module_log WHERE id = ? AND campaign_id = ?').get(Number(logId), cid);
      if (!row) throw new NotFoundError('No such entry');
      const entry = JSON.parse(row.data);
      if (!entry.change) throw new BadRequestError('Only a change to a field can be undone here (an attack’s changes are undone from its card).');
      if (entry.undone) throw new BadRequestError('That was undone already.');
      const m = lib.get(cid, row.module_id);
      const { key, field, before, after } = entry.change;
      const now = fieldValue(m, valuesOf(cid, m.id), key, field);
      if (JSON.stringify(now) !== JSON.stringify(after)) throw new BadRequestError(`${m.module.fields[field]?.label ?? field} has changed since; set it by hand.`);
      const value = modules.setField(cid, m.id, key, field, before);
      db.prepare('UPDATE module_log SET data = ? WHERE id = ?').run(JSON.stringify({ ...entry, undone: true }), row.id);
      return { value };
    },

    /**
     * What modules said at the table on a session date, for the archivist (beside the map events): lines
     * "[HH:MM] Module: text", a player's own marked "[seen only by user N]". Messages to the DM aren't kept.
     */
    eventsOn(cid, date, rolloverHour) {
      const p = (n) => String(n).padStart(2, '0');
      const lines = [];
      for (const e of archive.readModuleSaid(slugOf(cid))) {
        const when = new Date(e.at);
        if (Number.isNaN(when.getTime()) || sessionDateFor(when, rolloverHour) !== date) continue;
        const only = e.to === 'owner' ? ` [seen only by user ${e.user_id}]` : '';
        lines.push({ when, line: `[${p(when.getHours())}:${p(when.getMinutes())}] ${e.module}: ${e.text}${only}` });
      }
      return lines;
    },

    /** Run one module that isn't saved (the DM trying it, the module builder's examples): nothing is kept or sent. */
    tryWith: (cid, mod, event, facts, { button = null } = {}) => modules.emit(cid, event, facts, { list: [mod], dry: true, button: button ? { module: mod.id, id: button } : null }),

    /**
     * Run the enabled modules at one moment. facts: what the moment knows (shared/modules.js FACTS); each
     * creature in it ({ attacker, target, creature }) carries `key` (whose fields: "u:<user>" or
     * "t:<map>:<token>"), `user_id` (its player, for "owner") and `name`. opts: { by (who caused it, a user id),
     * button (button.pressed: { module, id }), only (one module's id: a button's), dry (try it: nothing is kept
     * or sent) }.
     * Returns { actions: what the caller must do ([{ kind, who?, ..., module, name }]), notes: what happened, in
     * words, for the caller to show where it fits (an attack's card), problems }.
     */
    emit(cid, event, facts, opts = {}) {
      if (!EVENTS[event]) throw new Error(`Unknown module event: ${event}`);
      const list = opts.list ?? (opts.only ? [lib.get(cid, opts.only)].filter((m) => m.enabled && !m.paused) : modules.enabled(cid));
      const out = { actions: [], notes: [], problems: [], messages: [] };
      if (!list.length || (off && !opts.dry)) return out;
      let budget = MAX_ACTIONS_PER_EVENT;
      for (const m of list) {
        const values = valuesOf(cid, m.id);
        const changed = { values: null };
        const f = withFields(m, values, facts);
        let run;
        try {
          run = runModule(m.module, event, { facts: f, random, runScript: (code, fx) => runScript(code, fx, { random }), button: opts.button?.module === m.id ? opts.button.id : null });
        } catch (err) {
          out.problems.push(`${m.module.name}: ${err.message}`);
          if (!opts.dry) modules.pause(cid, m.id, `its rules failed at ${event}: ${err.message}`);
          continue;
        }
        if (run.problems.length) {
          out.problems.push(...run.problems.map((p) => `${m.module.name}: ${p}`));
          if (!opts.dry && run.problems.some((p) => /script/.test(p))) modules.pause(cid, m.id, run.problems.find((p) => /script/.test(p)));
        }
        const apply = (actions, depth, fx) => {
          for (const a of actions) {
            if (budget-- <= 0) {
              out.problems.push(`${m.module.name}: more than ${MAX_ACTIONS_PER_EVENT} actions at once; the rest were skipped.`);
              if (!opts.dry) modules.pause(cid, m.id, `it tried more than ${MAX_ACTIONS_PER_EVENT} actions at once at ${event}`);
              return;
            }
            const who = a.who ? fx[a.who] : null;
            const tag = { module: m.id, name: m.module.name };
            let undoable = null;
            switch (a.kind) {
              case 'message':
                say(a.text, a.to, who ?? firstCreature(event, fx), tag);
                break;
              case 'ask_ai': {
                // The AI answers a few seconds later, as a message; a campaign gets a few an hour (aiAllowed).
                const whom = who ?? firstCreature(event, fx);
                if (opts.dry || !modules.askAi) { out.notes.push({ ...tag, text: `(would ask the AI: ${a.prompt})`, to: a.to }); break; }
                if (!aiAllowed(cid)) { out.problems.push(`${m.module.name}: the AI was asked too often this hour; skipped.`); break; }
                const said = say;
                modules.askAi(cid, { prompt: a.prompt, module: m.module, event, facts: fx, userId: opts.by ?? null })
                  .then((text) => { if (text) said(text, a.to, whom, tag); })
                  .catch((err) => events.emit('message', { campaign_id: cid, module: m.module.name, text: `The AI couldn't answer: ${err.message}`, to: 'dm', user_id: null }));
                break;
              }
              case 'roll': {
                const r = rollFor(a.dice, a.label || m.module.name, a.to, who ?? firstCreature(event, fx));
                say(`${a.label || 'Rolled'}: ${r.total}`, a.to, who ?? firstCreature(event, fx), tag, { quiet: true });
                break;
              }
              case 'roll_table': {
                const table = m.module.tables[a.table];
                if (!table) break;
                const r = rollFor(table.dice, `${table.label}${who?.name ? ` (${who.name})` : ''}`, a.to, who);
                const row = tableRow(table, r.total);
                const rowFacts = { ...fx, table: { label: table.label, total: r.total, text: row.text } };
                const said = fillIn(row.text, rowFacts);
                say(`${table.label}${who?.name ? ` for ${who.name}` : ''} (${r.total}): ${said}`, a.to, who, tag);
                if (row.then?.length && depth < MAX_DEPTH) {
                  apply(row.then.map((x) => ({ kind: Object.keys(x)[0], ...x[Object.keys(x)[0]], module: m.module.key })).map((x) => ({ ...x, text: x.text ? fillIn(x.text, rowFacts) : x.text })), depth + 1, rowFacts);
                }
                break;
              }
              case 'set_field': case 'add_field': {
                const field = m.module.fields[a.field];
                if (!field) break;
                const key = field.on === 'campaign' ? 'c' : who?.key;
                // A character's field only goes on a player character (not an enemy the rule also fires for).
                if (!key || !kindsFor(key).includes(field.on)) break;
                changed.values ??= structuredClone(values);
                const now = fieldValue(m, changed.values, key, a.field);
                let next;
                if (a.kind === 'set_field') next = typeof a.value === 'string' ? fillIn(a.value, fx) : a.value;
                else if (field.type === 'list') next = [...now, typeof a.amount === 'string' && !/\d*d\d/.test(a.amount) ? fillIn(a.amount, fx) : String(a.amount)];
                else next = Number(now) + rollAmount(a.amount, random).total;
                if (field.type === 'list' && a.kind === 'set_field' && !Array.isArray(next)) next = [...now, String(next ?? '')];
                changed.values[key] = { ...(changed.values[key] ?? {}), [a.field]: fitValue(field, next) };
                undoable = { key, field: a.field, before: now, after: changed.values[key][a.field] };
                out.notes.push({ ...tag, text: `${field.label}${who?.name ? ` (${who.name})` : ''}: ${fmt(changed.values[key][a.field])}` });
                break;
              }
              case 'give_item': case 'give_coins': {
                // Only a player's character (whose sheet it goes on).
                if (who?.user_id == null || !String(who.key ?? '').startsWith('u:')) { out.problems.push(`${m.module.name}: ${a.kind} only gives to a player's character.`); break; }
                const what = a.kind === 'give_item' ? `${a.qty > 1 ? `${a.qty} × ` : ''}${a.item}` : null;
                const total = a.kind === 'give_coins' ? rollAmount(a.amount, random).total : null;
                if (opts.dry || !modules.give) { out.notes.push({ ...tag, text: `(would give ${who.name} ${what ?? `${total} ${a.coin}`})` }); break; }
                const done = modules.give(cid, who.user_id, { ...a, total, name: m.module.name }, opts.by ?? null);
                if (done.problem) out.problems.push(`${m.module.name}: ${done.problem}`);
                else if (done.text) out.notes.push({ ...tag, text: done.text });
                break;
              }
              default:
                // An attack's advantage, a condition, hit points: the caller does these.
                out.actions.push({ ...a, ...tag });
            }
            if (!opts.dry) log(cid, m.id, { event, kind: a.kind, who: who?.name ?? null, text: a.text ?? a.reason ?? a.label ?? a.condition ?? a.field ?? '', ...(undoable && { change: undoable }) });
          }
        };
        apply(run.actions, 0, f);
        if (changed.values && !opts.dry) writeValues(cid, m.id, changed.values);
      }
      return out;

      function say(textOut, to, who, tag, { quiet = false } = {}) {
        out.notes.push({ ...tag, text: textOut, to });
        if (quiet || opts.dry) return;
        out.messages.push({ ...tag, text: textOut, to });
        // The table's, and a player's own; one meant for the DM (or for no player) stays out of the archivist's hearing.
        if ((to === 'table' || (to === 'owner' && who?.user_id != null)) && archive) archive.appendModuleSaid(slugOf(cid), { at: new Date().toISOString(), module: tag.name, text: textOut, to, user_id: to === 'owner' ? who?.user_id ?? null : null });
        events.emit('message', { campaign_id: cid, module: tag.name, module_id: tag.module, text: textOut, to, user_id: to === 'owner' ? who?.user_id ?? null : null });
      }
      function rollFor(dice, label, to, who) {
        if (opts.dry || !rolls) return rollAmount(dice, random);
        // A roll in the table's log: everyone's, or the DM's (and its player's) for dm and owner.
        const user = (to === 'owner' ? who?.user_id : null) ?? opts.by ?? null;
        if (user == null) return rollAmount(dice, random);
        if (typeof dice === 'number' || /^-?\d+$/.test(String(dice))) return { total: Number(dice), result: null };
        const r = rolls.roll(cid, user, { notation: String(dice), label: label.slice(0, 120), visibility: to === 'table' ? 'party' : 'dm' });
        return { total: r.total, result: r };
      }
    },
  };

  /** The facts as one module sees them: its fields on each creature, its campaign fields. */
  function withFields(m, values, facts) {
    const f = { ...facts };
    for (const who of ['attacker', 'target', 'creature']) {
      if (f[who]) f[who] = { ...f[who], fields: f[who].key ? fieldsFor(m, values, f[who].key) : {} };
    }
    if (f.combat?.turn) f.combat = { ...f.combat, turn: { ...f.combat.turn, fields: f.combat.turn.key ? fieldsFor(m, values, f.combat.turn.key) : {} } };
    f.campaign = fieldsFor(m, values, 'c');
    return f;
  }

  return modules;
}

const firstCreature = (event, facts) => facts[EVENTS[event].who[0]] ?? null;
const fmt = (v) => (Array.isArray(v) ? v.at(-1) ?? '' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));

export { isLibraryId as isModuleId };
