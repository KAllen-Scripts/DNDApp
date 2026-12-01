/**
 * Source data: anything the DM or players provide. Written to the archive
 * first, then mirrored into the database. Everything here survives a rebuild.
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { normalizeSettings } from '@dndapp/shared/settings.js';
import { normalizeAiSettings, readAiSettings } from './llm/settings.js';
import { json } from './db/index.js';
import { replaySheet } from './sheets/store.js';
import { replayMap } from './maps/store.js';
import { normalizePins } from '@dndapp/shared/map.js';
import { normalizePictures } from './sheets/pictures.js';
import { normalizeHandout } from './table/handouts.js';
import { normalizeWikiPage } from './wiki/store.js';
import { normalizeRest } from './sheets/rests.js';
import { normalizeChat } from './table/chat.js';
import { normalizeCreature } from './creatures/store.js';
import { normalizeItem } from './items/store.js';
import { normalizeMerchant } from './items/merchants.js';
import { normalizeStash } from './items/stash.js';
import { normalizeMapAsset } from './maps/assets.js';
import { normalizeMapStamp } from './maps/stamps.js';

export class NotFoundError extends Error {}
export class BadRequestError extends Error {}

/** Names (accounts, campaigns): trimmed, with runs of spaces collapsed. Web pages show "a  b" as "a b", so stored names must match what people see. */
export const cleanName = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');

const slugify = (s) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'campaign';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The session date a note written at `when` belongs to, in server local time.
 * Notes written before `rolloverHour` (e.g. 1am) count towards the previous
 * day, so a session running past midnight stays on one date.
 */
