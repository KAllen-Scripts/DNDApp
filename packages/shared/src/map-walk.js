/**
 * Walking about in the 3D map (docs/spec/map-3d.md): what stops someone's feet, and the token move a walk
 * comes to. The rules are the 2D map's own (moveBlocked, levelWalker...): the server checks the move with
 * the same ones. Points are in the map's pixels.
 */
import { blockingWalls, flyingElevation, groundAt, isFlying, levelWalker, moveBlocked, sheerBlocked, snapToken, squarePx, wallTopAt } from './map.js';
import { feetPerPx } from './map-3d.js';

/** Up or down this far (feet) is a step; further is a climb, which nobody does by accident. */
export const STEP_FT = 4;
export const MAX_WAYPOINTS = 50; // what the server takes in one move

/** The lines this token can't walk through, for map3d: x1, y1, x2, y2 each, in feet. One flying goes over those it's higher than. */
export function walkWalls(map, token) {
  const k = feetPerPx(map);
  const altitude = isFlying(token) ? groundAt(map, token.x, token.y, !!token.under) + token.elevation : null;
  const stops = (w) => {
    if (altitude == null) return true;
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

/** Does a straight line go up or down a bare wall (a pit walked round, not through)? */
function overLedge(map, token, a, b) {
  if (!map.raised?.length || isFlying(token)) return false;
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

/** The token as it is with its feet somewhere else: how high it flies there, and whether it's under a bridge. */
export const tokenAt = (map, token, { x, y, under }) => ({ ...token, x, y, under, ...(isFlying(token) && { elevation: flyingElevation(map, token, token, { x, y }) }) });
