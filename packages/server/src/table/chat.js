/**
 * The table chat (gaps list, 2026-12-01): a message to everyone in the
 * campaign, or a whisper to one person. A whisper is seen by whoever sent it,
 * whoever it's to, and the DM (the DM sees every whisper, as in most virtual
 * tabletops). Source data, archive first (chat.jsonl, one line a message),
 * mirrored in chat_messages and restored. Not given to the archivist (like
 * dice rolls; the owner's call if wanted). `events` emits 'message' for the
 * live stream (routes/table.js), which sends it only to who may see it.
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { BadRequestError } from '../store.js';

export const MAX_CHAT_TEXT = 2000;
export const CHAT_LOG = 200;

export const normalizeChat = (m = {}) => ({
  id: String(m.id),
  user_id: Number(m.user_id),
  to: m.to == null ? null : Number(m.to),
  text: String(m.text ?? '').slice(0, MAX_CHAT_TEXT),
  sent_at: String(m.sent_at ?? ''),
});

/** Whether someone sees a message: everyone's, theirs, to them, or any whisper for the DM. */
export const canSeeChat = (m, { role, userId }) => m.to == null || m.user_id === userId || m.to === userId || role === 'dm';

export function createChat({ db, archive, store }) {
  const events = new EventEmitter();
  events.setMaxListeners(0);
  const nameOf = (cid, uid) =>
    db.prepare('SELECT COALESCE(m.character_name, u.name) AS name, u.name AS account, m.role FROM users u LEFT JOIN memberships m ON m.user_id = u.id AND m.campaign_id = ? WHERE u.id = ?').get(cid, uid) ?? {};
  const fromRow = (r) => normalizeChat({ id: r.id, user_id: r.user_id, to: r.to_user_id, text: r.text, sent_at: r.sent_at });

  return {
    events,

    /** A message as the page gets it: who sent it and who it's to, by name. */
    view(cid, m) {
      const from = nameOf(cid, m.user_id);
      const to = m.to == null ? null : nameOf(cid, m.to);
      return { ...m, name: from.name ?? '?', from_dm: from.role === 'dm', to_name: to ? (to.role === 'dm' ? 'the DM' : to.name ?? '?') : null };
    },

    /** The last messages someone may see, oldest first. */
    list(cid, a, { limit = CHAT_LOG } = {}) {
      const rows = a.role === 'dm'
        ? db.prepare('SELECT * FROM chat_messages WHERE campaign_id = ? ORDER BY sent_at DESC, rowid DESC LIMIT ?').all(cid, limit)
        : db.prepare('SELECT * FROM chat_messages WHERE campaign_id = ? AND (to_user_id IS NULL OR user_id = ? OR to_user_id = ?) ORDER BY sent_at DESC, rowid DESC LIMIT ?').all(cid, a.userId, a.userId, limit);
      return rows.reverse().map((r) => this.view(cid, fromRow(r)));
    },

    /** Send one: to null (everyone) or someone in the campaign. Archived first, then sent live. */
    send(cid, userId, { text, to = null }) {
      const clean = String(text ?? '').trim();
      if (!clean) throw new BadRequestError('Write something to send.');
      if (to != null) {
        if (to === userId) throw new BadRequestError("You can't whisper to yourself.");
        if (!store.roster(cid).some((m) => m.user_id === to)) throw new BadRequestError("They aren't in this campaign.");
      }
      const m = normalizeChat({ id: crypto.randomBytes(5).toString('hex'), user_id: userId, to, text: clean, sent_at: new Date().toISOString() });
      archive.appendChat(store.getCampaign(cid).slug, m);
      db.prepare('INSERT INTO chat_messages (id, campaign_id, user_id, to_user_id, text, sent_at) VALUES (?, ?, ?, ?, ?, ?)').run(m.id, cid, m.user_id, m.to, m.text, m.sent_at);
      events.emit('message', { ...m, campaign_id: cid });
      return this.view(cid, m);
    },
  };
}
