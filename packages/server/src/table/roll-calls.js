/**
 * Rolls the DM calls for: "Everyone roll Perception", "Dexterity save, DC 15". The DM picks the test, who
 * rolls (everyone or chosen players), a DC (shown, hidden from the players, or none), advantage or
 * disadvantage for all, and whether the rolls are secret (only the DM sees them). Each player gets a
 * prompt; one tap rolls it from their sheet on the server (routes/roll-calls.js) and the result comes back
 * to the DM's list. Database only, like rolls; `events` emits 'call' with every change (routes/table.js
 * sends it live).
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { callLabel, makesDc } from '@dndapp/shared/roll-calls.js';
import { BadRequestError, NotFoundError } from '../store.js';

/** A call read from the database, with anything unknown dropped. */
export function normalizeCall(c = {}) {
  const ids = (list) => (Array.isArray(list) ? [...new Set(list.map(Number).filter(Number.isInteger))] : []);
  const results = {};
  for (const [uid, r] of Object.entries(c.results ?? {})) {
    if (!r || !Number.isInteger(Number(uid))) continue;
    results[uid] = { roll_id: r.roll_id ?? null, total: Number(r.total) || 0, natural: r.natural ?? null, label: String(r.label ?? ''), at: String(r.at ?? '') };
  }
  const dc = Number.isInteger(c.dc) ? c.dc : null;
  return {
    id: String(c.id),
    at: String(c.at ?? ''),
    closed_at: c.closed_at ?? null,
    by: c.by ?? null,
    kind: c.kind,
    ability: c.ability ?? null,
    skill: c.skill ?? null,
    label: String(c.label || callLabel(c)),
    dc,
    hide_dc: dc != null && !!c.hide_dc,
    mode: ['advantage', 'disadvantage'].includes(c.mode) ? c.mode : 'normal',
    visibility: c.visibility === 'dm' ? 'dm' : 'party',
    user_ids: ids(c.user_ids),
    results,
  };
}

/** Who hears about a call: the DM, and the players asked to roll. */
export const canHearCall = (call, { role, userId }) => role === 'dm' || call.user_ids.includes(userId);

export function createRollCalls({ db }) {
  const events = new EventEmitter();
  events.setMaxListeners(0);

  const players = (cid) =>
    db.prepare("SELECT u.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.campaign_id = ? AND m.role = 'player' AND u.revoked_at IS NULL ORDER BY u.id").all(cid).map((r) => r.id);
  const nameOf = (cid, userId) =>
    db.prepare('SELECT COALESCE(m.character_name, u.name) AS name FROM users u LEFT JOIN memberships m ON m.user_id = u.id AND m.campaign_id = ? WHERE u.id = ?').get(cid, userId)?.name ?? '?';

  const read = (row) => ({ ...normalizeCall({ ...JSON.parse(row.data), closed_at: row.closed_at }), campaign_id: row.campaign_id });
  const write = (cid, call) => {
    const { campaign_id: _c, closed_at, ...data } = call;
    db.prepare('INSERT OR REPLACE INTO roll_calls (id, campaign_id, at, closed_at, data) VALUES (?, ?, ?, ?, ?)').run(call.id, cid, call.at, closed_at, JSON.stringify(data));
    const saved = { ...call, campaign_id: cid };
    events.emit('call', saved);
    return saved;
  };

  return {
    events,

    /**
     * What the page gets. The DM: everyone's row (name, rolled or not, total, natural, made the DC). A
     * player: only their own row, and the DC (and whether they made it) only when it isn't hidden.
     */
    view(call, { role, userId }) {
      const dm = role === 'dm';
      const shown = dm || !call.hide_dc;
      const row = (uid) => {
        const r = call.results[uid];
        return { user_id: uid, name: nameOf(call.campaign_id, uid), rolled: !!r, ...(r && { total: r.total, natural: r.natural, roll_id: r.roll_id, label: r.label, ...(shown && { made: makesDc(r.total, call.dc) }) }) };
      };
      return {
        id: call.id, at: call.at, open: !call.closed_at, kind: call.kind, ability: call.ability, skill: call.skill, label: call.label,
        dc: shown ? call.dc : null, hide_dc: call.hide_dc, mode: call.mode, visibility: call.visibility,
        rows: (dm ? call.user_ids : call.user_ids.filter((id) => id === userId)).map(row),
      };
    },

    get(cid, id) {
      const row = db.prepare('SELECT * FROM roll_calls WHERE campaign_id = ? AND id = ?').get(cid, String(id));
      if (!row) throw new NotFoundError('No such roll call');
      return read(row);
    },

    /** The latest calls (newest first): the DM's all, a player's only the ones they were asked to roll for. */
    list(cid, a, { limit = 10 } = {}) {
      return db.prepare('SELECT * FROM roll_calls WHERE campaign_id = ? ORDER BY at DESC, rowid DESC LIMIT 200').all(cid).map(read).filter((c) => canHearCall(c, a)).slice(0, limit);
    },

    /**
     * The DM calls for a roll: { kind, ability, skill, dc, hide_dc, mode, visibility, to: 'everyone' | [ids] }.
     * @returns the call
     */
    create(cid, { to = 'everyone', by, ...test }) {
      const all = players(cid);
      const user_ids = to === 'everyone' ? all : [...new Set(to)];
      for (const id of user_ids) if (!all.includes(id)) throw new BadRequestError(`User ${id} isn't a player in this campaign.`);
      if (!user_ids.length) throw new BadRequestError('There are no players to roll.');
      const call = normalizeCall({ ...test, id: crypto.randomBytes(5).toString('hex'), at: new Date().toISOString(), by, user_ids, results: {} });
      return write(cid, call);
    },

    /** A player's roll for a call (once each, while it's open). */
    answer(cid, id, userId, result) {
      const call = this.get(cid, id);
      this.canAnswer(call, userId);
      call.results[userId] = { roll_id: result.roll?.id ?? null, total: result.total, natural: result.natural ?? null, label: result.roll?.label ?? '', at: new Date().toISOString() };
      return write(cid, call);
    },

    /** Whether a player may still roll for a call (checked before the dice are rolled). */
    canAnswer(call, userId) {
      if (call.closed_at) throw new BadRequestError('The DM has put this roll away.');
      if (!call.user_ids.includes(userId)) throw new NotFoundError('No such roll call');
      if (call.results[userId]) throw new BadRequestError("You've already rolled for this.");
    },

    /** The DM puts a call away: players' prompts go; the results stay in the list. */
    close(cid, id) {
      const call = this.get(cid, id);
      if (call.closed_at) return call;
      return write(cid, { ...call, closed_at: new Date().toISOString() });
    },
  };
}
