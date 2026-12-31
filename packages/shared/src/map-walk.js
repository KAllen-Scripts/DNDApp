/**
 * Walking about in the 3D map (docs/spec/map-3d.md): what stops someone's feet, and the token move a walk
 * comes to. The rules are the 2D map's own (moveBlocked, levelWalker...): the server checks the move with
 * the same ones. Points are in the map's pixels.
 */
import { blockingWalls, climbable, flyingElevation, groundAt, isFlying, levelWalker, LOW_WALL_FT, moveBlocked, obstaclesOver, sheerBlocked, snapToken, squarePx, wallTopAt } from './map.js';
import { feetPerPx, standing, THING_FILL, trunkWide } from './map-3d.js';

/** Up or down this far (feet) is a step; further is a climb, which nobody does by accident. */
export const STEP_FT = 4;
export const MAX_WAYPOINTS = 50; // what the server takes in one move

/** The lines this token can't walk through, for map3d: x1, y1, x2, y2 each, in feet. Obstacles are solids to climb over (solidsOf); one flying goes over what it's higher than. */
export function walkWalls(map, token) {
  const k = feetPerPx(map);
  const altitude = isFlying(token) ? groundAt(map, token.x, token.y, !!token.under) + token.elevation : null;
  const stops = (w) => {
    if (altitude == null) return !climbable(w);
    const { top, roofs } = wallTopAt(map, w, { x: (w.x1 + w.x2) / 2, y: (w.y1 + w.y2) / 2 });
    return altitude < top || roofs.some((r) => r != null && r > altitude);
  };
  return Float32Array.from(blockingWalls(map).filter(stops).flatMap((w) => [w.x1, w.y1, w.x2, w.y2].map((v) => v * k)));
}

/**
 * What the ground does between two spots close together: `feet` up or down, `climb` (more than a step with no
 * stairs or ladder, for one who can't climb), `sheer` (can't even be climbed), and whether they're then `under` a bridge.
 */
export function stepBetween(map, token, a, b) {
  if (!map.raised?.length || isFlying(token)) return { feet: 0, climb: false, sheer: false, under: !!token.under };
  const w = levelWalker(map, a, !!token.under);
  const was = w.ground;
  w.step(b.x, b.y);
  const feet = w.ground - was;
  return { feet, climb: w.wall && !token.climber && Math.abs(feet) > STEP_FT, sheer: sheerBlocked(map, a, b, token), under: w.under };
}

/** Does a straight line go up or down a bare wall, or over an obstacle (a pit or a crate walked round, not through)? */
function overLedge(map, token, a, b) {
  if (isFlying(token)) return false;
  if (obstaclesOver(map, a, b).length) return true;
  if (!map.raised?.length) return false;
  const w = levelWalker(map, a, !!token.under);
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (squarePx(map) / 4)));
  for (let k = 1; k <= n; k += 1) w.step(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n);
  return w.wall && w.climb > STEP_FT;
}

/**
 * The move that takes a token from where it is to the square someone has walked to: { x, y, path (waypoints),
 * left (the trail from the last waypoint on) }, or null when it's there already or no straight legs get to the
 * middle of that square. `trail`: where they walked since, oldest first, ending where they are.
 */
export function walkedMove(map, token, trail) {
  const here = trail.at(-1);
  if (!here) return null;
  const to = snapToken(map, token, here.x, here.y);
  if (Math.abs(to.x - token.x) < 0.01 && Math.abs(to.y - token.y) < 0.01) return null;
  const find = (clear) => {
    const path = [];
    let from = { x: token.x, y: token.y };
    let at = -1;
    while (!clear(from, to)) {
      let next = trail.length - 1;
      while (next > at && !clear(from, trail[next])) next -= 1;
      if (next <= at || path.length >= MAX_WAYPOINTS) return null;
      from = trail[next];
      at = next;
      path.push([from.x, from.y]);
    }
    return { x: to.x, y: to.y, path, left: trail.slice(Math.max(0, at)) };
  };
  const open = (a, b) => !moveBlocked(map, a, b, token);
  // Round a pit as they walked it; straight over a ledge only when that's where they went.
  return find((a, b) => open(a, b) && !overLedge(map, token, a, b)) ?? find(open);
}

// ---------- furniture and obstacles: solid in 3D, to climb onto ----------

/** Things up to this high (feet) are walked over; higher ones are jumped or climbed onto, or walked round. */
export const STEP_OVER_FT = 1.25;
/** The highest thing someone put down on it stands on rather than in (feet). There's no highest that can be climbed: the books give none. */
export const STAND_FT = 4.5;
const FENCE_FT = 0.4; // half as thick as a fence is to someone standing on it
const BODY_FT = 5; // how much of someone has to fit under a thing
const INSET = 0.5; // map3d keeps people half a wall's thickness further from a line than from a thing
// Pushed through, or not really there.
const SOFT = new Set('tall_grass ferns crops reeds bush bush_berry sunflowers thorns portal waterfall banner tapestry web'.split(' '));

