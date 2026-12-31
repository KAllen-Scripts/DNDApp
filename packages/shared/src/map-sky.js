/**
 * What's over and round a map in 3D (docs/spec/map-3d.md "Sky and surroundings"): the skies and the land
 * beyond the map's edge its maker can pick (on the map, or in the creator's look), what Automatic comes to,
 * and which parts of the map are indoors.
 */

export const SKIES = {
  clear: 'Clear day',
  cloudy: 'Cloudy day',
  overcast: 'Overcast',
  storm: 'Storm',
  sunset: 'Sunset',
  night: 'Starry night',
  bloodmoon: 'Blood moon',
  astral: 'Astral',
  ash: 'Smoke and fire',
  none: 'No sky (indoors or underground)',
};

export const LANDS = {
  mist: 'Mist, nothing to see',
  grass: 'Grassland',
  hills: 'Hills',
  forest: 'Forest',
  mountains: 'Mountains',
  desert: 'Desert',
  snow: 'Snow',
  sea: 'Open sea',
  town: 'Town',
  ash: 'Burnt waste',
};

const key = (list, v) => (typeof v === 'string' && Object.hasOwn(list, v) ? v : null);

/** A map's own choice, cleaned up: { sky, land }, each a key or null for Automatic. */
export const normalizeOutside = (o) => ({ sky: key(SKIES, o?.sky), land: key(LANDS, o?.land) });

const SKY_OF_MOOD = { day: 'clear', dusk: 'sunset', night: 'night', gloom: 'overcast' };

// What lies beyond a map whose edge is mostly this floor (map-design.js FLOORS). Built floors say nothing.
const LAND_OF_FLOOR = { g: 'grass', G: 'grass', o: 'forest', l: 'forest', d: 'grass', t: 'grass', v: 'hills', a: 'desert', n: 'snow', i: 'snow', m: 'grass', h: 'grass', W: 'sea', D: 'sea', L: 'ash', q: 'ash' };

/** The land that goes on past the edge of a design, by the floor there is most of along it; null when that's a room's floor, or nothing. */
export function landRound({ floor }) {
  const count = new Map();
  floor.forEach((line, r) => {
    const cells = r === 0 || r === floor.length - 1 ? [...line] : [line[0], line.at(-1)];
    for (const c of cells) if (c !== '.') count.set(LAND_OF_FLOOR[c] ?? null, (count.get(LAND_OF_FLOOR[c] ?? null) ?? 0) + 1);
  });
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Is it dark on this map (Fog & sight's Darkness)? */
export const isDark = (map) => !!(map.fog?.enabled && map.fog.sight && map.fog.dark);

/**
 * What's outside, for a map as its viewer gets it and its scene list: { sky, land (keys), light (the sky
 * its daylight comes from), indoors: all | rooms | none }. The map's own choice (Map settings) goes first,
 * then the design's (the creator's look), then what the map looks like.
 */
export function outsideOf(map, scene) {
  const chosen = map.outside?.sky ?? scene.sky ?? null;
  const under = scene.mood === 'underground';
  const roofed = map.ceiling != null;
  // A ceiling with nothing said, on a map that doesn't end in open ground: a cave, a hall, an imported dungeon.
  const none = chosen ? chosen === 'none' : under || (roofed && !scene.round);
  const light = none ? 'none' : chosen ?? SKY_OF_MOOD[scene.mood] ?? 'clear';
  // In the dark a sky nobody chose is black too.
  const sky = !chosen && isDark(map) ? 'none' : light;
  return {
    sky, light,
    land: sky === 'none' ? 'mist' : map.outside?.land ?? scene.land ?? scene.round ?? 'mist',
    indoors: none ? 'all' : roofed ? 'rooms' : 'none',
  };
}

const TEXELS = 1024;
const SMALLEST = 16; // square feet: less than this inside walls is a pillar or a chest, not a room

/**
 * Where on the map is inside walls, for a ceiling that's only over rooms: { data (255: indoors), width,
 * height }, a texel for every half foot (fewer on a very big map). `feet`: feet per pixel. Whatever can't be
 * reached from the edge of the map without going through a wall, a window, a door (open or shut) or an
 * archway is a room. Doors and windows count shut, so a room stays one when they open.
 */
export function roomsMask(map, scene, feet) {
  const long = Math.max(map.image.width, map.image.height);
  const k = Math.min(TEXELS, Math.max(1, Math.round(long * feet * 2))) / long; // texels per pixel
  const [width, height] = [map.image.width, map.image.height].map((v) => Math.max(1, Math.round(v * k)));
  const WALL = 1;
  const OUT = 2;
  const cells = new Uint8Array(width * height);
  for (const w of [...scene.walls.filter((x) => x.type !== 'low'), ...scene.doors]) {
    const n = Math.max(1, Math.ceil(Math.hypot(w.x2 - w.x1, w.y2 - w.y1) * k * 2));
    for (let i = 0; i <= n; i += 1) {
      const col = Math.min(width - 1, Math.max(0, Math.floor((w.x1 + ((w.x2 - w.x1) * i) / n) * k)));
      const row = Math.min(height - 1, Math.max(0, Math.floor((w.y1 + ((w.y2 - w.y1) * i) / n) * k)));
      cells[row * width + col] = WALL;
    }
  }
  /** Everything reached from `start`, as `mark`. */
  const flood = (start, mark) => {
    const found = [];
    const reach = (at) => {
      if (cells[at]) return;
      cells[at] = mark;
      found.push(at);
    };
    start.forEach(reach);
    for (let i = 0; i < found.length; i += 1) {
      const at = found[i];
      const col = at % width;
      if (col > 0) reach(at - 1);
      if (col < width - 1) reach(at + 1);
      if (at >= width) reach(at - width);
      if (at < cells.length - width) reach(at + width);
    }
    return found;
  };
  const edge = [];
  for (let c = 0; c < width; c += 1) edge.push(c, (height - 1) * width + c);
  for (let r = 0; r < height; r += 1) edge.push(r * width, r * width + width - 1);
  flood(edge, OUT);
  const data = new Uint8Array(width * height);
  const enough = SMALLEST * (k / feet) ** 2;
  for (let at = 0; at < cells.length; at += 1) {
    if (cells[at]) continue;
    const room = flood([at], OUT);
    if (room.length < enough) continue;
    for (const spot of room) {
      const [col, row] = [spot % width, Math.floor(spot / width)];
      // And the walls round it, so the ceiling reaches into them.
      for (let r = Math.max(0, row - 1); r <= Math.min(height - 1, row + 1); r += 1) {
        for (let c = Math.max(0, col - 1); c <= Math.min(width - 1, col + 1); c += 1) if (cells[r * width + c] === WALL) data[r * width + c] = 255;
      }
      data[spot] = 255;
    }
  }
  return { data, width, height };
}
