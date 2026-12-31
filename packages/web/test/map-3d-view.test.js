/**
 * The 3D view on the page (map/3d/view.js): who gets it, entering and leaving, and how it follows the
 * 2D map. three.js runs as it is, with a stand-in for its WebGL renderer: `chip` says how the
 * graphics chip reads the fog. How it looks is for a real browser.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm, addToken, importMap, createFakeLLM, mapReading } from './helpers.js';

const SHOWN = { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } };
const FOG = { enabled: true, sight: true };

/** A 700 x 490 map with a wall down the middle; Sam's token on its left, a goblin on the right and a wolf on the left. */
const table = ({ kind = 'battle', token = true, as = 'sam' } = {}) => ({
  setup: { llm: createFakeLLM({ structured: async () => mapReading({ kind }) }) },
  before: async (t) => {
    const map = await importMap(t, { patch: SHOWN });
    const patch = async (what, body) => assert.equal((await t.request('PATCH', `/campaigns/${t.campaign.id}/maps/${map.id}/${what}`, { body })).statusCode, 200, what);
    await patch('walls', { add: { x1: 350, y1: 0, x2: 350, y2: 490 } });
    await patch('fog', FOG);
    const mine = token ? await addToken(t, map, { kind: 'pc', name: 'Pim', user_id: t.sam.id, x: 100, y: 245 }) : null;
    await addToken(t, map, { kind: 'enemy', name: 'Goblin', x: 600, y: 245 });
    await addToken(t, map, { kind: 'enemy', name: 'Wolf', x: 250, y: 245 });
    return { map, mine, dm: await addDm(t) };
  },
  page: (t, { dm }) => ({ as: as === 'dm' ? dm : t.sam }),
});

const chipReads = (texture, u, v) => {
  const { data, width, height } = texture.image;
  return data[Math.floor(v * height) * width + Math.floor(u * width)];
};

/** Put the stand-in renderer in place. */
async function fakeWebgl(page, { chip = chipReads } = {}) {
  const made = [];
  const { drawing } = await page.module('map/3d/scene.js');
  drawing.create = () => {
    const r = {
      frames: 0, gone: false, target: null, read: 0,
      setPixelRatio() {}, setSize() {}, setRenderTarget(x) { r.target = x; },
      render(scene) {
        if (!r.target) { r.frames += 1; r.scene = scene; return; }
        const { fog, at } = scene.children[0].material.uniforms;
        r.read = chip(fog.value, at.value.x, at.value.y);
      },
      readRenderTargetPixels(...args) { args.at(-1)[0] = r.read; },
      dispose() { r.gone = true; },
    };
    made.push(r);
    return r;
  };
  return made;
}

const until = async (check, what) => {
  for (let i = 0; i < 400; i += 1) {
    if (check()) return;
    await new Promise((r) => { setTimeout(r, 25); });
  }
  assert.fail(`never happened: ${what}`);
};
const in3d = (page) => page.$('#tab-map').classList.contains('in-3d');
async function enter(page) {
  page.click('[data-tab=map]');
  await page.settle();
  const made = await fakeWebgl(page);
  const view = await page.module('map/3d/view.js');
  page.click('#map-3d-open');
  await until(() => made[0]?.frames, 'the first picture');
  return { made, view };
}
const shownCards = (view) => view.inside().tokens.shown();

test('3D view: a player with a token goes in and out of it; the 2D map is the minimap meanwhile', async () => {
  await withPage(table(), async (page) => {
    const { made, view } = await enter(page);
    assert.ok(in3d(page) && page.visible('#map-3d') && page.visible('#map-3d-mini') && page.visible('#map-view'));
    assert.equal(page.$('#map-3d-open').getAttribute('aria-pressed'), 'true');
    assert.ok(!page.visible('#map-3d-note') && !page.visible('#map-3d-pad'), 'no message, and no flying for a player');
    const { view: eye } = view.inside();
    assert.deepEqual([eye.x, eye.z].map((v) => v.toFixed(1)), ['12.5', '37.5'], 'where the token stands (the middle of its square), in feet');

    page.click('#map-3d-swap');
    assert.ok(page.$('#tab-map').classList.contains('map-big'));
    page.click('#map-3d-swap');
    assert.ok(!page.$('#tab-map').classList.contains('map-big'));

    page.click('#map-3d-leave');
    assert.ok(!in3d(page) && !page.visible('#map-3d') && !page.visible('#map-3d-mini') && made[0].gone);
    page.click('#map-3d-open');
    await until(() => made[1]?.frames, 'going in again');
    page.document.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.ok(!in3d(page), 'Escape leaves too');
  });
});

test('3D view: a player sees only the creatures their fog shows; when their token moves, so do they', async () => {
  await withPage(table(), async (page, t, { map, mine }) => {
    const { view } = await enter(page);
    assert.equal(shownCards(view), 1, 'the wolf, not the goblin behind the wall, nor themselves');
    await t.request('PATCH', `/campaigns/${t.campaign.id}/maps/${map.id}/tokens/${mine.id}`, { body: { x: 600, y: 100 } });
    await until(() => view.inside().view.x > 80, 'the eyes arriving');
    assert.equal(shownCards(view), 1, 'now the goblin, not the wolf');
  });
});

