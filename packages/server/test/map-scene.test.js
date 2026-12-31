/** What the server gives the 3D map (routes/map-scene.js): the scene list and the floor-only picture. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { setup, terrain } from './helpers.js';
import { mapScene } from '../src/maps/scene.js';
import { normalizeDesign } from '@dndapp/shared/map-design.js';
import { applyDesign } from '../src/maps/store.js';
import { normalizeMap } from '@dndapp/shared/map.js';

const wall = (x1, y1, x2, y2, type = 'wall', style = 'stone', more = {}) => ({ x1, y1, x2, y2, type, style, ...more });
const designOf = (walls, more = {}) => normalizeDesign({ cols: 12, rows: 10, floor: Array(10).fill('s'.repeat(12)), walls, ...more });
/** The map a design saves as, with changes made to it afterwards. */
function mapOf(design, change = () => {}) {
  const doc = applyDesign({ name: 'Cellar', image: { file: 'image.webp', type: 'image/webp', width: 840, height: 700 }, shown: true }, design, 70);
  change(doc);
  return normalizeMap(doc);
}
const player = (map) => JSON.stringify(mapScene(map, { dm: false }));

test("3D scene: a player's list for a secret door is byte for byte a plain wall's", () => {
  const cases = {
    'in the middle of a wall': [[wall(2, 4, 5, 4), wall(5, 4, 6, 4, 'secret'), wall(6, 4, 10, 4)], [wall(2, 4, 10, 4)]],
    'at a corner, drawn the other way': [[wall(6, 4, 5, 4, 'secret'), wall(10, 4, 6, 4), wall(5, 4, 5, 8)], [wall(5, 4, 10, 4), wall(5, 4, 5, 8)]],
    'in another style': [[wall(2, 4, 5, 4, 'wall', 'brick'), wall(5, 4, 6, 4, 'secret', 'wood'), wall(6, 4, 10, 4, 'wall', 'brick')], [wall(2, 4, 10, 4, 'wall', 'brick')]],
    'on a slope': [[wall(1, 1, 4, 3), wall(4, 3, 7, 5, 'secret'), wall(7, 5, 10, 7)], [wall(1, 1, 10, 7)]],
    'on its own': [[wall(5, 4, 6, 4, 'secret')], [wall(5, 4, 6, 4)]],
  };
  for (const [name, [secret, plain]] of Object.entries(cases)) {
    const hidden = mapOf(designOf(secret));
    assert.equal(player(hidden), player(mapOf(designOf(plain))), name);
    // Found or open, it's still not marked: the player's own view of the map says when they see it.
    const found = mapOf(designOf(secret), (m) => { for (const w of m.walls) if (w.secret) Object.assign(w, { open: true, revealed: true }); });
    assert.equal(player(found), player(hidden), `${name}, found`);
    assert.equal(mapScene(hidden, { dm: true }).doors.filter((d) => d.secret).length, 1, `${name}: the DM's says`);
  }
  // One the DM drew over a wall on an imported map.
  const imported = (walls) => normalizeMap({ name: 'x', image: { file: 'a.png', type: 'image/png', width: 500, height: 500 }, walls: walls.map((w, i) => ({ id: `wall0${i}`, source: 'dm', ...w })) });
  const line = { x1: 10, y1: 50, x2: 400, y2: 50 };
  assert.equal(player(imported([line, { x1: 100, y1: 50, x2: 150, y2: 50, door: true, secret: true }])), player(imported([line])));
});

test('3D scene: walls as they are on the map now, with the design\'s types and styles; furniture is a thing, not walls', () => {
  const design = designOf([
    wall(2, 2, 6, 2, 'wall', 'brick'), wall(6, 2, 7, 2, 'window', 'brick'), wall(2, 5, 3, 5, 'door', 'wood'),
    wall(3, 5, 4, 5, 'arch'), wall(8, 2, 8, 6, 'low', 'wood'), wall(2, 8, 6, 8), wall(8, 8, 10, 8, 'wall', 'cave', { arc: { x: 9, y: 7.4 } }),
  ], { assets: [
    { a: 'table', x: 4, y: 3.5, w: 2, h: 1, rot: 90, blocks: 'low', label: 'The baron sat here', to: 'abcdef0123' },
    { a: 'rug', x: 4, y: 3.5, w: 2, h: 1 },
    { a: 'u:0123456789', x: 9, y: 4, w: 1, h: 1 },
  ] });
  // Since then the DM erased one wall and drew a one-way one.
  const map = mapOf(design, (m) => {
    m.walls = m.walls.filter((w) => w.y1 !== 560 || w.y2 !== 560 || w.x1 !== 140);
    m.walls.push({ id: 'oneway01', x1: 700, y1: 100, x2: 600, y2: 100, one_way: true, source: 'dm' });
  });
  const scene = mapScene(map, { dm: false });
  const types = scene.walls.map((w) => `${w.type} ${w.style}`);
  assert.deepEqual(types.filter((t) => !t.includes('cave')).sort(), ['arch stone', 'low wood', 'one_way stone', 'wall brick', 'window brick']);
  assert.ok(types.filter((t) => t === 'wall cave').length > 2, 'a curved wall, in its pieces');
  assert.deepEqual(scene.walls.find((w) => w.type === 'one_way'), { x1: 700, y1: 100, x2: 600, y2: 100, type: 'one_way', style: 'stone' }, 'kept the way round it was drawn');
  assert.deepEqual(scene.doors, [{ x1: 140, y1: 350, x2: 210, y2: 350, style: 'wood' }]);
  assert.deepEqual(scene.things, [{ a: 'table', x: 280, y: 245, w: 140, h: 70, rot: 90 }, { a: 'upload', x: 630, y: 280, w: 70, h: 70, rot: 0 }]);
  const text = player(map);
  for (const secret of ['baron', 'abcdef0123', '0123456789', ...map.walls.map((w) => w.id), ...design.walls.map((w) => w.id), ...design.assets.map((a) => a.id)]) assert.ok(!text.includes(secret), secret);
});

