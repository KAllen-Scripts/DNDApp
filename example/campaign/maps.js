/**
 * The maps of the example world. The region map is painted by the seed (example/region-map.js) and imported
 * like an uploaded picture; the rest are the map creator's starting maps, made from a fixed seed so they come
 * out the same every time. Positions are in squares of each map's grid (x across, y down, from the top left).
 * Every map starts hidden from players, with fog and line of sight on: what the party sees is up to the DM.
 *
 * Places open smaller maps (`to`, a key here) and link to the wiki page about them (`page`, its title).
 *
 * Flying (2026-11-28): `ceiling` (feet) is a roof over the whole map, so flyers indoors stay under it and can't fly
 * over the walls; `roofs` ([{ points (squares), height }]) roof part of a map. Out of doors there's none: flyers go
 * over walls they're higher than.
 */

export const REGION = {
  key: 'region',
  name: 'The Greyhallow Coast',
  kind: 'region',
  cols: 30,
  rows: 20,
  // One square is a mile.
  scale: { distance: 1, unit: 'mi', per: 'square' },
  places: [
    { name: 'Saltreach', x: 12.5, y: 10, to: 'harbour', page: 'Saltreach', revealed: true },
    { name: 'Lamplight Point', x: 7.6, y: 5.6, to: 'lighthouse', page: 'Lamplight Point', revealed: true },
    { name: 'The Gull Steps', x: 8.4, y: 15.2, to: 'caves', page: 'The Gull Steps', revealed: false },
    { name: 'Fenwick', x: 19.4, y: 12.2, to: 'fenwick', page: 'Fenwick', revealed: true },
    { name: "Mother Sallow's stilt-house", x: 23.2, y: 6.2, to: 'sallow', page: 'Mother Sallow', revealed: false },
    {
      name: 'The Sallowmere', x: 22, y: 8, page: 'The Sallowmere', revealed: true,
      points: [[16.5, 4.5], [21, 3], [27, 4], [28, 9], [25.5, 12], [20.5, 11.5], [17, 9.5]],
      encounters: { chance: 25, every: 4, table: ['1d4 + 1 marsh hounds', 'A fen lantern calling for help', 'A lost eel-catcher from Fenwick, half sunk in mud', 'A giant shore crab in a flooded channel', 'Two Choir cultists rowing a punt toward the coast', 'Nothing but a heron watching you'] },
    },
    { name: 'The road to Varrowgate', x: 29.3, y: 15.4, page: 'Varrowgate', revealed: true },
  ],
  // Roads and rivers, in squares: each a run of points, drawn as stretches.
  roads: [
    { kind: 'road', name: 'The Old Coast Road', points: [[12.6, 10.2], [15, 12.5], [18.2, 14], [22, 14.6], [26, 15], [29.8, 15.4]] },
    { kind: 'road', name: 'The lighthouse track', points: [[12.4, 9.8], [11, 8.4], [9.4, 7], [7.8, 5.8]] },
    { kind: 'road', name: 'The cliff path', points: [[12.4, 10.3], [11.2, 12.4], [9.8, 14], [8.6, 15]] },
    { kind: 'road', name: 'The Fenwick causeway', points: [[18.2, 14], [19.3, 12.4], [20.6, 10.4], [22, 8.4], [23.1, 6.4]] },
    { kind: 'river', name: 'The river Sallow', points: [[26.5, 7.5], [24, 9.2], [21, 10.6], [17.5, 11.2], [15, 11.4], [12.8, 11]] },
  ],
};