export function sessionDateFor(when, rolloverHour) {
  const d = new Date(when.getTime() - rolloverHour * 3600_000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function createStore({ db, archive, config }) {
  const getCampaign = (id) => {
    const c = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id);
    if (!c) throw new NotFoundError(`Campaign ${id} not found`);
    return c;
  };

  const store = {
    getCampaign,
    getCampaignBySlug: (slug) => db.prepare('SELECT * FROM campaigns WHERE slug = ?').get(slug) ?? null,

    /** Hears 'settings' { campaign_id, settings } when the DM changes them. */
    events: new EventEmitter(),

    /** The campaign's settings (the defaults if the DM never changed them). */
    getSettings(campaignId) {
      const row = db.prepare('SELECT settings FROM campaign_settings WHERE campaign_id = ?').get(campaignId);
      const saved = row ? json.parse(row.settings, {}) : {};
      delete saved.sheet_rules;
      // The switched-on modules' sheet rules ride along (modules/store.js sets the hook).
      const sheet_rules = store.sheetRules?.(campaignId);
      return normalizeSettings(sheet_rules?.length ? { ...saved, sheet_rules } : saved);
    },

    /** Set by the modules store: (campaignId) → the enabled modules' sheet rules. */
    sheetRules: null,

    /** Change some settings (the rest stay); archived, then sent live. */
    setSettings(campaignId, patch) {
      const c = getCampaign(campaignId);
      const { sheet_rules: _rules, ...settings } = normalizeSettings({ ...store.getSettings(campaignId), ...patch });
      const updated_at = new Date().toISOString();
      archive.saveSettings(c.slug, { ...settings, updated_at });
      db.prepare('INSERT INTO campaign_settings (campaign_id, settings, updated_at) VALUES (?, ?, ?) ON CONFLICT(campaign_id) DO UPDATE SET settings = excluded.settings, updated_at = excluded.updated_at')
        .run(campaignId, json.str(settings), updated_at);
      const now = store.getSettings(campaignId);
      store.events.emit('settings', { campaign_id: campaignId, settings: now });
      return now;
    },

    /** The admin's AI choices for the campaign: { <task>: { model?, effort? } } ({}: every task on its default). */
    getAiSettings: (campaignId) => readAiSettings(db, config.llm.tasks, campaignId),

    /** Replace the campaign's AI choices (llm/settings.js); archived. */
    setAiSettings(campaignId, tasks) {
      const c = getCampaign(campaignId);
      const ai = normalizeAiSettings(tasks, config.llm.tasks);
      const updated_at = new Date().toISOString();
      archive.saveAiSettings(c.slug, { tasks: ai, updated_at });
      db.prepare('INSERT INTO campaign_ai (campaign_id, settings, updated_at) VALUES (?, ?, ?) ON CONFLICT(campaign_id) DO UPDATE SET settings = excluded.settings, updated_at = excluded.updated_at')
        .run(campaignId, json.str(ai), updated_at);
      return ai;
    },

    createCampaign(name) {
      name = cleanName(name);
      if (!name) throw new BadRequestError('A campaign name is required');
      // Players pick campaigns by name, so two with the same name would be confusing.
      if (db.prepare('SELECT 1 FROM campaigns WHERE name = ? COLLATE NOCASE').get(name)) {
        throw Object.assign(new Error(`There is already a campaign called "${name}"`), { statusCode: 409 });
      }
      let slug = slugify(name);
      // Never reuse a slug that has an archive folder, even a deleted campaign's.
      const taken = (s) => db.prepare('SELECT 1 FROM campaigns WHERE slug = ?').get(s) || archive.hasCampaign(s);
      for (let i = 2; taken(slug); i++) {
        slug = `${slugify(name)}-${i}`;
      }
      const created_at = new Date().toISOString();
      archive.saveCampaign({ slug, name, created_at });
      const { lastInsertRowid } = db
        .prepare('INSERT INTO campaigns (slug, name, created_at) VALUES (?, ?, ?)')
        .run(slug, name, created_at);
      return getCampaign(Number(lastInsertRowid));
    },

    /**
     * Delete a campaign from the database: its sessions, knowledge base, notes,
     * conversations and memberships go with it (foreign-key cascades). The
     * archive folder is kept and marked deleted, so it isn't restored.
     */
    deleteCampaign(campaignId, { deletedBy } = {}) {
      const c = getCampaign(campaignId);
      if (db.prepare("SELECT 1 FROM jobs WHERE campaign_id = ? AND status IN ('queued', 'running')").get(campaignId)) {
        throw new BadRequestError('This campaign has processing in progress. Wait for it to finish, then delete it.');
      }
      archive.markDeleted(c.slug, { id: c.id, name: c.name, deleted_at: new Date().toISOString(), deleted_by: deletedBy ?? null });
      db.prepare('DELETE FROM campaigns WHERE id = ?').run(campaignId);
      return c;
    },

    /** Everyone in the campaign, with role, character and transcript speaker names. */
    roster(campaignId) {
      const speakers = store.getSpeakers(campaignId);
      return db
        .prepare(
          `SELECT u.id AS user_id, u.name, m.role, m.character_name FROM memberships m JOIN users u ON u.id = m.user_id
           WHERE m.campaign_id = ? AND u.revoked_at IS NULL ORDER BY m.role, u.name`,
        )
        .all(campaignId)
        .map((m) => ({ ...m, speakers: speakers.filter((s) => s.user_id === m.user_id).map((s) => s.speaker) }));
    },

    getSpeakers(campaignId) {
      return db
        .prepare('SELECT speaker, display_name, user_id FROM speakers WHERE campaign_id = ? ORDER BY speaker')
        .all(campaignId);
    },

    /** @param {{speaker: string, display_name: string, user_id?: number|null}[]} speakers  full replacement */
    setSpeakers(campaignId, speakers) {
      const c = getCampaign(campaignId);
      archive.saveSpeakers(c.slug, speakers);
      db.transaction(() => {
        db.prepare('DELETE FROM speakers WHERE campaign_id = ?').run(campaignId);
        const ins = db.prepare('INSERT INTO speakers (campaign_id, speaker, display_name, user_id) VALUES (?, ?, ?, ?)');
        for (const s of speakers) ins.run(campaignId, s.speaker, s.display_name, s.user_id ?? null);
      })();
    },

    getGlossary(campaignId) {
      return db
        .prepare('SELECT term, variants, note FROM glossary WHERE campaign_id = ? ORDER BY term')
        .all(campaignId)
        .map((g) => ({ ...g, variants: json.parse(g.variants, []) }));
    },

    /** @param {{term: string, variants: string[], note?: string}[]} entries  full replacement */
    setGlossary(campaignId, entries) {
      const c = getCampaign(campaignId);
      archive.saveGlossary(c.slug, entries);
      db.transaction(() => {
        db.prepare('DELETE FROM glossary WHERE campaign_id = ?').run(campaignId);
        const ins = db.prepare('INSERT INTO glossary (campaign_id, term, variants, note) VALUES (?, ?, ?, ?)');
        for (const g of entries) ins.run(campaignId, g.term, json.str(g.variants ?? []), g.note ?? null);
      })();
    },

    // ---------- sessions ----------

    /**
     * Archive a transcript and register the session.
     * @param {{ number: number, title?: string, played_on: string }} meta  played_on is YYYY-MM-DD
     * @param {Buffer} transcriptBuf
     */
    addSession(campaignId, { number, title, played_on }, transcriptBuf) {
      if (!DATE_RE.test(played_on ?? '')) throw new BadRequestError('played_on must be a date like 2026-10-03');
      const c = getCampaign(campaignId);
      const { checksum, alreadyArchived } = archive.saveTranscript(c.slug, { number, title, played_on }, transcriptBuf);
      const existing = db.prepare('SELECT * FROM sessions WHERE campaign_id = ? AND number = ?').get(campaignId, number);
      // A session built from notes gets its transcript: read again with it.
      if (existing && !existing.checksum) {
        db.prepare('UPDATE sessions SET checksum = ?, title = COALESCE(?, title) WHERE id = ?').run(checksum, title ?? null, existing.id);
        return { session: db.prepare('SELECT * FROM sessions WHERE id = ?').get(existing.id), alreadyArchived: false, hadNotesOnly: true };
      }
      if (existing) return { session: existing, alreadyArchived: true };
      const { lastInsertRowid } = db
        .prepare('INSERT INTO sessions (campaign_id, number, title, played_on, checksum) VALUES (?, ?, ?, ?, ?)')
        .run(campaignId, number, title ?? null, played_on, checksum);
      return {
        session: db.prepare('SELECT * FROM sessions WHERE id = ?').get(lastInsertRowid),
        alreadyArchived,
      };
    },

    /**
     * A session built from players' notes (docs/notes/notes-only-sessions.md): the session already played on that
     * date, else a new one numbered after the last. No transcript: checksum ''.
     */
    addNotesSession(campaignId, { played_on, title = null }) {
      if (!DATE_RE.test(played_on ?? '')) throw new BadRequestError('played_on must be a date like 2026-10-03');
      const same = db.prepare('SELECT * FROM sessions WHERE campaign_id = ? AND played_on = ? ORDER BY number LIMIT 1').get(campaignId, played_on);
      if (same) return { session: same, created: false };
      const number = (db.prepare('SELECT MAX(number) AS n FROM sessions WHERE campaign_id = ?').get(campaignId).n ?? 0) + 1;
      archive.saveNotesSession(getCampaign(campaignId).slug, { number, title, played_on });
      const { lastInsertRowid } = db.prepare("INSERT INTO sessions (campaign_id, number, title, played_on, checksum) VALUES (?, ?, ?, ?, '')").run(campaignId, number, title, played_on);
      return { session: db.prepare('SELECT * FROM sessions WHERE id = ?').get(lastInsertRowid), created: true };
    },

    getSession(campaignId, number) {
      const s = db.prepare('SELECT * FROM sessions WHERE campaign_id = ? AND number = ?').get(campaignId, number);
      if (!s) throw new NotFoundError(`Session ${number} not found`);
      return s;
    },

    readTranscript(campaignId, number) {
      return archive.readTranscript(getCampaign(campaignId).slug, number);
    },

    /** Highest session number that has finished processing (0 if none). */
    lastProcessedSession(campaignId) {
      return (
        db
          .prepare("SELECT MAX(number) AS n FROM sessions WHERE campaign_id = ? AND status = 'ready'")
          .get(campaignId).n ?? 0
      );
    },

    // ---------- player notes ----------

    /**
     * Save a private note. It belongs to the session played on `session_date`
     * (default: today, with the late-night rollover).
     */
    addPlayerNote(campaignId, userId, { text, session_date }) {
      const c = getCampaign(campaignId);
      const now = new Date();
      const date = session_date ?? sessionDateFor(now, config.notes.rolloverHour);
      if (!DATE_RE.test(date)) throw new BadRequestError('session_date must be a date like 2026-10-03');
      const note = {
        id: crypto.randomUUID(),
        campaign_id: campaignId,
        user_id: userId,
        session_date: date,
        written_at: now.toISOString(),
        text,
      };
      archive.appendPlayerNote(c.slug, note);
      db.prepare(
        'INSERT INTO player_notes (id, campaign_id, user_id, session_date, written_at, text) VALUES (@id, @campaign_id, @user_id, @session_date, @written_at, @text)',
      ).run(note);
      return note;
    },

    /** One of this person's own notes (not deleted), or null. */
    ownNote(campaignId, userId, noteId) {
      return db.prepare('SELECT * FROM player_notes WHERE id = ? AND campaign_id = ? AND user_id = ? AND deleted_at IS NULL').get(String(noteId), campaignId, userId) ?? null;
    },

    /**
     * Change the text of your own note. The archive keeps the old version: the
     * edit is a new line with the same id in that date's file.
     */
    editPlayerNote(campaignId, userId, noteId, { text }) {
      const c = getCampaign(campaignId);
      const note = store.ownNote(campaignId, userId, noteId);
      if (!note) throw new NotFoundError('No such note');
      if (note.text === text) return note;
      const edited_at = new Date().toISOString();
      archive.appendPlayerNote(c.slug, { id: note.id, user_id: userId, session_date: note.session_date, edited_at, text });
      db.prepare('UPDATE player_notes SET text = ?, edited_at = ? WHERE id = ?').run(text, edited_at, note.id);
      return { ...note, text, edited_at };
    },

    /** Delete your own note. It disappears everywhere; the archive keeps it, with a line saying it was deleted. */
    deletePlayerNote(campaignId, userId, noteId) {
      const c = getCampaign(campaignId);
      const note = store.ownNote(campaignId, userId, noteId);
      if (!note) throw new NotFoundError('No such note');
      const deleted_at = new Date().toISOString();
      archive.appendPlayerNote(c.slug, { id: note.id, user_id: userId, session_date: note.session_date, deleted_at });
      db.prepare('UPDATE player_notes SET deleted_at = ? WHERE id = ?').run(deleted_at, note.id);
      return { ...note, deleted_at };
    },

    /** Notes for a campaign (not deleted ones), optionally filtered to one author and/or one session date. */
    playerNotes(campaignId, { userId, date } = {}) {
      return db
        .prepare(
          `SELECT n.*, u.name AS user_name FROM player_notes n LEFT JOIN users u ON u.id = n.user_id
           WHERE n.campaign_id = @campaignId AND n.deleted_at IS NULL AND (@userId IS NULL OR n.user_id = @userId) AND (@date IS NULL OR n.session_date = @date)
           ORDER BY n.written_at`,
        )
        .all({ campaignId, userId: userId ?? null, date: date ?? null });
    },

    /**
     * Notes written, edited or deleted after `since` (up to `until`), with the
     * text as it was at `since`, for the archivist (see kb/updates.js).
     */
    noteChanges(campaignId, { since, until }) {
      const c = getCampaign(campaignId);
      const changed = db
        .prepare(
          `SELECT n.*, u.name AS user_name FROM player_notes n LEFT JOIN users u ON u.id = n.user_id
           WHERE n.campaign_id = ? AND COALESCE(n.deleted_at, n.edited_at, n.written_at) > ? AND COALESCE(n.deleted_at, n.edited_at, n.written_at) <= ?
           ORDER BY COALESCE(n.deleted_at, n.edited_at, n.written_at)`,
        )
        .all(campaignId, since, until);
      const files = new Map();
      return changed.map((n) => {
        if (!files.has(n.session_date)) files.set(n.session_date, archive.readPlayerNotes(c.slug, n.session_date));
        // The text as it was at `since`: the original, or the last edit before then.
        let before = null;
        let after = null;
        for (const line of files.get(n.session_date).filter((l) => l.id === n.id)) {
          const at = line.deleted_at ?? line.edited_at ?? line.written_at;
          if ('text' in line && at <= since) before = line.text;
          if (at <= until) after = line.deleted_at ? null : line.text ?? after;
        }
        return { id: n.id, user_id: n.user_id, user_name: n.user_name, session_date: n.session_date, written_at: n.written_at, at: n.deleted_at ?? n.edited_at ?? n.written_at, before, after, deleted: !!n.deleted_at && n.deleted_at <= until };
      });
    },

    // ---------- corrections ----------

    /** A DM correction in plain words. Applied by the archivist now, and after session `after_session` on rebuilds. */
    addCorrection(campaignId, { text, created_by }) {
      const c = getCampaign(campaignId);
      const correction = {
        text,
        after_session: store.lastProcessedSession(campaignId),
        created_by: created_by ?? null,
        created_at: new Date().toISOString(),
      };
      const id = Number(
        db
          .prepare('INSERT INTO corrections (campaign_id, text, after_session, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(campaignId, text, correction.after_session, correction.created_by, correction.created_at).lastInsertRowid,
      );
      archive.appendCorrection(c.slug, { id, ...correction });
      return { id, ...correction };
    },

    getCorrections(campaignId) {
      return db.prepare('SELECT * FROM corrections WHERE campaign_id = ? ORDER BY id').all(campaignId);
    },

    // ---------- restore ----------

    /**
     * Recreate source tables from the archive for anything the database
     * doesn't have (e.g. after the database file was lost).
     * @returns {string[]} slugs restored
     */
    restoreFromArchive() {
      const restored = [];
      db.transaction(() => {
        if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
          // Archives from before passwords (token_hash only) restore without a password; the admin sets one.
          const ins = db.prepare(
            'INSERT INTO users (id, name, password_hash, must_change_password, is_admin, revoked_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          );
          for (const u of archive.readAccounts()) {
            ins.run(u.id, u.name, u.password_hash ?? null, u.must_change_password ? 1 : 0, u.is_admin, u.revoked_at, u.created_at);
          }
        }
        for (const entry of archive.readAll()) {
          const { campaign, sessions, members, speakers, settings = null, ai = null, glossary, corrections, playerNotes, sheets = [], characterLists = [], maps = [], characters = [], handouts = [], creatures = [], rests = [], chat = [], items = [], merchants = [], stashes = [], mapAssets = [], mapStamps = [], modules = [], moduleData = [], wiki = [], wikiProposals = [], wikiBoards = [] } = entry;
          if (db.prepare('SELECT 1 FROM campaigns WHERE slug = ?').get(campaign.slug)) continue;
          const cid = Number(
            db
              .prepare('INSERT INTO campaigns (slug, name, created_at) VALUES (?, ?, ?)')
              .run(campaign.slug, campaign.name, campaign.created_at).lastInsertRowid,
          );
          const userExists = db.prepare('SELECT 1 FROM users WHERE id = ?');
          for (const m of members) {
            if (userExists.get(m.user_id)) {
              db.prepare('INSERT INTO memberships (campaign_id, user_id, role, character_name) VALUES (?, ?, ?, ?)').run(
                cid,
                m.user_id,
                m.role,
                m.character_name ?? null,
              );
            }
          }
          const insS = db.prepare('INSERT INTO sessions (campaign_id, number, title, played_on, checksum) VALUES (?, ?, ?, ?, ?)');
          for (const s of sessions) insS.run(cid, s.number, s.title, s.played_on, s.sha256 ?? '');
          if (settings) {
            const { updated_at, ...rest } = settings;
            db.prepare('INSERT INTO campaign_settings (campaign_id, settings, updated_at) VALUES (?, ?, ?)').run(cid, json.str(normalizeSettings(rest)), updated_at ?? new Date().toISOString());
          }
          // As archived; readAiSettings drops anything this version doesn't know.
          if (ai?.tasks) db.prepare('INSERT INTO campaign_ai (campaign_id, settings, updated_at) VALUES (?, ?, ?)').run(cid, json.str(ai.tasks), ai.updated_at ?? new Date().toISOString());
          const insSp = db.prepare('INSERT INTO speakers (campaign_id, speaker, display_name, user_id) VALUES (?, ?, ?, ?)');
          for (const s of speakers) insSp.run(cid, s.speaker, s.display_name, s.user_id ?? null);
          const insG = db.prepare('INSERT INTO glossary (campaign_id, term, variants, note) VALUES (?, ?, ?, ?)');
          for (const g of glossary) insG.run(cid, g.term, json.str(g.variants ?? []), g.note ?? null);
          const insC = db.prepare('INSERT INTO corrections (campaign_id, text, after_session, created_by, created_at) VALUES (?, ?, ?, ?, ?)');
          for (const c of corrections) insC.run(cid, c.text, c.after_session, c.created_by ?? null, c.created_at);
          const insN = db.prepare(
            'INSERT OR IGNORE INTO player_notes (id, campaign_id, user_id, session_date, written_at, text) VALUES (?, ?, ?, ?, ?, ?)',
          );
          const editN = db.prepare('UPDATE player_notes SET text = ?, edited_at = ? WHERE id = ? AND campaign_id = ?');
          const deleteN = db.prepare('UPDATE player_notes SET deleted_at = ? WHERE id = ? AND campaign_id = ?');
          // Each date's lines are in the order written: the note first, then its edits and its delete.
          for (const n of playerNotes) {
            if (n.deleted_at) deleteN.run(n.deleted_at, n.id, cid);
            else if (n.edited_at) editN.run(n.text, n.edited_at, n.id, cid);
            else insN.run(n.id, cid, n.user_id, n.session_date, n.written_at, n.text);
          }
          // Each player's characters; the last line of their list says which is active and which they deleted
          // (a player with no list has only their first character, active).
          const lists = new Map(characterLists.map(({ user_id, entries }) => [user_id, entries.at(-1)]).filter(([, last]) => last));
          const insSheet = db.prepare('INSERT INTO character_sheets (campaign_id, user_id, number, data, version, updated_at, active, activated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
          const restoredSheets = sheets.filter(({ user_id, entries }) => entries.length && userExists.get(user_id));
          for (const { user_id, number = 1, entries } of restoredSheets) {
            const { sheet, version, saved_at } = replaySheet(entries);
            const list = lists.get(user_id);
            const numbers = restoredSheets.filter((x) => x.user_id === user_id).map((x) => x.number ?? 1);
            const deleted = list?.deleted?.find((d) => d.number === number);
            const activeNo = list && numbers.includes(list.active) ? list.active : Math.min(...numbers);
            insSheet.run(cid, user_id, number, JSON.stringify(sheet), version, saved_at, number === activeNo ? 1 : 0, number === activeNo ? list?.saved_at ?? null : null, deleted ? deleted.at : null);
          }
          const insMap = db.prepare('INSERT OR IGNORE INTO maps (id, campaign_id, data, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
          const insPins = db.prepare('INSERT OR IGNORE INTO map_pins (map_id, user_id, data, updated_at) VALUES (?, ?, ?, ?)');
          for (const { id, entries, pins = [] } of maps) {
            if (!entries.length) continue;
            const { map, version, saved_at, created_at } = replayMap(entries);
            insMap.run(id, cid, JSON.stringify(map), version, created_at, saved_at);
            for (const { user_id, entries: lines } of pins) {
              const last = lines.at(-1);
              if (last) insPins.run(id, user_id, JSON.stringify(normalizePins(last.pins, map.image)), last.saved_at);
            }
          }
          const insPictures = db.prepare('INSERT INTO character_pictures (campaign_id, user_id, number, data, updated_at) VALUES (?, ?, ?, ?, ?)');
          for (const { user_id, number = 1, entries } of characters) {
            const last = entries.at(-1);
            if (last && userExists.get(user_id)) insPictures.run(cid, user_id, number, JSON.stringify(normalizePictures(last)), last.saved_at);
          }
          const insHandout = db.prepare('INSERT OR IGNORE INTO handouts (id, campaign_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
          for (const h of handouts.map(normalizeHandout)) insHandout.run(h.id, cid, JSON.stringify(h), h.created_at, h.updated_at);
          const insCreature = db.prepare('INSERT OR IGNORE INTO creatures (id, campaign_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
          for (const c of creatures.map(normalizeCreature)) insCreature.run(c.id, cid, JSON.stringify(c), c.created_at, c.updated_at);
          const insItem = db.prepare('INSERT OR IGNORE INTO items (id, campaign_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
          for (const x of items.map(normalizeItem)) insItem.run(x.id, cid, JSON.stringify(x), x.created_at, x.updated_at);
          const insMerchant = db.prepare('INSERT OR IGNORE INTO merchants (id, campaign_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
          for (const m of merchants.map(normalizeMerchant)) insMerchant.run(m.id, cid, JSON.stringify(m), m.created_at, m.updated_at);
          const insStash = db.prepare('INSERT OR IGNORE INTO stashes (id, campaign_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
          for (const x of stashes.filter((x) => x?.id).map(normalizeStash).slice(-1)) insStash.run(x.id, cid, JSON.stringify(x), x.created_at, x.updated_at);
          const insAsset = db.prepare('INSERT OR IGNORE INTO map_assets (id, campaign_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
          for (const x of mapAssets.map(normalizeMapAsset)) insAsset.run(x.id, cid, JSON.stringify(x), x.created_at, x.updated_at);
          const insStamp = db.prepare('INSERT OR IGNORE INTO map_stamps (id, campaign_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
          for (const x of mapStamps.map(normalizeMapStamp)) insStamp.run(x.id, cid, JSON.stringify(x), x.created_at, x.updated_at);
          // Campaign modules and their fields' values (modules/store.js), each as its last line.
          const insModule = db.prepare('INSERT OR IGNORE INTO modules (id, campaign_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
          for (const x of modules.filter((m) => m?.id)) insModule.run(String(x.id), cid, JSON.stringify(x), String(x.created_at ?? ''), String(x.updated_at ?? ''));
          const insModuleData = db.prepare('INSERT OR IGNORE INTO module_data (id, campaign_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
          for (const x of moduleData.filter((m) => m?.id)) insModuleData.run(String(x.id), cid, JSON.stringify(x), String(x.created_at ?? ''), String(x.updated_at ?? ''));
          const insPage = db.prepare('INSERT OR IGNORE INTO wiki_pages (id, campaign_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
          for (const x of wiki.map(normalizeWikiPage)) insPage.run(x.id, cid, JSON.stringify(x), x.created_at, x.updated_at);
          const insBoard = db.prepare('INSERT OR IGNORE INTO wiki_boards (id, campaign_id, owner, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
          for (const x of wikiBoards.filter((b) => b?.id)) insBoard.run(String(x.id), cid, Number(x.owner) || 0, JSON.stringify(x), String(x.created_at ?? ''), String(x.updated_at ?? ''));
          const insProposal = db.prepare('INSERT OR IGNORE INTO wiki_proposals (id, campaign_id, status, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
          for (const x of wikiProposals.filter((p) => p?.id)) insProposal.run(String(x.id), cid, String(x.status ?? 'pending'), JSON.stringify(x), String(x.created_at ?? ''), String(x.updated_at ?? x.created_at ?? ''));
          const insRest = db.prepare('INSERT OR IGNORE INTO rests (id, campaign_id, kind, at, data) VALUES (?, ?, ?, ?, ?)');
          for (const r of rests.map(normalizeRest)) insRest.run(r.id, cid, r.kind, r.at, JSON.stringify(r));
          const insChat = db.prepare('INSERT OR IGNORE INTO chat_messages (id, campaign_id, user_id, to_user_id, text, sent_at) VALUES (?, ?, ?, ?, ?, ?)');
          for (const m of chat.map(normalizeChat)) insChat.run(m.id, cid, m.user_id, m.to, m.text, m.sent_at);
          restored.push(campaign.slug);
        }
      })();
      return restored;
    },
  };
  return store;
}