test('3D scene: who gets it, unchanged answers and the floor picture', async () => {
  const t = await setup();
  try {
    const base = `/campaigns/${t.campaign.id}/maps`;
    const get = (path, as, headers) => t.request('GET', `${base}${path}`, { ...(as && { as }), ...(headers && { headers }) });
    const design = designOf([wall(2, 4, 5, 4), wall(5, 4, 6, 4, 'secret'), wall(6, 4, 10, 4)], { assets: [{ a: 'pillar', x: 3, y: 3, tint: null }], labels: [{ text: 'Vault', x: 6, y: 6 }] });
    const made = await t.request('POST', `${base}/design`, { body: { name: 'Vault', design } });
    assert.equal(made.statusCode, 201, made.body);
    const { id } = made.json();
    const sam = t.sam.token;

    // Not shown yet: it isn't there, for the player or for the DM looking as them.
    for (const what of ['scene', 'floor']) assert.equal((await get(`/${id}/${what}`, sam)).statusCode, 404);
    assert.equal((await get(`/${id}/scene?as=${t.sam.id}`)).statusCode, 404);
    await t.request('PATCH', `${base}/${id}`, { body: { shown: true } });

    const res = await get(`/${id}/scene`, sam);
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().doors, []);
    assert.equal(res.json().walls.length, 1);
    assert.ok(!res.body.includes('secret'));
    assert.equal((await get(`/${id}/scene`)).json().doors[0].secret, true, 'the DM sees the secret door');
    assert.equal((await get(`/${id}/scene?as=${t.sam.id}`)).body, res.body, 'View as gets what the player gets');
    assert.equal((await get(`/${id}/scene?as=${t.sam.id + 999}`)).statusCode, 400);
    assert.equal((await get(`/${id}/scene?as=0`, sam)).body, res.body, "a player can't ask as anyone");

    // The floor, without the wall, the pillar or the label: the middle of the wall is plain floor.
    const floor = await get(`/${id}/floor?size=2048`, sam);
    assert.equal(floor.statusCode, 200);
    assert.equal(floor.headers['content-type'], 'image/webp');
    const meta = await sharp(floor.rawPayload).metadata();
    assert.deepEqual([meta.width, meta.height], [1680, 1400], '140 pixels a square, like the map');
    assert.equal((await get(`/${id}/floor?size=9999`, sam)).statusCode, 400);

    // The sky and the land round it: the DM's to pick, for players' 3D too.
    const outside = (body, as) => t.request('PATCH', `${base}/${id}`, { body: { outside: body }, ...(as && { as }) });
    assert.equal((await outside({ sky: 'sunset' })).statusCode, 200);
    assert.deepEqual((await outside({ land: 'sea' })).json().outside, { sky: 'sunset', land: 'sea' });
    assert.deepEqual((await get(`/${id}`, sam)).json().outside, { sky: 'sunset', land: 'sea' });
    assert.equal((await outside({ sky: 'green' })).statusCode, 400);
    assert.equal((await outside({ sky: null }, sam)).statusCode, 403);

    // An imported map has walls and doors, and no floor picture of its own.
    const png = await terrain(700, 490, { size: 35 });
    const plain = (await t.request('POST', base, { body: { filename: 'cellar.png', data: png.toString('base64') } })).json();
    assert.equal((await get(`/${plain.id}/scene`)).json().floor, null);
    assert.equal((await get(`/${plain.id}/floor`)).statusCode, 404);
  } finally {
    await t.cleanup();
  }
});

test('3D scene: a map that is mostly solid rock is underground, whatever its mood; one with ground everywhere is not', () => {
  const floor = Array.from({ length: 10 }, (_, r) => (r < 5 ? 's' : '.').repeat(12));
  const mood = (more) => mapScene(mapOf(designOf([], { look: { mood: 'night' }, ...more })), { dm: false }).mood;
  assert.equal(mood({ floor }), 'underground');
  assert.equal(mood({}), 'night');
  const made = mapScene(mapOf(designOf([], { floor: Array(10).fill('g'.repeat(12)), look: { sky: 'storm', land: 'hills' } })), { dm: false });
  assert.deepEqual([made.sky, made.land, made.round], ['storm', 'hills', 'grass'], "the creator's picks, and what its edge is");
});
