/**
 * Walking in the 3D view. You move at once, kept out of the walls by map3d; your token follows as ordinary
 * moves the server checks (shared/map-walk.js), every half second and when you stop. If the server says no,
 * you're back where your token is. Where you are is `at`, in the map's pixels.
 *
 * Furniture and obstacles are solid: you go round them, or jump or climb onto them. How high you jump is your
 * token's (`jump`, by your Strength); how high your feet are is this page's own business: the server's token is
 * on the same square either way, and pays for climbing obstacles (pathCost).
 */
import { api } from '../../page/api.js';
import { feetPerPx } from '/shared/map-3d.js';
import { squarePx } from '/shared/map.js';
import { FALL_CONDITIONS, isFlying, tokenGround, tokenTall } from '/shared/map.js';
import { inTheWay, overSolid, raisedBy, standsOn, STEP_OVER_FT, stepBetween, tokenAt, walkedMove, walkWalls } from '/shared/map-walk.js';
import { base, report, state } from '../state.js';
import { onMap } from '../map.js';

const WALK = 10; // feet a second
const RUN = 20;
const WIDE = 1.1; // feet from your middle to a wall: half its thickness, and a little
const USUAL = { run: 3, stand: 1, from: 10 }; // Strength 10
const HOP = 0.5; // feet: a jump too weak to count still shows
const FALL = 34; // feet a second, each second
const CLIMB = 7; // feet a second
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
    /** The thing you're walking into: { top (feet), stops (too high to step onto) }, or null. */
    push: null,
    /** In the air: jumping, falling or climbing. */
    air: false,
  };
  let solids = []; // what stands on the map (solidsOf)
  let foot = null; // how high your feet are, in feet; null: where the token stands
  let speed = 0; // upwards
  let runUp = 0; // feet walked without stopping: a jump goes higher after enough of them
  let trail = [];
  let known = null; // where the server has the token
  let sent = null; // where it will be once the server has taken what was sent
  let busy = null; // the move on its way
  let lastSend = 0;
  let lastStep = 0;
  let wallsFor = '';

  const land = (token) => {
    Object.assign(walk, { id: token.id, at: { x: token.x, y: token.y, under: !!token.under }, edge: null, push: null, air: false });
    foot = null;
    speed = 0;
    runUp = 0;
    known = sent = { x: token.x, y: token.y };
    trail = [walk.at];
  };

  /** Start again from the token (another map). */
  walk.forget = () => { walk.id = null; };

  /** What stands on the map now. */
  walk.setSolids = (list) => {
    solids = list;
    wallsFor = '';
  };

  const groundOf = (map, token) => tokenGround(map, { ...token, ...walk.at }) + (token.elevation ?? 0);

  /** How high your feet are, in feet. */
  walk.foot = (map, token) => {
    if (foot != null && !isFlying(token)) return foot;
    const ground = groundOf(map, token);
    if (isFlying(token)) return ground;
    const k = feetPerPx(map);
    foot = ground + raisedBy(solids, walk.at.x * k, walk.at.y * k, ground);
    return foot;
  };

  /** One frame of going up and down: a jump, a climb, a fall. `jump`: Space was just pressed; `climb`: it's held. True while you do. */
  walk.rise = (map, token, { jump, climb, seconds }) => {
    walk.air = false;
    if (isFlying(token)) {
      foot = null;
      return false;
    }
    const k = feetPerPx(map);
    const was = walk.foot(map, token);
    const ground = groundOf(map, token);
    const floor = Math.max(ground, standsOn(solids, walk.at.x * k, walk.at.y * k, was));
    if (climb && !jump && walk.push && speed <= CLIMB) {
      foot = Math.min(walk.push.top, was + CLIMB * seconds);
      speed = 0;
    } else {
      const held = (token.conditions ?? []).some((c) => FALL_CONDITIONS.includes(c)); // prone, grappled...: no jumping
      if (was - floor < 0.01 && jump && !held) {
        const high = token.jump ?? USUAL;
        speed = Math.sqrt(2 * FALL * Math.max(HOP, runUp >= high.from ? high.run : high.stand));
        runUp = 0;
      } else if (was <= floor || (speed === 0 && was - floor <= STEP_OVER_FT)) {
        foot = floor;
        speed = 0;
        return false;
      }
      speed -= FALL * seconds;
      foot = Math.max(floor, was + speed * seconds);
      if (foot === floor) speed = 0;
    }
    const lid = map.ceiling == null ? Infinity : Math.max(floor, map.ceiling - tokenTall(token) - 0.3);
    if (foot > lid) {
      foot = lid;
      speed = Math.min(0, speed);
    }
    walk.air = foot > floor;
    return true;
  };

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
    walk.push = null;
    if (!forward && !right) {
      runUp = 0;
      return null;
    }
    const k = feetPerPx(map);
    const feet = walk.foot(map, token);
    const blocks = inTheWay(solids, walk.at.x * k, walk.at.y * k, feet);
    const key = [token.id, map.version, token.elevation, map.id, ...blocks.map((s) => solids.indexOf(s))].join();
    if (key !== wallsFor) {
      wallsFor = key;
      const walls = walkWalls(map, token);
      const lines = new Float32Array(walls.length + blocks.reduce((n, s) => n + s.lines.length, 0));
      lines.set(walls);
      lines.set(blocks.flatMap((s) => s.lines), walls.length);
      map3d.setWalls(lines);
    }
    const far = ((fast ? RUN : WALK) * seconds) / Math.max(1, Math.hypot(forward, right));
    const way = [Math.sin(yaw) * forward + Math.cos(yaw) * right, -Math.cos(yaw) * forward + Math.sin(yaw) * right].map((v) => v * far);
    const from = walk.at;
    const ahead = (d) => [from.x * k + (way[0] / far) * d, from.y * k + (way[1] / far) * d];
    // Still pushing when it's low enough to step onto, so a climb goes all the way up.
    const into = solids.find((s) => s.flat && s.top > feet + 0.01 && s.bottom <= feet + 0.01 && [0.6, 1.2].some((d) => overSolid(s, ...ahead(d), 0.1)));
    if (into) walk.push = { top: into.top, stops: blocks.includes(into) };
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
      if (step.climb) foot = groundOf(map, token); // down a ledge by climbing, not falling
      const last = trail.at(-1);
      if (!last || Math.hypot(at.x - last.x, at.y - last.y) > squarePx(map) / 4) trail.push(walk.at);
      if (trail.length > LONGEST) trail = trail.filter((_, i) => i % 2 === 0);
      lastStep = now;
      if (!walk.air) runUp += Math.hypot(moved.x, moved.y);
      return moved;
    }
    runUp = 0;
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
