/**
 * Cover on the map (PHB "Cover", DMG "Variant: Cover" for how to find it on a grid): half cover is +2 to
 * AC and Dexterity saves, three-quarters +5, total cover can't be targeted directly. Worked out from the
 * walls and the creatures between the attacker (or a spell's point of origin) and the target; the
 * attacker or the DM can pick another level in the attack picker (the table's call wins).
 *
 * How (the DMG's grid rule): pick the corner of the attacker's space that sees the target best and draw a
 * line from it to each corner of the target's space. One or two lines blocked: half cover; three or four:
 * three-quarters; all four and the straight line between them blocked by a wall that blocks sight: total.
 * A creature in the way gives half cover at most (PHB). Low walls (obstacles) give cover but never total.
 * Corners are pulled in a little, so a line running along a wall's face doesn't count. Heights aren't
 * counted (a creature on a balcony behind a railing still gets the railing's cover).
 */
import { squarePx } from './map.js';
import { blockingWalls, segmentsCross, sightWalls } from './map-sight.js';

export const COVER_LEVELS = ['none', 'half', 'three_quarters', 'total'];
/** What each level adds to AC and Dexterity saves, and its name. */
export const COVER = {
  none: { bonus: 0, name: 'No cover' },
  half: { bonus: 2, name: 'Half cover' },
  three_quarters: { bonus: 5, name: 'Three-quarters cover' },
  total: { bonus: null, name: 'Total cover' },
};

const INSET = 0.08; // of a square: how far corners are pulled in

/** A token's space: its corners (pulled in) and its middle. A point (a spell's origin) is just itself. */
function space(map, t) {
  if (t.size == null) return { corners: [{ x: t.x, y: t.y }], mid: { x: t.x, y: t.y } };
  const g = squarePx(map);
  const half = (Math.max(1, t.size) * g) / 2 - INSET * g;
  return {
    corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => ({ x: t.x + sx * half, y: t.y + sy * half })),
    mid: { x: t.x, y: t.y },
  };
}

/** Does the line a-b pass through a creature's space (a circle a little smaller than its token)? */
function throughToken(map, a, b, t) {
  const r = (Math.max(1, t.size) * squarePx(map)) / 2 * 0.8;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const k = Math.max(0, Math.min(1, ((t.x - a.x) * dx + (t.y - a.y) * dy) / len2));
  return Math.hypot(a.x + k * dx - t.x, a.y + k * dy - t.y) < r;
}

/**
 * The cover a target has against `from` (a token, or a point of origin { x, y } with no size).
 * Returns { level, bonus, reason }: reason in a few words ("a wall", "Bram is in the way").
 */
export function coverFrom(map, from, target) {
  const walls = blockingWalls(map);
  const seeWalls = sightWalls(map);
  const wallOn = (a, b, list = walls) => list.some((w) => segmentsCross(a, b, { x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }));
  // Creatures between them: not the two of them, not Tiny ones, not anyone standing where the origin is.
  const others = (map.tokens ?? []).filter((t) => t.id !== target.id && t.id !== from.id && (t.size ?? 1) >= 1 && !(from.size == null && Math.hypot(t.x - from.x, t.y - from.y) < 1));
  const A = space(map, from);
  const T = space(map, target);
  let best = null;
  for (const c of A.corners) {
    let wall = 0;
    let any = 0;
    let who = null;
    for (const d of T.corners) {
      const byWall = wallOn(c, d);
      const byToken = !byWall && others.find((t) => throughToken(map, c, d, t));
      if (byWall) wall += 1;
      if (byWall || byToken) any += 1;
      if (byToken && !who) who = byToken;
    }
    const level = wall >= 3 ? 'three_quarters' : wall >= 1 || any >= 1 ? 'half' : 'none';
    const rank = COVER_LEVELS.indexOf(level);
    if (!best || rank < best.rank || (rank === best.rank && wall < best.wall)) best = { rank, level, wall, who };
    if (rank === 0) break;
  }
  if (best.wall === 4 && wallOn(A.mid, T.mid, seeWalls)) return { level: 'total', bonus: null, reason: 'walls all the way' };
  const reason = best.level === 'none' ? '' : best.wall ? (walls.some((w) => w.kind === 'low') && !seeWalls.length ? 'an obstacle' : 'a wall') : `${best.who.name} is in the way`;
  return { level: best.level, bonus: COVER[best.level].bonus, reason };
}