/** Is a spot (feet) over a thing's footprint, grown by `more` feet? */
export function overSolid(s, x, z, more = 0) {
  const [dx, dz] = [x - s.x, z - s.z];
  const [a, b] = [dx * s.cos + dz * s.sin, dz * s.cos - dx * s.sin];
  const [hw, hd] = [Math.max(0.01, s.hw + more), Math.max(0.01, s.hd + more)];
  return s.round ? (a / hw) ** 2 + (b / hd) ** 2 <= 1 : Math.abs(a) <= hw && Math.abs(b) <= hd;
}

/**
 * What stands on the map as solid shapes, from the scene list's things: [{ x, z, hw, hd (half its size), cos,
 * sin, round, bottom, top, flat (you can stand on it), lines }], in feet, and the map's fences and low walls
 * with them. Not what the map's own walls already keep everyone out of (a pillar): the server wouldn't let a
 * token onto those either.
 */
export function solidsOf(map, things) {
  const k = feetPerPx(map);
  const out = [];
  for (const t of things) {
    const s = standing(t.a);
    if (s.from > 0 || SOFT.has(t.a)) continue;
    const tree = s.shape === 'tree' || s.shape === 'pine';
    const angle = (t.rot * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const [hw, hd] = tree ? Array(2).fill(trunkWide(t.w * k) / 2) : [t.w, t.h].map((v) => (v * k * THING_FILL) / 2);
    const ways = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => [a * (hw + 0.5), b * (hd + 0.5)]);
    if (ways.every(([a, b]) => moveBlocked(map, t, { x: t.x + (a * cos - b * sin) / k, y: t.y + (a * sin + b * cos) / k }))) continue;
    const ground = groundAt(map, t.x, t.y);
    const round = tree || s.shape === 'round';
    const [iw, id] = [hw, hd].map((v) => Math.max(0.02, v - INSET));
    const corners = round ? Array.from({ length: 10 }, (_, i) => [Math.cos((i * Math.PI) / 5) * iw, Math.sin((i * Math.PI) / 5) * id]) : [[-iw, -id], [iw, -id], [iw, id], [-iw, id]];
    const at = corners.map(([a, b]) => [t.x * k + a * cos - b * sin, t.y * k + a * sin + b * cos]);
    out.push({ x: t.x * k, z: t.y * k, hw, hd, cos, sin, round, bottom: ground, top: ground + s.tall, flat: !tree, lines: at.flatMap((p, i) => [...p, ...at[(i + 1) % at.length]]) });
  }
  for (const w of blockingWalls(map)) {
    if (!climbable(w) || (w.tall && things.length)) continue; // a crate's sides: the crate is one of the things
    const [x1, y1, x2, y2] = [w.x1, w.y1, w.x2, w.y2].map((v) => v * k);
    const long = Math.hypot(x2 - x1, y2 - y1);
    const ground = Math.min(...[[w.x1, w.y1], [(w.x1 + w.x2) / 2, (w.y1 + w.y2) / 2], [w.x2, w.y2]].map(([x, y]) => groundAt(map, x, y)));
    out.push({ x: (x1 + x2) / 2, z: (y1 + y2) / 2, hw: long / 2, hd: FENCE_FT, cos: (x2 - x1) / long, sin: (y2 - y1) / long, round: false, bottom: ground, top: ground + (w.tall ?? LOW_WALL_FT), flat: true, lines: [x1, y1, x2, y2] });
  }
  return out;
}

/** The top of what's under someone's feet (feet), when they're at `foot` or high enough to step onto it; -Infinity for only the ground. */
export const standsOn = (solids, x, z, foot) => solids.reduce((best, s) => (s.flat && s.top <= foot + STEP_OVER_FT && s.top > best && overSolid(s, x, z) ? s.top : best), -Infinity);

/** What's in the way of someone with their feet at `foot`, of the things near them. A thing they're already in doesn't hold them there. */
export const inTheWay = (solids, x, z, foot) => solids.filter((s) => s.top > foot + STEP_OVER_FT && s.bottom < foot + BODY_FT && overSolid(s, x, z, 6) && !overSolid(s, x, z, -INSET));

/** How far above the ground someone put down here stands: on a table or a chair, not in it (feet). */
export const raisedBy = (solids, x, z, ground) => Math.max(0, standsOn(solids, x, z, ground + STAND_FT - STEP_OVER_FT) - ground);

/** The token as it is with its feet somewhere else: how high it flies there, and whether it's under a bridge. */
export const tokenAt = (map, token, { x, y, under }) => ({ ...token, x, y, under, ...(isFlying(token) && { elevation: flyingElevation(map, token, token, { x, y }) }) });
