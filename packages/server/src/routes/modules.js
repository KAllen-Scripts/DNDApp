/**
 * Campaign modules (SPEC §6.13, docs/spec/modules.md): the DM's house rules as data. The DM adds them (written,
 * from the catalogue, imported, or made by the module builder AI), switches them on and off, changes their
 * settings, goes back to an earlier version, and sees what they did. Players see the enabled modules' summaries,
 * their own character's fields (and fields everyone may see), and the buttons meant for them.
 */
import { z } from 'zod';
import { AuthError } from '../auth.js';
import { BadRequestError, NotFoundError } from '../store.js';
import { ACTIONS, AUDIENCES, EVENTS, FACTS, FIELD_ON, FIELD_SEE, FIELD_TYPES, MODULE_API, checkModule, describeModule } from '@dndapp/shared/modules.js';
import { CATALOGUE, catalogueEntry } from '@dndapp/shared/module-catalogue.js';
import { characterFacts } from '../modules/facts.js';
import { isMapId } from '../maps/store.js';

/** A field's value on a token's badge, or null for nothing to show (unticked, empty, 0 on a plain number). */
export function badgeText(def, v) {
  if (def.type === 'check') return v ? def.label : null;
  if (def.type === 'list') return Array.isArray(v) && v.length ? String(v.at(-1)).slice(0, 40) : null;
  if (def.type === 'counter') return `${def.label} ${Number(v) || 0}${def.max != null ? `/${def.max}` : ''}`;
  if (def.type === 'number') return Number(v) ? `${def.label} ${v}` : null;
  const s = String(v ?? '').trim();
  return s ? s.slice(0, 40) : null;
}

