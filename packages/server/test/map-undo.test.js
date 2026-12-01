import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, terrain } from './helpers.js';

async function newMap(t) {
  const png = await terrain(700, 490, { size: 35 });
  const res = await t.request('POST', `/campaigns/${t.campaign.id}/maps`, { body: { filename: 'cellar.png', data: png.toString('base64') } });
  assert.equal(res.statusCode, 201, res.body);
  return res.json();
}

test('map Undo: the DM takes back walls, fog and tokens one step at a time; door states and moves since stay', async () => {
  const t = await setup();
  try {
    const map = await newMap(t);
    const base = `/campaigns/${t.campaign.id}/maps/${map.id}`;
    const undo = () => t.request('POST', `${base}/undo`);
    const now = () => t.maps.get(t.campaign.id, map.id);
    assert.equal((await undo()).statusCode, 400, 'nothing to undo yet');

    await t.request('PATCH', `${base}/walls`, { body: { add: { x1: 0, y1: 100, x2: 300, y2: 100 } } });
    await t.request('PATCH', `${base}/walls`, { body: { add: { x1: 300, y1: 100, x2: 300, y2: 200, door: true } } });
    const door = now().walls.find((w) => w.door);
    await t.request('PATCH', `${base}/fog`, { body: { enabled: true, add: { op: 'reveal', x: 0, y: 0, w: 70, h: 70 } } });
    const thorin = (await t.request('POST', `${base}/tokens`, { body: { kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 50, y: 50 } })).json().token;
    const ogre = (await t.request('POST', `${base}/tokens`, { body: { kind: 'enemy', name: 'Ogre', x: 200, y: 200 } })).json().token;
    await t.request('DELETE', `${base}/tokens/${ogre.id}`);
    // Since then: the door opened, Thorin moved.
    await t.request('PATCH', `${base}/walls`, { body: { toggle: door.id } });
    await t.request('PATCH', `${base}/tokens/${thorin.id}`, { body: { x: 120, y: 50 } });
    const thorinAt = now().tokens.find((x) => x.id === thorin.id).x;

    // 1: the ogre comes back.
    let res = await undo();
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().undid, 'removing a token');
    assert.deepEqual(now().tokens.map((x) => x.name).sort(), ['Ogre', 'Thorin']);
    // 2: adding the ogre is taken back.
    assert.equal((await undo()).json().undid, 'adding a token');
    assert.deepEqual(now().tokens.map((x) => x.name), ['Thorin']);
    assert.equal(now().tokens[0].x, thorinAt, 'his move since stays');
    // 3: adding Thorin. 4: the fog.
    await undo();
    assert.deepEqual(now().tokens, []);
    assert.equal((await undo()).json().undid, 'a fog change');
    assert.equal(now().fog.enabled, false);
    assert.deepEqual(now().fog.shapes, []);
    // 5: the door goes; the wall stays, and an open door would have stayed open.
    assert.equal((await undo()).json().undid, 'a wall or door change');
    assert.equal(now().walls.length, 1);
    await undo();
    assert.equal(now().walls.length, 0);
    assert.equal((await undo()).statusCode, 400);
    // Players can't undo.
    assert.equal((await t.request('POST', `${base}/undo`, { as: t.sam.token })).statusCode, 403);
  } finally {
    await t.cleanup();
  }
});

test('map Undo keeps a door open that a player opened after the DM changed the walls', async () => {
  const t = await setup();
  try {
    const map = await newMap(t);
    const base = `/campaigns/${t.campaign.id}/maps/${map.id}`;
    await t.request('PATCH', `${base}/walls`, { body: { add: { x1: 300, y1: 100, x2: 300, y2: 200, door: true } } });
    const door = t.maps.get(t.campaign.id, map.id).walls[0];
    await t.request('PATCH', `${base}/walls`, { body: { add: { x1: 0, y1: 100, x2: 300, y2: 100 } } });
    await t.request('PATCH', `${base}/walls`, { body: { toggle: door.id } });
    await t.request('POST', `${base}/undo`);
    const walls = t.maps.get(t.campaign.id, map.id).walls;
    assert.equal(walls.length, 1);
    assert.equal(walls[0].open, true);
  } finally {
    await t.cleanup();
  }
});
