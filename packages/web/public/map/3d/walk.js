/**
 * Walking in the 3D view. You move at once, kept out of the walls by map3d; your token follows as ordinary
 * moves the server checks (shared/map-walk.js), every half second and when you stop. If the server says no,
 * you're back where your token is. Where you are is `at`, in the map's pixels.
 */
import { api } from '../../page/api.js';
import { feetPerPx } from '/shared/map-3d.js';
import { squarePx } from '/shared/map.js';
import { stepBetween, tokenAt, walkedMove, walkWalls } from '/shared/map-walk.js';
import { base, report, state } from '../state.js';
import { onMap } from '../map.js';

const WALK = 10; // feet a second
const RUN = 20;
const WIDE = 1.1; // feet from your middle to a wall: half its thickness, and a little
const SEND_MS = 500;
const STILL_MS = 250;
const LONGEST = 400; // spots kept of the way walked
const TURNS = [0, 0.5, -0.5, 1, -1, 1.45, -1.45]; // along an edge you can't step over

const same = (a, b) => !!a && !!b && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;

export function createWalk(map3d) {
  const walk = {
    id: null, // whose feet
    at: null, // { x, y, under }
    /** Why you've stopped at an edge: { feet, sheer }, or null. */
    edge: null,
  };
  let trail = [];
  let known = null; // where the server has the token
  let sent = null; // where it will be once the server has taken what was sent
  let busy = null; // the move on its way
  let lastSend = 0;
  let lastStep = 0;
  let wallsFor = '';

  const land = (token) => {
    Object.assign(walk, { id: token.id, at: { x: token.x, y: token.y, under: !!token.under }, edge: null });
    known = sent = { x: token.x, y: token.y };
    trail = [walk.at];
  };

  /** Start again from the token (another map). */
  walk.forget = () => { walk.id = null; };

  /** Go by the server's token: true when someone else moved it (or it's another token), and you with it. */
  walk.sync = (token) => {
    if (token.id === walk.id && (same(token, known) || same(token, sent))) {
      known = { x: token.x, y: token.y };
      return false;
    }
    land(token);
    return true;
  };

  /** The token as if it were already where you are. */
  walk.token = (map, token) => (same(walk.at, token) ? token : tokenAt(map, token, walk.at));

  /** One frame of walking. `forward`, `right`: -1 to 1. Returns how far you went, in feet: { x, y }, or null. */
  walk.step = (map, token, { forward, right, yaw, fast, climb, seconds, now }) => {
    walk.edge = null;
    if (!forward && !right) return null;
    const k = feetPerPx(map);
    const key = [token.id, map.version, token.elevation, map.id].join();
    if (key !== wallsFor) {
      wallsFor = key;
      map3d.setWalls(walkWalls(map, token));
    }
    const far = ((fast ? RUN : WALK) * seconds) / Math.max(1, Math.hypot(forward, right));
    const way = [Math.sin(yaw) * forward + Math.cos(yaw) * right, -Math.cos(yaw) * forward + Math.sin(yaw) * right].map((v) => v * far);
    const from = walk.at;
    for (const turn of map.raised?.length ? TURNS : [0]) {
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      // Turned aside, only as far as that still goes the way you meant.
      const [dx, dy] = [(way[0] * c - way[1] * s) * c, (way[0] * s + way[1] * c) * c];
      const p = map3d.walk(from.x * k, from.y * k, dx, dy, WIDE);
      const at = { x: Math.min(map.image.width, Math.max(0, p.x / k)), y: Math.min(map.image.height, Math.max(0, p.y / k)) };
      const moved = { x: (at.x - from.x) * k, y: (at.y - from.y) * k };
      if (Math.hypot(moved.x, moved.y) < far * 0.02) continue;
      const step = stepBetween(map, { ...token, under: from.under }, from, at);
      if (step.sheer || (step.climb && !climb)) {
        walk.edge ??= { feet: Math.round(step.feet), sheer: step.sheer };
        continue;
      }
      walk.at = { ...at, under: step.under };
      const last = trail.at(-1);
      if (!last || Math.hypot(at.x - last.x, at.y - last.y) > squarePx(map) / 4) trail.push(walk.at);
      if (trail.length > LONGEST) trail = trail.filter((_, i) => i % 2 === 0);
      lastStep = now;
      return moved;
    }
    return null;
  };

  /** Send the token after you, when it's time. */
  walk.send = (map, token, now) => {
    if (busy || same(walk.at, sent)) return;
    if (now - lastSend < SEND_MS && now - lastStep < STILL_MS) return;
    go(map, token, now);
  };

  function go(map, token, now) {
    const move = walkedMove(map, { ...token, ...sent }, [...trail, walk.at]);
    if (!move) return null;
    lastSend = now;
    trail = move.left;
    sent = { x: move.x, y: move.y };
    const { path } = move;
    const { id } = token;
    busy = state.guarded(() => api('PATCH', `${base()}/${map.id}/tokens/${id}`, { x: move.x, y: move.y, ...(path.length && { path }) }))
      .then((res) => { if (res) onMap(res.map); })
      .catch((err) => {
        report(err);
        walk.id = null; // back to where the token is
      })
      .finally(() => { busy = null; });
    return busy;
  }

  /** The token to where you are, before something that depends on it (a door, a way out). */
  walk.catchUp = async (map, token) => {
    await busy;
    if (walk.id === token.id) await go(state.current?.id === map.id ? state.current : map, token, performance.now());
  };

  return walk;
}