export function registerModules(app, r) {
  const { access, archive, db, maps, moduleBuilder, modules, requireAdmin, sheets, store } = r;
  if (!modules) return;

  const base = '/campaigns/:cid/modules';

  /**
   * What the module builder couldn't do, in every campaign, newest first (admin): the features DMs asked for that
   * the modules can't do yet, for the app's owner. { requests: [{ campaign_id, campaign, at, by, asked, request }] }.
   */
  app.get('/admin/module-requests', async (request) => {
    requireAdmin(request);
    const names = new Map(db.prepare('SELECT id, name FROM users').all().map((u) => [u.id, u.name]));
    const out = [];
    for (const c of db.prepare('SELECT id, name, slug FROM campaigns').all()) {
      for (const e of archive.readModuleRequests(c.slug)) out.push({ campaign_id: c.id, campaign: c.name, ...e, by_name: names.get(e.by) ?? null });
    }
    return { requests: out.sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 200) };
  });
  const players = (cid) => db.prepare("SELECT m.user_id, m.character_name, u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.campaign_id = ? AND m.role = 'player' AND u.revoked_at IS NULL ORDER BY u.name COLLATE NOCASE").all(cid);
  const characterName = (cid, uid) => {
    const { sheet } = sheets.get(cid, uid);
    return sheet.name || players(cid).find((p) => p.user_id === uid)?.character_name || 'A character';
  };

  /** A module as the DM's page gets it: the whole thing, in words too. */
  const dmView = (m) => ({ ...m, lines: describeModule(m.module) });
  /** As a player sees it: an enabled module's name, summary, rules in words and the buttons for players. */
  const playerView = (m) => ({
    id: m.id, name: m.module.name, summary: m.module.summary, lines: describeModule(m.module),
    buttons: m.module.buttons.filter((b) => b.who === 'player'),
  });

  /** The vocabulary modules are written in (for the page's editor and the module builder). */
  app.get(`${base}/vocabulary`, async (request) => {
    access(request);
    return { api: MODULE_API, events: EVENTS, facts: FACTS, actions: ACTIONS, audiences: AUDIENCES, field_types: FIELD_TYPES, field_on: FIELD_ON, field_see: FIELD_SEE };
  });

  /** The modules: all of them for the DM; the enabled ones' summaries and buttons for a player. */
  app.get(base, async (request) => {
    const a = access(request);
    if (a.role === 'dm') return { modules: modules.list(a.cid).map(dmView), off: !!modules.off };
    return { modules: modules.enabled(a.cid).map(playerView) };
  });

  /** Check a module without saving it (DM): { module } → { problems, lines, module (cleaned) }. */
  app.post(`${base}/check`, async (request) => {
    access(request, { dm: true });
    const { module, problems } = checkModule(request.body?.module);
    return { problems, module, lines: module ? describeModule(module) : [] };
  });

  /** Add a module (DM): { module, source? }. It starts switched off. */
  app.post(base, async (request, reply) => {
    const a = access(request, { dm: true });
    const body = z.object({ module: z.record(z.string(), z.any()), source: z.object({ made_by: z.enum(['dm', 'ai', 'catalogue', 'import']).default('dm'), asked: z.string().max(2000).default(''), catalogue: z.string().max(60).nullable().default(null) }).default({ made_by: 'dm', asked: '', catalogue: null }) }).parse(request.body ?? {});
    const m = modules.create(a.cid, body.module, { by: request.user.id, source: body.source });
    reply.status(201);
    return dmView(m);
  });

  /** The catalogue of ready-made modules (DM): [{ key, name, summary, inspired_by, lines }]. */
  app.get(`${base}/catalogue`, async (request) => {
    const a = access(request, { dm: true });
    const have = new Set(modules.list(a.cid).map((m) => m.source.catalogue).filter(Boolean));
    return { catalogue: CATALOGUE.map((c) => ({ key: c.module.key, name: c.module.name, summary: c.module.summary, inspired_by: c.inspired_by ?? null, lines: describeModule(checkModule(c.module).module), installed: have.has(c.module.key) })) };
  });

  /** Install one from the catalogue (DM): { key }. Switched off, like any new module. */
  app.post(`${base}/install`, async (request, reply) => {
    const a = access(request, { dm: true });
    const { key } = z.object({ key: z.string().max(60) }).parse(request.body ?? {});
    const entry = catalogueEntry(key);
    if (!entry) throw new NotFoundError('No such module in the catalogue');
    const m = modules.create(a.cid, entry.module, { by: request.user.id, source: { made_by: 'catalogue', asked: '', catalogue: entry.module.key } });
    reply.status(201);
    return dmView(m);
  });

  /** What modules did lately (DM): ?module=<id>&limit=. */
  app.get(`${base}/log`, async (request) => {
    const a = access(request, { dm: true });
    const q = z.object({ module: z.string().max(20).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(request.query ?? {});
    return { log: modules.log(a.cid, { moduleId: q.module ?? null, limit: q.limit }) };
  });

  /**
   * Try a module without keeping anything (DM): { module, event, facts } → { notes, actions, problems }. The
   * module builder's worked examples, and the DM's "what would happen if…".
   */
  app.post(`${base}/try`, async (request) => {
    const a = access(request, { dm: true });
    const body = z.object({ module: z.record(z.string(), z.any()), event: z.enum(Object.keys(EVENTS)), facts: z.record(z.string(), z.any()).default({}), button: z.string().max(40).optional() }).parse(request.body ?? {});
    return tryModule(a.cid, body);
  });

  /**
   * The module builder (DM): { asked, module_id? (the module to change) } → { reply, module, lines, problems,
   * feature_request, examples }. Nothing is saved: the DM adds it, or saves it as the module's new version. What
   * it couldn't do is kept for the app's owner.
   */
  app.post(`${base}/build`, async (request) => {
    const a = access(request, { dm: true });
    if (!moduleBuilder) throw new BadRequestError('The module builder isn\'t available.');
    const body = z.object({ asked: z.string().trim().min(3).max(2000), module_id: z.string().max(20).optional() }).parse(request.body ?? {});
    const current = body.module_id ? modules.get(a.cid, body.module_id).module : null;
    const res = await moduleBuilder.build(a.cid, { asked: body.asked, current, userId: request.user.id });
    if (res.feature_request) archive.appendModuleRequest(store.getCampaign(a.cid).slug, { at: new Date().toISOString(), by: request.user.id, asked: body.asked, request: res.feature_request });
    return res;
  });

  /** Undo a field change from the log (DM): the field goes back, if nothing changed it since. */
  app.post(`${base}/log/:logId/undo`, async (request) => {
    const a = access(request, { dm: true });
    return modules.undo(a.cid, request.params.logId);
  });

  /** Pause every running module (DM): if something's going wrong mid-game. Each stays paused until switched on. */
  app.post(`${base}/pause-all`, async (request) => {
    const a = access(request, { dm: true });
    return { paused: modules.pauseAll(a.cid, 'the DM paused every module') };
  });

  /** One module (DM). */
  app.get(`${base}/:id`, async (request) => {
    const a = access(request, { dm: true });
    return dmView(modules.get(a.cid, request.params.id));
  });

  /** Change a module (DM): { module?, enabled?, order?, settings?, note? }. A new module JSON is a new version. */
  app.patch(`${base}/:id`, async (request) => {
    const a = access(request, { dm: true });
    const body = z.object({
      module: z.record(z.string(), z.any()).optional(),
      enabled: z.boolean().optional(),
      order: z.number().int().min(-1000).max(1000).optional(),
      settings: z.record(z.string(), z.any()).optional(),
      note: z.string().max(300).optional(),
      source: z.object({ made_by: z.enum(['dm', 'ai', 'catalogue', 'import']).optional(), asked: z.string().max(2000).optional() }).optional(),
    }).parse(request.body ?? {});
    return dmView(modules.update(a.cid, request.params.id, body, { by: request.user.id }));
  });

  /** Take a module out (DM). Its versions and values stay in the archive. */
  app.delete(`${base}/:id`, async (request) => {
    const a = access(request, { dm: true });
    modules.remove(a.cid, request.params.id);
    return { ok: true };
  });

  /** Every version of a module (DM), newest first. */
  app.get(`${base}/:id/history`, async (request) => {
    const a = access(request, { dm: true });
    return { versions: modules.history(a.cid, request.params.id).map(({ module, ...v }) => ({ ...v, lines: describeModule(module) })) };
  });

  /** Go back to an earlier version (DM): { version }. It becomes the newest version. */
  app.post(`${base}/:id/revert`, async (request) => {
    const a = access(request, { dm: true });
    const { version } = z.object({ version: z.number().int().min(1) }).parse(request.body ?? {});
    return dmView(modules.revert(a.cid, request.params.id, version, { by: request.user.id }));
  });

  /** A module as a file to keep or give to another campaign (DM). */
  app.get(`${base}/:id/export`, async (request, reply) => {
    const a = access(request, { dm: true });
    const m = modules.get(a.cid, request.params.id);
    reply.header('Content-Disposition', `attachment; filename="${m.module.key}.module.json"`);
    return m.module;
  });

  /**
   * The modules' fields as this viewer may see them: { modules: [{ id, name, fields, buttons, values: { key:
   * { field: value } } }], characters: [{ key, user_id, name }] }. The DM: every character, creature and the
   * campaign; a player: their own character, and fields everyone may see.
   */
  app.get('/campaigns/:cid/module-fields', async (request) => {
    const a = access(request);
    const dm = a.role === 'dm';
    const chars = players(a.cid).map((p) => ({ key: `u:${p.user_id}`, user_id: p.user_id, name: characterName(a.cid, p.user_id) }));
    const out = [];
    for (const m of modules.enabled(a.cid)) {
      const fields = Object.fromEntries(Object.entries(m.module.fields).filter(([, f]) => dm || f.see !== 'dm'));
      const buttons = m.module.buttons.filter((b) => dm || b.who === 'player');
      if (!Object.keys(fields).length && !buttons.length) continue;
      const stored = modules.valuesOf(a.cid, m.id);
      const values = {};
      const keys = dm ? [...chars.map((c) => c.key), 'c', ...Object.keys(stored).filter((k) => k.startsWith('t:'))] : chars.map((c) => c.key).concat('c');
      for (const key of new Set(keys)) {
        const mine = key === `u:${a.userId}`;
        const kinds = modules.kindsFor(key);
        const v = {};
        for (const [f, def] of Object.entries(fields)) {
          if (!kinds.includes(def.on) || (key.startsWith('t:') && def.on !== 'creature')) continue;
          if (!dm && !mine && def.see !== 'party') continue;
          v[f] = modules.fieldValue(m, stored, key, f);
        }
        if (Object.keys(v).length) values[key] = v;
      }
      out.push({ id: m.id, name: m.module.name, fields, buttons, values });
    }
    return { modules: out, characters: dm ? chars : chars.filter((c) => c.user_id === a.userId || out.some((m) => m.values[c.key])) };
  });

  /**
   * The switched-on modules' page parts this viewer runs (`page.who`: everyone, players or dm): { modules: [{ id,
   * key, name, version, settings (their values), css, script }] }. None with MODULES=off.
   */
  app.get('/campaigns/:cid/module-pages', async (request) => {
    const a = access(request);
    const dm = a.role === 'dm';
    if (modules.off) return { modules: [] };
    const out = modules.enabled(a.cid)
      .filter((m) => m.module.page && (m.module.page.who === 'everyone' || (m.module.page.who === 'dm') === dm))
      .map((m) => ({ id: m.id, key: m.module.key, name: m.module.name, version: m.version, settings: Object.fromEntries(Object.entries(m.module.settings).map(([k, v]) => [k, v.value])), css: m.module.page.css, script: m.module.page.script }));
    return { modules: out };
  });

  /** A module's page script failed in this viewer's browser: { message, stack?, version }. Kept for the DM (the first a version). */
  app.post(`${base}/:id/page-error`, async (request) => {
    const a = access(request);
    const body = z.object({ message: z.string().max(2000), stack: z.string().max(8000).default(''), version: z.number().int() }).parse(request.body ?? {});
    return { kept: modules.pageError(a.cid, request.params.id, { ...body, role: a.role }) };
  });

  /**
   * Badges on a map's tokens (fields marked `badge`), as this viewer may see them: the tokens they can see, and
   * of those fields, the DM's every one, a player's those marked party and their own creatures' marked owner.
   * Returns { badges: { <token id>: [{ module, field, label, text }] } } (a token with nothing to show is left out).
   */
  app.get('/campaigns/:cid/maps/:mid/badges', async (request) => {
    const a = access(request);
    if (!isMapId(request.params.mid)) throw new NotFoundError('No such map');
    const map = maps.get(a.cid, request.params.mid);
    const view = maps.view(map, a);
    if (!view) throw new NotFoundError('No such map');
    const dm = a.role === 'dm';
    const seen = new Set(view.tokens.map((t) => t.id));
    const list = modules.enabled(a.cid)
      .map((m) => ({ m, fields: Object.entries(m.module.fields).filter(([, f]) => f.badge && (dm || f.see !== 'dm')) }))
      .filter((x) => x.fields.length);
    const badges = {};
    if (!list.length) return { badges };
    for (const t of map.tokens) {
      if (!seen.has(t.id)) continue;
      const key = t.kind === 'pc' && t.user_id != null ? `u:${t.user_id}` : `t:${map.id}:${t.id}`;
      const kinds = modules.kindsFor(key);
      const mine = t.user_id != null && t.user_id === a.userId;
      const out = [];
      for (const { m, fields } of list) {
        const stored = modules.valuesOf(a.cid, m.id);
        for (const [f, def] of fields) {
          if (!kinds.includes(def.on)) continue;
          if (!dm && def.see === 'owner' && !mine) continue;
          const text = badgeText(def, modules.fieldValue(m, stored, key, f));
          if (text != null) out.push({ module: m.module.name, field: f, label: def.label, text });
        }
      }
      if (out.length) badges[t.id] = out.slice(0, 6);
    }
    return { badges };
  });

  /** Change a field's value: { key, field, value }. The DM, any; a player, their own character's when the field lets them. */
  app.patch(`${base}/:id/fields`, async (request) => {
    const a = access(request);
    const body = z.object({ key: z.string().max(80), field: z.string().max(40), value: z.any() }).parse(request.body ?? {});
    const m = modules.get(a.cid, request.params.id);
    const def = m.module.fields[body.field];
    if (!def) throw new NotFoundError('No such field');
    if (!/^(c|u:\d+|t:[a-f0-9]{10}:[A-Za-z0-9_-]{1,20})$/.test(body.key)) throw new BadRequestError('Whose field?');
    if (!modules.kindsFor(body.key).includes(def.on)) throw new BadRequestError(`${def.label} isn't kept there.`);
    if (a.role !== 'dm' && !(def.player_edits && body.key === `u:${a.userId}` && m.enabled)) throw new AuthError(`Only the DM can change ${def.label}.`, 403);
    return { value: modules.setField(a.cid, m.id, body.key, body.field, body.value) };
  });

  /**
   * Press one of a module's buttons: { user_id? (the DM pressing for a character) }. A player presses the
   * buttons for players, for their own character; the DM any, for a character or none. Returns { notes }.
   */
  app.post(`${base}/:id/buttons/:bid`, async (request) => {
    const a = access(request);
    const m = modules.get(a.cid, request.params.id);
    const button = m.module.buttons.find((b) => b.id === request.params.bid);
    if (!button || !m.enabled || m.paused) throw new NotFoundError('No such button');
    const dm = a.role === 'dm';
    if (!dm && button.who !== 'player') throw new AuthError('That button is the DM’s.', 403);
    const { user_id: uid } = z.object({ user_id: z.number().int().optional() }).parse(request.body ?? {});
    const who = dm ? uid ?? null : a.userId;
    if (who != null && !players(a.cid).some((p) => p.user_id === who)) throw new NotFoundError('No such character');
    const creature = who != null ? characterFacts({ sheets, store }, a.cid, who) : null;
    const res = modules.emit(a.cid, 'button.pressed', { creature, button: { id: button.id, label: button.label, by_dm: dm } }, { by: request.user.id, only: m.id, button: { module: m.id, id: button.id } });
    return { notes: res.notes.filter((n) => dm || n.to !== 'dm').map((n) => n.text), problems: dm ? res.problems : [] };
  });

  /** Run a module once on made-up facts, keeping nothing. */
  function tryModule(cid, { module: raw, event, facts, button }) {
    const { module, problems } = checkModule(raw);
    if (problems.length) return { problems, notes: [], actions: [] };
    const fake = { id: 'try', module, enabled: true, order: 0, version: 1, created_at: '' };
    const res = modules.tryWith(cid, fake, event, facts, { button });
    return { problems: res.problems, notes: res.notes.map((n) => ({ text: n.text, to: n.to ?? 'table' })), actions: res.actions.map(({ module: _m, name: _n, ...x }) => x) };
  }
}
