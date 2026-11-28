/**
 * Roofs drawn as roofs (owner, 2026-11-28): each of the map's roofs (the
 * Roof tool's, or the map creator's; not the map's ceiling) is drawn over
 * the tokens in play, in its material (thatch, shingles, slate, clay tiles,
 * stone: the map creator's own textures), with a ridge along its length and
 * its far slope in shade. It opens up where someone looks in: for a player
 * the roof is cut away wherever one of their own tokens sees (through a door
 * or a window, or all of it from inside); without line of sight, and for the
 * DM, a roof with someone under it fades. A token above a roof is drawn over
 * it (map.js). With the markers on it's faint, so what's under it shows.
 * Looking in only works on a roof with walls round it: on one without (a
 * roof over an open map's house that has no walls drawn) the player's sight
 * would lift all of it, so it fades instead when someone they see is under it.
 */
import { $ } from '../page/dom.js';
import { distanceToSegment, isPinMap, ownToken, pointInPolygon, sightOf, sightWalls, squarePx } from '/shared/map.js';
import { state } from './state.js';
import { fitCanvas, lightsStyle } from './lighting.js';
import { markersOn } from './markers.js';

const MATERIALS = {
  thatch: { file: 'straw', tint: '#b07a3a', strength: 0.4 },
  shingle: { file: 'wooden-boards', tint: '#6e4a2c', strength: 0.3 },
  slate: { file: 'dark-slabs', tint: '#46525e', strength: 0.25 },
  tile: { file: 'bricks', tint: '#b0492a', strength: 0.35 },
  stone: { file: 'flagstones', tint: '#7d7b76', strength: 0.15 },
};
const FADED = 0.25; // a roof with someone under it (the DM's view, or without line of sight)
const FAINT = 0.35; // with the markers on

