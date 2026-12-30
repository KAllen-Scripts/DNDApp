/**
 * The viewer's fog and the map's lights as textures (map3d paints them), and the check that keeps the
 * 3D view shut when the fog can't be trusted (docs/spec/map-3d.md "Never more than allowed").
 */
import { fogNumbers, lightNumbers, pitNumbers } from '/shared/map-3d.js';
import { playerFogMask } from '/shared/map.js';

const LONG_SIDE = 1024;
const SEEN = 200; // at least this is "in sight" (255, less a little for rounding)

/** `viewer` in update(): whose fog; null for the DM, who sees everything. */
export function createFog(map3d, draw) {
  let painted = null; // { data, width, height, map }
  const sizeOf = ({ width, height }) => {
    const k = LONG_SIDE / Math.max(width, height);
    return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
  };
  const paint = (name, how, numbers, map) => {
    const [width, height] = sizeOf(map.image);
    const data = how(numbers, width, height, width / map.image.width, height / map.image.height);
    draw.setTexture(name, data, width, height);
    return { data, width, height, map };
  };
  const fog = {
    update(map, viewer) {
      const all = viewer == null || !map.fog?.enabled || map.fog.map === 'shown';
      painted = paint('fog', map3d.paintFog, fogNumbers(all ? null : playerFogMask(map, viewer, { heights: false }), map.image), map);
      paint('light', map3d.paintLight, lightNumbers(map), map);
    },
    updatePits(map) {
      const numbers = pitNumbers(map);
      if (numbers) paint('pits', map3d.paintFog, numbers, map);
      else draw.setTexture('pits', new Uint8Array(1), 1, 1);
    },
    /** How much of a spot on the map (in its pixels) is seen: 0 to 255. */
    at(x, y) {
      if (!painted) return 0;
      const { data, width, height, map } = painted;
      const col = Math.min(width - 1, Math.max(0, Math.floor((x / map.image.width) * width)));
      const row = Math.min(height - 1, Math.max(0, Math.floor((y / map.image.height) * height)));
      return data[row * width + col];
    },
    /**
     * Can the 3D view be trusted with this fog, looked at from this spot? The spot must read "seen" as
     * painted and again through the graphics chip, and so must a spot that's hidden, if there is one.
     * Returns null when it can, else what to tell the person.
     */
    problem(spot) {
      if (!painted) return "The 3D view couldn't work out what you see.";
      if (fog.at(spot.x, spot.y) < SEEN) return "There's nothing to see from where you are: it's too dark, or your DM hasn't revealed it yet.";
      const { data, width, height, map } = painted;
      const chip = (x, y) => draw.probeFog(x, y);
      const hidden = data.indexOf(0);
      const wrong = chip(spot.x / map.image.width, spot.y / map.image.height) < SEEN
        || (hidden >= 0 && chip(((hidden % width) + 0.5) / width, (Math.floor(hidden / width) + 0.5) / height) > 64);
      return wrong ? "This device can't draw the fog in 3D, so the 3D view stays closed. The 2D map works as always." : null;
    },
  };
  return fog;
}