test('3D view: a 3D model takes the card\'s place once it has loaded, hides in the fog like it, and a failed one leaves the card', async () => {
  await withPage(table(), async (page) => {
    const { MODELS } = await page.module('map/3d/figures.js');
    const loads = {};
    MODELS.push({ key: (t) => (t.kind === 'enemy' ? t.name : null), load: (t) => new Promise((ok, no) => { loads[t.name] = { ok, no }; }) });
    const model = (name) => {
      const object = { name, visible: true, position: { set() {} }, removeFromParent() {}, isObject3D: true };
      return { object, seen: [], update() { this.seen.push(name); }, dispose() { this.gone = true; } };
    };
    const { view } = await enter(page);
    const { tokens, draw } = view.inside();
    draw.add = () => {}; // the stand-in models aren't three.js objects
    assert.equal(tokens.shown(), 1, 'cards while they load');
    assert.deepEqual(Object.keys(loads), ['Wolf'], "no model is asked for a creature this player isn't sent");
    const wolf = model('Wolf');
    loads.Wolf.ok(wolf);
    await until(() => wolf.seen.length, 'the model being placed');
    assert.equal(wolf.object.visible, true);
    view.inside().fog.at = () => 0;
    view.inside().arrived = true;
    await until(() => !wolf.object.visible, 'the fog hiding it');
    view.leave();
    assert.ok(wolf.gone);

    MODELS[0].load = () => Promise.reject(new Error('no file'));
    page.click('#map-3d-open');
    await until(() => view.inside()?.tokens && view.inside().drew !== undefined, 'going in again');
    assert.equal(shownCards(view), 1, 'the wolf\'s card');
  });
});

const key = (page, type, k) => page.document.dispatchEvent(new page.window.KeyboardEvent(type, { key: k, bubbles: true, cancelable: true }));
/** Hold a key down until something is so. */
async function hold(page, k, check, what) {
  key(page, 'keydown', k);
  try {
    await until(check, what);
  } finally {
    key(page, 'keyup', k);
  }
}

test('3D walk: you go at once and your token follows, as a move the server checks; a wall stops you', async () => {
  await withPage(table(), async (page, t, { map, mine }) => {
    const { view } = await enter(page);
    const me = () => view.inside();
    const token = () => t.maps.get(t.campaign.id, map.id).tokens.find((x) => x.id === mine.id);
    me().view.yaw = Math.PI / 2; // to the right, towards the wolf and the wall
    await hold(page, 'w', () => me().view.x > 25, 'walking');
    await until(() => token().x > 150, 'the token following');
    await until(() => Math.abs(token().x - me().walk.at.x) <= 18, 'the token in the square you stand in');
    await hold(page, 'W', () => me().view.x > 47, 'reaching the wall');
    key(page, 'keydown', 'w');
    await new Promise((r) => { setTimeout(r, 500); });
    key(page, 'keyup', 'w');
    assert.ok(me().view.x < 50, 'the wall is at 50 ft');
    assert.ok(token().x < 350);
  });
});

test('3D walk: when the server says no, you are back where your token is, with its message', async () => {
  await withPage(table(), async (page, t, { map, mine }) => {
    const { view } = await enter(page);
    view.inside().view.yaw = Math.PI / 2;
    const state = (await page.module('map/state.js')).state;
    const asked = state.guarded;
    state.guarded = () => Promise.reject(new Error("There's a wall in the way."));
    await hold(page, 'w', () => /wall in the way/.test(page.$('#map-status').textContent), 'the refusal');
    await until(() => Math.abs(view.inside().view.x - 12.5) <= 2.5, 'being put back in the square of your token');
    state.guarded = asked;
    assert.match(page.$('#map-status').textContent, /wall in the way/);
    assert.equal(t.maps.get(t.campaign.id, map.id).tokens.find((x) => x.id === mine.id).x, 87.5);
  });
});

test('3D walk: E opens the door you face; the DM looking through a player\'s eyes walks nowhere', async () => {
  await withPage(table(), async (page, t, { map }) => {
    const url = `/campaigns/${t.campaign.id}/maps/${map.id}`;
    const res = await t.request('PATCH', `${url}/walls`, { body: { add: { x1: 140, y1: 210, x2: 140, y2: 280, door: true } } });
    assert.equal(res.statusCode, 200);
    const { view } = await enter(page);
    view.inside().view.yaw = Math.PI / 2;
    await until(() => /E: Open the door/.test(page.$('#map-3d-hint').textContent), 'the offer');
    key(page, 'keydown', 'e');
    await until(() => t.maps.get(t.campaign.id, map.id).walls.some((w) => w.door && w.open), 'the door opening');
    await until(() => /E: Close the door/.test(page.$('#map-3d-hint').textContent), 'the offer to close it');
    view.inside().view.yaw = -Math.PI / 2;
    await until(() => !/door/.test(page.$('#map-3d-hint').textContent), 'no door behind you');

    const { state } = await page.module('map/state.js');
    state.viewAs = { id: t.sam.id, name: 'Sam' };
    const { x } = view.inside().view;
    key(page, 'keydown', 'w');
    await new Promise((r) => { setTimeout(r, 300); });
    key(page, 'keyup', 'w');
    assert.equal(view.inside()?.view.x ?? x, x);
    state.viewAs = null;
  });
});

