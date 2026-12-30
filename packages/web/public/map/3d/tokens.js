/**
 * Creatures on the 3D map: which are drawn, where and how big. Only the tokens this viewer was sent, and
 * only where their fog lets them see now. What they look like is figures.js. What stands in front
 * (shelves, which don't block sight by the rules) leaves them faintly showing, so 3D never hides a
 * creature the 2D map shows.
 */
import { feetPerPx } from '/shared/map-3d.js';
import { squarePx, tokenGround, tokenTall } from '/shared/map.js';
import { createCard, MODELS } from './figures.js';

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
    /** Put the map's tokens where they are. `me`: whose eyes these are (not drawn); `seen(x, y)`: 0 to 255; `light(x, y)`: how bright, 0 to 1; `through`: show them faintly behind things. */
    update(map, { me, seen, light, through }) {
      const k = feetPerPx(map);
      for (const id of [...drawn.keys()]) if (id === me || !map.tokens.some((t) => t.id === id)) remove(id);
      for (const t of map.tokens) {
        if (t.id === me) continue;
        const tall = Math.max(1.5, tokenTall(t));
        const wide = Math.min(t.size * squarePx(map) * k, Math.max(1.2, tall * 0.7));
        const figure = figureFor(t);
        figure.update(t, { wide, tall, light: light(t.x, t.y), through });
        figure.object.position.set(t.x * k, tokenGround(map, t) + (t.elevation ?? 0), t.y * k);
        // Any part of its space in sight shows it, as for a big creature round a corner.
        const reach = t.size * squarePx(map) * 0.4;
        figure.object.visible = [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach]].some(([dx, dy]) => seen(t.x + dx, t.y + dy) > 128);
      }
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