const textures = new Map(); // material -> Image (loading, then loaded)
function texture(material, redraw) {
  let img = textures.get(material);
  if (!img) {
    img = new Image();
    img.onload = redraw;
    img.src = `/art/floors/${MATERIALS[material].file}.webp`;
    textures.set(material, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

const polygonPath = (points) => {
  const p = new Path2D();
  points.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
};

/** Is someone (a token this screen has) standing under the roof, not above it? */
const someoneUnder = (map, roof, tokens) => tokens.some((t) => pointInPolygon(t.x, t.y, roof.points) && !(t.elevation > 0 && t.elevation >= roof.height));

/** Does the roof stand on walls (most of its edge has a wall along it)? Worked out once per map. */
const walledCache = new WeakMap();
function walled(map, roof) {
  let known = walledCache.get(map);
  if (!known) walledCache.set(map, (known = new Map()));
  if (known.has(roof)) return known.get(roof);
  const segs = sightWalls(map).map((w) => [w.x1, w.y1, w.x2, w.y2]);
  const near = squarePx(map) * 0.35;
  let hits = 0;
  let samples = 0;
  roof.points.forEach(([x1, y1], i) => {
    const [x2, y2] = roof.points[(i + 1) % roof.points.length];
    const n = Math.max(2, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / (near * 2)));
    for (let j = 0; j < n; j++) {
      const x = x1 + ((x2 - x1) * (j + 0.5)) / n;
      const y = y1 + ((y2 - y1) * (j + 0.5)) / n;
      samples += 1;
      if (segs.some((sg) => distanceToSegment(x, y, sg) <= near)) hits += 1;
    }
  });
  const out = samples > 0 && hits / samples >= 0.6;
  known.set(roof, out);
  return out;
}

let last = null;

/** Draw the roofs for this screen. `view` is the map as the fog sees it (a player's dragged token where it's going). */
export function renderRoofs(view = state.current) {
  const map = state.current;
  const canvas = $('#map-roof');
  const roofs = map?.roofs ?? [];
  if (!map || !roofs.length || state.editing || lightsStyle() === 'plain' || isPinMap(map)) {
    canvas.hidden = true;
    last = null;
    return;
  }
  const faint = markersOn();
  const own = state.canEdit ? [] : view.tokens.filter((t) => ownToken(t, state.userId));
  const key = [faint, own.map((t) => `${t.x},${t.y},${t.elevation ?? 0}`).join(';')].join('|');
  if (last && last.map === map && last.key === key) return;
  last = { map, key };
  const g = fitCanvas(canvas, map.image);
  canvas.hidden = false;
  if (!g) return;
  const sq = squarePx(map);
  const redraw = () => {
    last = null;
    renderRoofs();
  };
  // A player looks in where their tokens see; without line of sight, a roof with anyone under it fades.
  const sight = state.canEdit ? [] : sightOf(view, state.userId);
  for (const roof of roofs) {
    const material = MATERIALS[roof.material] ? roof.material : 'thatch';
    const look = MATERIALS[material];
    const img = texture(material, redraw);
    const inside = own.some((t) => pointInPolygon(t.x, t.y, roof.points) && !(t.elevation >= roof.height));
    const lookIn = sight.length > 0 && walled(view, roof);
    let alpha = faint ? FAINT : 1;
    if (inside) alpha = 0;
    else if (!lookIn && someoneUnder(map, roof, state.canEdit ? map.tokens : view.tokens)) alpha = Math.min(alpha, FADED);
    if (!alpha) continue;
    const xs = roof.points.map((p) => p[0]);
    const ys = roof.points.map((p) => p[1]);
    const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    const path = polygonPath(roof.points);
    g.save();
    g.globalAlpha = alpha;
    g.clip(path);
    // The roofing: the texture two squares to a tile, tinted to the material.
    if (img) {
      const pattern = g.createPattern(img, 'repeat');
      const s = (sq * 2) / img.naturalWidth;
      try { pattern?.setTransform?.(new DOMMatrix([s, 0, 0, s, 0, 0])); } catch { /* an old browser: the texture at its own size */ }
      g.fillStyle = pattern ?? look.tint;
    } else g.fillStyle = look.tint;
    g.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    g.globalAlpha = alpha * look.strength;
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = look.tint;
    g.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    g.globalCompositeOperation = 'source-over';
    // The ridge along its length; the slope away from the sun (top left) in shade.
    const across = box.x1 - box.x0 >= box.y1 - box.y0;
    const mid = across ? (box.y0 + box.y1) / 2 : (box.x0 + box.x1) / 2;
    g.globalAlpha = alpha * 0.28;
    g.fillStyle = '#000';
    if (across) g.fillRect(box.x0, mid, box.x1 - box.x0, box.y1 - mid);
    else g.fillRect(mid, box.y0, box.x1 - mid, box.y1 - box.y0);
    g.globalAlpha = alpha * 0.8;
    g.strokeStyle = 'rgba(40,26,12,0.9)';
    g.lineWidth = Math.max(2, sq * 0.1);
    g.beginPath();
    if (across) {
      g.moveTo(box.x0, mid);
      g.lineTo(box.x1, mid);
    } else {
      g.moveTo(mid, box.y0);
      g.lineTo(mid, box.y1);
    }
    g.stroke();
    // The eaves: a dark edge all round.
    g.lineWidth = Math.max(2, sq * 0.12);
    g.strokeStyle = 'rgba(30,20,10,0.85)';
    g.stroke(path);
    // Where a player's own tokens see inside, the roof is lifted off: they look in through the door or a window.
    if (lookIn) {
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = '#000';
      for (const v of sight) {
        g.save();
        if (v.clip) g.clip(polygonPath(v.clip));
        g.fill(polygonPath(v.points ?? v));
        g.restore();
      }
      g.globalCompositeOperation = 'source-over';
    }
    g.restore();
  }
}

export function redrawRoofs() {
  last = null;
  renderRoofs();
}