test('regression: in 3D, dragging the mouse looks the way it goes: right is right, up is up', async () => {
  await withPage(table(), async (page) => {
    const { view } = await enter(page);
    const { canvas, view: eye } = view.inside();
    const was = { ...eye };
    page.pointer(canvas, 'pointerdown', { clientX: 100, clientY: 100, pointerType: 'mouse' });
    page.pointer(canvas, 'pointermove', { clientX: 160, clientY: 80, pointerType: 'mouse' });
    assert.ok(eye.yaw > was.yaw, 'right (clockwise on the map)');
    assert.ok(eye.pitch > was.pitch, 'up');
    page.pointer(canvas, 'pointerup', { clientX: 160, clientY: 80, pointerType: 'mouse' });
  });
});

test('regression: in 3D, Shift pressed while already walking makes you run at once, and letting go walks again', async () => {
  await withPage(table(), async (page) => {
    const { view } = await enter(page);
    const shift = (type, on) => page.document.dispatchEvent(new page.window.KeyboardEvent(type, { key: 'Shift', shiftKey: on, bubbles: true, cancelable: true }));
    const fast = () => view.inside().look.held(0).fast;
    key(page, 'keydown', 'w');
    assert.equal(fast(), false);
    shift('keydown', true);
    assert.equal(fast(), true);
    shift('keyup', false);
    assert.equal(fast(), false);
    key(page, 'keyup', 'w');
  });
});

test('3D walk: a table stops you; held, Space takes you up onto it, and you stand there until you walk off; a tap jumps', async () => {
  await withPage(table(), async (page) => {
    const { view } = await enter(page);
    const me = () => view.inside();
    const foot = () => me().walk.foot(me().map, me().token);
    me().walk.setSolids([{ x: 25, z: 37.5, hw: 3, hd: 3, cos: 1, sin: 0, round: false, bottom: 0, top: 3, flat: true, lines: [22.5, 35, 27.5, 35, 27.5, 35, 27.5, 40, 27.5, 40, 22.5, 40, 22.5, 40, 22.5, 35] }]);
    me().view.yaw = Math.PI / 2;
    key(page, 'keydown', 'w');
    await until(() => /Hold Space to climb it/.test(page.$('#map-3d-hint').textContent), 'the table in the way');
    assert.ok(me().view.x < 22 && foot() === 0);
    key(page, 'keydown', ' ');
    await until(() => foot() === 3 && me().walk.at.x * (5 / 35) > 23, 'standing on it');
    key(page, 'keyup', ' ');
    key(page, 'keyup', 'w');
    key(page, 'keydown', ' ');
    key(page, 'keyup', ' ');
    await until(() => foot() > 3.5, 'a jump, however short the press');
    await until(() => foot() === 3, 'landing on the table');
    await hold(page, 'w', () => foot() === 0, 'walking off it');
  });
});

test('3D view: the DM flies and sees everyone', async () => {
  await withPage(table({ as: 'dm' }), async (page) => {
    const { view } = await enter(page);
    assert.ok(page.visible('#map-3d-pad'));
    assert.equal(shownCards(view), 3);
    const { z } = view.inside().view;
    const key = (type) => page.document.dispatchEvent(new page.window.KeyboardEvent(type, { key: 'w', bubbles: true, cancelable: true }));
    key('keydown');
    await until(() => view.inside().view.z < z - 1, 'flying forward');
    key('keyup');
  });
});

test('3D view: no button without a token to look from, or on a world map', async () => {
  for (const opts of [{ token: false }, { kind: 'world' }, { kind: 'world', as: 'dm' }]) {
    await withPage(table(opts), async (page) => {
      page.click('[data-tab=map]');
      await page.settle();
      assert.ok(!page.visible('#map-3d-open'), JSON.stringify(opts));
    });
  }
});

test("3D view: it stays shut, and says why, when the device can't draw the fog or has no WebGL", async () => {
  const broken = {
    'shows everything': { chip: () => 255 },
    'shows nothing': { chip: () => 0 },
  };
  for (const [name, opts] of Object.entries(broken)) {
    await withPage(table(), async (page) => {
      page.click('[data-tab=map]');
      await page.settle();
      const made = await fakeWebgl(page, opts);
      page.click('#map-3d-open');
      await until(() => made[0]?.gone, name);
      assert.ok(!in3d(page));
      assert.equal(made[0].frames, 0, 'never drew a picture');
      assert.match(page.$('#map-status').textContent, /can't draw the fog in 3D/);
    });
  }
  await withPage(table(), async (page) => {
    page.click('[data-tab=map]');
    await page.settle();
    (await page.module('map/3d/scene.js')).drawing.create = () => { throw new Error('no WebGL'); };
    page.click('#map-3d-open');
    await until(() => /has no WebGL 2/.test(page.$('#map-status').textContent), 'the message');
    assert.ok(!in3d(page));
  });
});
