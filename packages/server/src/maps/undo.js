/**
 * Undo for the DM's map editing (gaps list, 2026-11-30): takes back the DM's last change to a map's
 * set-up (walls, fog, lights, terrain, heights, roofs, stairs, roads, places, links, the AI's or a
 * file's walls) or a token they added or removed. It works from the map's archived change lines: the
 * map as it was before that change gives back just the parts the change touched, so everything else
 * that happened since (tokens moving, doors opening, a fight) stays. An undo is itself a change line
 * (`undo <version>`), so the next Undo goes one further back.
 */
import { applyJson } from '../sheets/store.js';
import { normalizeMap } from '@dndapp/shared/map.js';

/** The change reasons that can be undone, and what to call them ("Undid: the walls"). */
export const UNDOABLE = {
  walls: 'a wall or door change',
  'walls drafted by the AI': "the AI's walls",
  'walls from a file': 'walls from a file',
  'walls from the file': 'walls from a file',
  fog: 'a fog change',
  lights: 'a light change',
  terrain: 'a difficult terrain change',
  'raised areas': 'a height change',
  roofs: 'a roof change',
  'stairs and ladders': 'a stairs or ladder change',
  roads: 'a road or river change',
  places: 'a place change',
  links: 'a link change',
  'token added': 'adding a token',
  'token removed': 'removing a token',
};

const UNDO_RE = /^undo (\d+)$/;

/**
 * The DM's newest change to undo on a map, from its change lines: { entry, before, after, label },
 * or null when there's nothing left. `skip`: versions to pass over too. `before`/`after` are the map just before and after that change.
 */
export function lastUndoable(entries, userId, skip = new Set()) {
  const undone = new Set([...skip, ...entries.map((e) => UNDO_RE.exec(e.reason ?? '')?.[1]).filter(Boolean).map(Number)]);
  let at = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.by === userId && UNDOABLE[e.reason] && !undone.has(e.version)) {
      at = i;
      break;
    }
  }
  if (at < 0) return null;
  let doc = {};
  for (const e of entries.slice(0, at)) doc = applyJson(doc, e.changes);
  const before = normalizeMap(structuredClone(doc));
  const after = normalizeMap(applyJson(doc, entries[at].changes));
  return { entry: entries[at], before, after, label: UNDOABLE[entries[at].reason] };
}

const ids = (list) => new Set(list.map((x) => x.id));

/** Put back on `doc` (the map now) the parts that change touched, as they were before it. */
export function undoInto(doc, { entry, before, after }) {
  const tokensOnly = entry.reason === 'token added' || entry.reason === 'token removed';
  const keys = tokensOnly ? ['tokens'] : [...new Set(entry.changes.map((c) => c.p[0]).filter((k) => k != null))];
  for (const key of keys) {
    if (key === 'tokens') {
      // A token the change added goes; one it removed comes back (where it was, and in the fight if there still is one).
      const was = ids(before.tokens);
      const now = ids(after.tokens);
      const added = new Set([...now].filter((id) => !was.has(id)));
      doc.tokens = doc.tokens.filter((t) => !added.has(t.id));
      const here = ids(doc.tokens);
      for (const t of before.tokens) {
        if (now.has(t.id) || here.has(t.id)) continue;
        doc.tokens.push(structuredClone(t));
        const fought = before.combat?.entries?.find((e) => e.id === t.id);
        if (fought && doc.combat && !doc.combat.entries.some((e) => e.id === t.id)) doc.combat.entries.push(structuredClone(fought));
      }
      if (doc.combat?.entries) doc.combat.entries = doc.combat.entries.filter((e) => !added.has(e.id));
    } else if (key === 'walls') {
      // Doors keep whether they're open now (players open and close them).
      const open = new Map(doc.walls.map((w) => [w.id, w.open]));
      doc.walls = before.walls.map((w) => (open.has(w.id) ? { ...structuredClone(w), open: open.get(w.id) } : structuredClone(w)));
    } else {
      doc[key] = structuredClone(before[key]);
    }
  }
  return doc;
}
