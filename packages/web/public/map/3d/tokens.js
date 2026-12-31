/**
 * Creatures on the 3D map: which are drawn, where and how big. Only the tokens this viewer was sent, and
 * only where their fog lets them see now. What they look like is figures.js. What stands in front
 * (shelves, which don't block sight by the rules) leaves them faintly showing, so 3D never hides a
 * creature the 2D map shows.
 */
import { feetPerPx } from '/shared/map-3d.js';
import { squarePx, tokenGround, tokenTall } from '/shared/map.js';
import { createCard, MODELS } from './figures.js';

const GLIDE = 8; // how fast a creature gets to where it has moved (a share of what's left, a second)
const JUMP_FT = 60; // further than this it's simply there (a stair, a teleport)

/** `pictureOf(token)`: the address of its picture, or null. `onChange()`: something arrived, so update again. */
export function createTokens(draw, { pictureOf, onChange }) {
  const drawn = new Map(); // token id -> { figure, key (the model wanted, or null) }
  let stopped = false;

  const put = (one, figure) => {
    one.figure?.object.removeFromParent();
    one.figure?.dispose();
    one.figure = figure;
    draw.add(figure.object);
  };
  const remove = (id) => {
    const { figure } = drawn.get(id);
    drawn.delete(id);
    figure.object.removeFromParent();
    figure.dispose();
  };

  /** The creature's figure: a model when there's one for it, once it has loaded; the card until then, or if it fails. */
  function figureFor(token) {
    let one = drawn.get(token.id);
    if (!one) {
      one = { figure: null, key: null };
      drawn.set(token.id, one);
      put(one, createCard({ pictureOf, onChange }));
    }
    const maker = MODELS.find((m) => m.key(token) != null);
    const key = maker?.key(token) ?? null;
    if (key === one.key) return one.figure;
    if (one.key != null) put(one, createCard({ pictureOf, onChange })); // it had another model, or was getting one
    one.key = key;
    maker?.load(token, key).then((figure) => {
      if (stopped || drawn.get(token.id) !== one || one.key !== key) return figure.dispose();
      figure.object.visible = false; // until update() says it's in sight
      put(one, figure);
      onChange();
      return null;
    }).catch(() => { /* the card stays */ });
    return one.figure;
  }

  return {
    /** Put the map's tokens where they are. `me`: whose eyes these are (not drawn); `seen(x, y)`: 0 to 255; `light(x, y)`: how bright, 0 to 1; `through`: show them faintly behind things; `raised(x, z, ground)`: how far up what's under them puts them, all in feet. */
    update(map, { me, seen, light, through, raised = () => 0 }) {
      const k = feetPerPx(map);
      for (const id of [...drawn.keys()]) if (id === me || !map.tokens.some((t) => t.id === id)) remove(id);
      for (const t of map.tokens) {
        if (t.id === me) continue;
        const tall = Math.max(1.5, tokenTall(t));
        const wide = Math.min(t.size * squarePx(map) * k, Math.max(1.2, tall * 0.7));
        const figure = figureFor(t);
        figure.update(t, { wide, tall, light: light(t.x, t.y), through });
        const one = drawn.get(t.id);
        const ground = tokenGround(map, t);
        one.to = [t.x * k, ground + (t.elevation || raised(t.x * k, t.y * k, ground)), t.y * k];
        const { position } = figure.object;
        // Where it was, for a figure just put in place of another; there at once when it has only just appeared.
        if (one.at) position.set(...one.at);
        if (!one.at || !figure.object.visible || Math.hypot(...one.to.map((v, i) => v - one.at[i])) > JUMP_FT) one.at = one.to;
        position.set(...one.at);
        // Any part of its space in sight shows it, as for a big creature round a corner.
        const reach = t.size * squarePx(map) * 0.4;
        figure.object.visible = [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach]].some(([dx, dy]) => seen(t.x + dx, t.y + dy) > 128);
      }
    },
    /** Walk them on towards where they are now. True while any still moves. */
    step(seconds) {
      let moving = false;
      for (const one of drawn.values()) {
        if (!one.to || one.at === one.to) continue;
        const left = Math.hypot(...one.to.map((v, i) => v - one.at[i]));
        const part = 1 - Math.exp(-GLIDE * seconds);
        one.at = left < 0.05 ? one.to : one.at.map((v, i) => v + (one.to[i] - v) * part);
        one.figure.object.position.set(...one.at);
        moving = true;
      }
      return moving;
    },
    /** Before each picture: cards turn to the camera. */
    face(camera) {
      for (const { figure } of drawn.values()) figure.face?.(camera);
    },
    /** How many creatures are drawn now. */
    shown: () => [...drawn.values()].filter((d) => d.figure.object.visible).length,
    dispose() {
      stopped = true;
      for (const id of [...drawn.keys()]) remove(id);
    },
  };
}
