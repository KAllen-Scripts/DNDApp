/**
 * Heights drawn as heights (owner, 2026-11-28): instead of outlines and
 * labels, each raised area casts a soft shadow on the lower ground, as if
 * the sun were up in the top left; the higher it is, the longer its shadow.
 * A pit is shaded inside along its top and left edges, and roofs cast
 * shadows like raised areas. One canvas under the
 * fog, multiplied with the map, softened with a blur. The outlines and
 * heights still show with the markers (markers.js).
 */
import { pxPerUnit, squarePx } from '/shared/map.js';
import { fitCanvas } from './lighting.js';

const SHADOW = 0.42; // how dark a shadow is where it's darkest
const SUN = Math.SQRT1_2; // the sun in the top left: shadows fall down and to the right

const polygonPath = (points, dx = 0, dy = 0) => {
  const p = new Path2D();
  points.forEach(([x, y], i) => (i ? p.lineTo(x + dx, y + dy) : p.moveTo(x + dx, y + dy)));
  p.closePath();
  return p;
};

/** How far a height in feet throws its shadow, in the map's pixels (at most three squares). */
export const shadowLength = (map, feet) => Math.min(Math.abs(feet) * pxPerUnit(map) * 0.5, squarePx(map) * 3);

const ROOF_PITCH_FT = 4; // a roof's ridge stands this far above its underside

/**
 * The areas that cast shadows: raised areas and roofs (lowest first, so a
 * taller one's shadow falls on a lower one's top).
 */
const casters = (map) => [
  ...(map.raised ?? []),
  ...(map.roofs ?? []).map((r) => ({ points: r.points, height: r.height + ROOF_PITCH_FT })),
].filter((a) => a.points?.length >= 3 && a.height).sort((a, b) => a.height - b.height);

/** Draw the map's height shadows on `canvas`; hides it when there are none. */
export function drawShadows(canvas, map) {
  const areas = casters(map);
  canvas.hidden = !areas.length;
  if (!areas.length) return;
  const g = fitCanvas(canvas, map.image);
  if (!g) return;
  const { width, height } = map.image;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, width, height);
  const step = Math.max(2, squarePx(map) * 0.12);
  for (const a of areas) {
    const d = shadowLength(map, a.height);
    if (a.height < 0) {
      // A pit: dark inside, except where the sun reaches past its top-left edges.
      g.save();
      g.clip(polygonPath(a.points));
      g.fillStyle = `rgba(0,0,0,${SHADOW})`;
      g.fill(polygonPath(a.points));
      g.fillStyle = '#fff';
      g.fill(polygonPath(a.points, d * SUN, d * SUN));
      g.restore();
      continue;
    }
    // The outline swept from where it stands to where the sun throws it: darkest at its foot, fading out.
    const n = Math.max(3, Math.min(16, Math.ceil(d / step)));
    const each = 1 - (1 - SHADOW) ** (1 / n);
    g.fillStyle = `rgba(0,0,0,${each})`;
    for (let i = 1; i <= n; i++) g.fill(polygonPath(a.points, (d * SUN * i) / n, (d * SUN * i) / n));
    // Its own top is in the sun.
    g.fillStyle = '#fff';
    g.fill(polygonPath(a.points));
  }
  canvas.style.filter = `blur(${Math.max(1, Math.round(squarePx(map) * 0.12))}px)`;
}