/** The made maps: a starting map kind, its seed, and what goes on it. */
export const MAPS = [
  {
    key: 'harbour', name: 'Saltreach Harbour', kind: 'town', generate: { kind: 'docks', seed: 1147 },
    places: [
      { name: 'The Brined Eel', x: 18, y: 12, to: 'tavern', page: 'The Brined Eel', revealed: true },
      { name: 'Crane counting house', x: 26, y: 8, page: 'The Crane counting house', revealed: true },
      { name: 'Harbourmaster\'s office', x: 10, y: 6, page: 'Odile Brask', revealed: true },
    ],
    // The counting house's flat roof, 20 ft up: a token up there sees over the quay (heights).
    raised: [{ points: [[24, 6], [28, 6], [28, 10], [24, 10]], height: 20 }],
  },
  { key: 'tavern', name: 'The Brined Eel', kind: 'building', generate: { kind: 'tavern', seed: 31 }, ceiling: 10 },
  {
    key: 'lighthouse', name: 'Lamplight Point, ground floor', kind: 'building', generate: { kind: 'tower', seed: 77 }, ceiling: 12,
    levels: [
      { key: 'lamp-room', n: 1, name: 'Lamplight Point, lamp room', start: 'copy', light: { x: 15, y: 15, bright: 60, dim: 120 }, ceiling: 15 },
      { key: 'cellar', n: -1, name: 'Lamplight Point, cellar', start: 'empty', generate: { kind: 'crypt', seed: 11 }, secret: true, ceiling: 8, link: { to: 'chapel', x: 15, y: 27, label: 'Down the chapel stair' } },
    ],
  },
  {
    key: 'chapel', name: 'The Drowned Chapel', kind: 'dungeon', generate: { kind: 'temple', seed: 9 }, look: 'gloom', secret: true,
    // The nave's vault is high: something flying can rise above the flood, but not over the walls.
    ceiling: 30,
    link: { to: 'cellar', x: 15, y: 32, label: 'Up to the lighthouse cellar' },
    // The flooded half of the nave.
    terrain: [[2, 18], [28, 18], [28, 30], [2, 30]],
    tokens: [
      { creature: 'The Bell-Warden', x: 15, y: 6 },
      { creature: 'Fog-Drowned', x: 8, y: 22 },
      { creature: 'Fog-Drowned', x: 21, y: 24 },
    ],
  },
  {
    key: 'caves', name: 'The Gull Steps', kind: 'dungeon', generate: { kind: 'cave', seed: 404 },
    // A sea cave 25 ft high; gulls wheel under its roof.
    ceiling: 25,
    tokens: [
      { creature: 'Giant Shore Crab', x: 10, y: 20 },
      { creature: 'Swarm of Eels', x: 22, y: 16 },
      { creature: 'Giant Cliff Gull', x: 14, y: 10, elevation: 15 },
      { creature: 'Giant Cliff Gull', x: 16, y: 11, elevation: 15 },
    ],
  },
  {
    key: 'fenwick', name: 'Fenwick', kind: 'town', generate: { kind: 'village', seed: 52 },
    places: [{ name: "Headman Fenn's house", x: 20, y: 15, page: 'Hobb Fenn', revealed: true }],
    // Fenwick's houses stand on stilts over the mud; the headman's is the tallest.
    raised: [{ points: [[18, 13], [22, 13], [22, 17], [18, 17]], height: 10 }],
  },
  {
    key: 'sallow', name: "Mother Sallow's stilt-house", kind: 'battle', generate: { kind: 'forest', seed: 13 },
    raised: [{ points: [[13, 9], [19, 9], [19, 15], [13, 15]], height: 8 }],
    // The stilt-house itself is roofed 8 ft above its floor: a flyer can't get in over its walls, only by the door.
    roofs: [{ points: [[13, 9], [19, 9], [19, 15], [13, 15]], height: 16 }],
    // A fen lantern hangs in the air over the water (elevation, in feet above the ground).
    tokens: [
      { creature: 'Mother Sallow', x: 16, y: 12 },
      { creature: 'Fen Lantern', x: 24, y: 8, elevation: 10 },
      { creature: 'Marsh Hound', x: 6, y: 18 },
      { creature: 'Marsh Hound', x: 7, y: 19 },
    ],
  },
];

/**
 * The DM's own map assets (map creator pictures, placed like the built-in ones), drawn in SVG and turned into
 * PNGs by the seed. `blocks`: what one blocks when placed ('none', 'low': movement, or 'wall': sight and movement).
 */
export const ASSETS = [
  {
    name: 'Fenwick punt', blocks: 'none',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="96" viewBox="0 0 256 96"><path d="M12 30 L244 30 L232 66 L24 66 Z" fill="#6b4a2b" stroke="#3b2814" stroke-width="4"/><path d="M28 38 L228 38 L220 58 L36 58 Z" fill="#8a6338"/><rect x="118" y="38" width="20" height="20" fill="#5a3d22"/><line x1="40" y1="12" x2="210" y2="86" stroke="#c9a66b" stroke-width="5" stroke-linecap="round"/></svg>',
  },
  {
    name: 'Lobster pots', blocks: 'low',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><g fill="#a0784a" stroke="#4a3520" stroke-width="3"><circle cx="40" cy="44" r="28"/><circle cx="88" cy="56" r="26"/><circle cx="56" cy="92" r="26"/></g><g fill="none" stroke="#4a3520" stroke-width="2"><path d="M14 44 H66 M40 18 V70"/><path d="M62 56 H114 M88 30 V82"/><path d="M30 92 H82 M56 66 V118"/></g></svg>',
  },
  {
    name: 'Shrine of Saint Aubrel', blocks: 'wall',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect x="20" y="20" width="88" height="88" rx="8" fill="#8f8f86" stroke="#3f3f3a" stroke-width="4"/><circle cx="64" cy="64" r="22" fill="#f4d27a" stroke="#a6832e" stroke-width="4"/><circle cx="64" cy="64" r="8" fill="#fff6d0"/></svg>',
  },
];
