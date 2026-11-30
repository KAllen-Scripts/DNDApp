/**
 * Campaign modules on the page (campaign/modules.js, sheet/modules.js; SPEC §6.13): the DM's Modules dialog
 * (catalogue, switching on, settings, fields and buttons, the log), the players' House rules and their sheet box.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm, createFakeLLM, importMap, addToken } from './helpers.js';

const NO_3D = { 'dndapp.dice3d': 'off' };
const buttonCalled = (page, root, text) => [...page.$(root).querySelectorAll('button')].find((b) => b.textContent.trim() === text);

test('modules: the DM installs one from the catalogue, switches it on, changes a setting and gives a hero point', async () => {
  await withPage({
    before: async (t) => ({ dana: await addDm(t) }),
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t) => {
    const open = page.$('#modules-open');
    assert.equal(open.hidden, false);
    assert.equal(open.textContent, 'Modules');
    page.click('#modules-open');
    await page.settle();
    assert.equal(page.$('#modules-dialog').open, true);
    assert.match(page.text('#modules-dialog'), /No modules yet/);

    page.click('#modules-dialog [data-view=catalogue]');
    await page.settle();
    const hero = [...page.$('#modules-dialog').querySelectorAll('.module-card')].find((c) => /Hero points/.test(c.textContent));
    assert.ok(hero, 'the catalogue lists Hero points');
    page.click([...hero.querySelectorAll('button')].find((b) => b.textContent === 'Install'));
    await page.settle();
    assert.match(page.text('#modules-dialog [role=status]'), /Hero points installed/);
    const card = page.$('#modules-dialog .module-card');
    const id = card.dataset.id;
    const toggle = card.querySelector('input[type=checkbox]');
    assert.equal(toggle.checked, false, 'a new module starts off');
    toggle.checked = true;
    toggle.dispatchEvent(new page.window.Event('change'));
    await page.settle();
    assert.equal(t.modules.get(t.campaign.id, id).enabled, true);

    // Its setting: a long rest gives one back.
    page.click(buttonCalled(page, '#modules-dialog .module-card', 'Settings'));
    await page.settle();
    const check = page.$('#modules-dialog .module-setting input');
    check.checked = true;
    page.click(buttonCalled(page, '#modules-dialog .module-card', 'Save settings'));
    await page.settle();
    assert.equal(t.modules.get(t.campaign.id, id).module.settings.long_rest.value, true);

    // Fields and buttons: Thorin's hero points, and the DM's Give button for him.
    page.click('#modules-dialog [data-view=party]');
    await page.settle();
    assert.match(page.text('#modules-dialog .module-fields'), /^Hero points\s*Lyra.*Thorin/);
    assert.equal(page.$('#modules-dialog .module-fields input[type=number]').value, '1', 'a starting hero point each');
    const who = page.$('#modules-dialog .module-card select');
    who.value = String(t.sam.id);
    page.click(buttonCalled(page, '#modules-dialog .module-card', 'Give a hero point'));
    await page.settle();
    assert.equal(t.modules.valuesOf(t.campaign.id, id)[`u:${t.sam.id}`].hero_points, 2);
    assert.match(page.text('#modules-dialog [role=status]'), /Thorin gets a hero point/);

    page.click('#modules-dialog [data-view=log]');
    await page.settle();
    assert.match(page.text('#modules-dialog .module-log'), /Hero points · button.pressed/);
    // The hero point given can be undone from the log.
    page.click(buttonCalled(page, '#modules-dialog .module-log', 'Undo'));
    await page.settle();
    assert.equal(t.modules.valuesOf(t.campaign.id, id)[`u:${t.sam.id}`].hero_points, 1);
    assert.match(page.text('#modules-dialog .module-log'), /\(undone\)/);
  });
});

test('modules: a player sees the house rules, and their hero points and buttons on the sheet', async () => {
  await withPage({
    before: async (t) => {
      const mods = `/campaigns/${t.campaign.id}/modules`;
      const m = (await t.request('POST', `${mods}/install`, { body: { key: 'hero_points' } })).json();
      await t.request('PATCH', `${mods}/${m.id}`, { body: { enabled: true } });
      await t.request('POST', `${mods}/install`, { body: { key: 'morale' } }); // off: players don't see it
      return { id: m.id };
    },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t, { id }) => {
    assert.equal(page.$('#modules-open').textContent, 'House rules');
    page.click('#modules-open');
    await page.settle();
    assert.match(page.text('#modules-dialog'), /Hero points/);
    assert.doesNotMatch(page.text('#modules-dialog'), /Morale/);
    assert.equal(page.$('#modules-dialog .modules-tabs'), null, 'no DM tabs');
    page.$('#modules-dialog').close();

    page.click('[data-tab=sheet]');
    page.click('#sheet-tab-features-button');
    await page.settle();
    const box = page.$('#sheet .d-house-rules');
    assert.equal(box.hidden, false);
    assert.match(page.text(box), /House rules\s*Hero points\s*Hero points\s*1 \/ 5/);
    assert.equal(box.querySelector('input'), null, 'hero points aren’t the player’s to type');
    page.click(buttonCalled(page, '#sheet .d-house-rules', 'Spend a hero point (+1d6)'));
    await page.settle();
    assert.equal(t.modules.valuesOf(t.campaign.id, id)[`u:${t.sam.id}`].hero_points, 0);
    assert.match(page.text(box.querySelector('[role=status]')), /hero point: \d/);
  });
});

test('modules: the DM asks the AI for a module, sees it tried on examples and adds it', async () => {
  const mod = { key: 'fumble_drop', name: 'Fumble drop', summary: 'A natural 1 on an attack drops the weapon.', rules: [{ when: 'attack.after', if: { eq: [{ var: 'result.natural' }, 1] }, do: [{ message: { text: '{attacker.name} drops their weapon!', to: 'table' } }] }] };
  const llm = createFakeLLM({
    structured: async () => ({
      reply: 'When someone rolls a natural 1 to attack, the table hears they drop their weapon. I can’t take it out of their hands on the sheet.',
      module_json: JSON.stringify(mod),
      feature_request: 'An action to unequip an item on the sheet.',
      examples: [{ event: 'attack.after', facts_json: JSON.stringify({ attacker: { name: 'Thorin' }, result: { natural: 1 } }), button: '', expect: 'Thorin drops his weapon' }],
    }),
  });
  await withPage({
    setup: { llm },
    before: async (t) => ({ dana: await addDm(t) }),
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t) => {
    page.click('#modules-open');
    await page.settle();
    page.click('#modules-dialog [data-view=build]');
    await page.settle();
    page.type('#modules-dialog .module-ask', 'when someone rolls a 1 to attack they drop their weapon');
    page.click(buttonCalled(page, '#modules-dialog', 'Write it'));
    await page.settle();
    const built = page.text('#modules-dialog .module-built');
    assert.match(built, /drop their weapon/);
    assert.match(built, /Noted for the app’s owner: An action to unequip/);
    assert.match(built, /did: Thorin drops their weapon!/);
    assert.deepEqual(t.modules.list(t.campaign.id), [], 'nothing kept yet');
    page.click(buttonCalled(page, '#modules-dialog .module-built', 'Add it'));
    await page.settle();
    const [kept] = t.modules.list(t.campaign.id);
    assert.equal(kept.module.name, 'Fumble drop');
    assert.equal(kept.source.made_by, 'ai');
    assert.match(kept.source.asked, /drop their weapon/);
    assert.equal(page.$('#modules-dialog [data-view=installed]').getAttribute('aria-selected'), 'true');
    assert.match(page.text('#modules-dialog .modules-status'), /Fumble drop added/);
  });
});

test('modules: the admin reads what DMs asked the module builder for that it couldn’t do', async () => {
  await withPage({
    before: async (t) => {
      t.archive.appendModuleRequest(t.campaign.slug, { at: new Date().toISOString(), by: t.dm.id, asked: 'play a sound on a crit', request: 'A "sound" action.' });
    },
    page: (t) => ({ as: { token: t.dmToken } }),
  }, async (page) => {
    page.click('#admin-requests-open');
    await page.settle();
    assert.equal(page.$('#module-requests-dialog').open, true);
    assert.match(page.text('#module-requests-dialog .module-requests'), /A "sound" action\..*Test Campaign, Kenny.*“play a sound on a crit”/);
  });
});

test('modules: a save rolled from the sheet is a check modules hear (what they did shows under the result); a house rule adds to the sheet', async () => {
  await withPage({
    before: async (t) => {
      const on = (mod) => t.modules.update(t.campaign.id, t.modules.create(t.campaign.id, mod, { by: null }).id, { enabled: true }, { by: null });
      on({ key: 'brave', name: 'Brave', rules: [{ when: 'check.before', if: { eq: [{ var: 'check.kind' }, 'save'] }, do: [{ add_to_roll: { amount: 1, reason: 'Brave' } }] }] });
      on({ key: 'hardy', name: 'Hardy', rules: [{ when: 'sheet', do: [{ sheet_bonus: { stat: 'speed', amount: 10, reason: 'Hardy' } }] }] });
    },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page) => {
    page.click('[data-tab=sheet]');
    await page.settle();
    const save = page.$$('#sheet button.row-name').find((b) => /Strength/.test(b.textContent));
    page.click(save);
    await page.waitFor(() => page.$('#dice-result .dr-notes'), { what: 'the result with its notes' });
    const sent = page.requests.filter((r) => r.path.endsWith('/roll')).at(-1).body;
    assert.deepEqual(sent.test, { kind: 'save', ability: 'str' });
    assert.match(page.text('#dice-result .dr-notes'), /Brave: [+]1/);
    // Speed 30, and the house rule's 10.
    assert.equal(page.$('#sheet input[aria-label="Speed (feet)"]').value, '40');
  });
});

test('modules: badges on tokens show the module fields a player may see', async () => {
  await withPage({
    before: async (t) => {
      const map = await importMap(t, { patch: { shown: true } });
      const bandit = await addToken(t, map, { kind: 'enemy', name: 'Bandit', x: 100, y: 100 });
      const m = t.modules.create(t.campaign.id, { key: 'b', name: 'Bounties', fields: { bounty: { on: 'creature', type: 'number', label: 'Bounty', see: 'party', badge: true }, dm: { on: 'creature', type: 'check', label: 'Secret', see: 'dm', badge: true } } }, { by: null });
      t.modules.update(t.campaign.id, m.id, { enabled: true }, { by: null });
      t.modules.setField(t.campaign.id, m.id, `t:${map.id}:${bandit.id}`, 'bounty', 50);
      t.modules.setField(t.campaign.id, m.id, `t:${map.id}:${bandit.id}`, 'dm', true);
      return { map, bandit, m };
    },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t, { map, bandit, m }) => {
    page.click('[data-tab=map]');
    const el = () => page.$$('#map-tokens .token').find((x) => x.dataset.id === bandit.id);
    await page.waitFor(() => el()?.querySelector('.token-badges'), { what: 'the badge' });
    assert.equal(page.text(el().querySelector('.token-badges')), 'Bounty 50');
    assert.match(el().title, /Bounty 50/);
    // Changed live: the badge follows.
    t.modules.setField(t.campaign.id, m.id, `t:${map.id}:${bandit.id}`, 'bounty', 75);
    await page.waitFor(() => /75/.test(el()?.querySelector('.token-badges')?.textContent ?? ''), { what: 'the new bounty' });
  });
});

test('modules: a module that changes the page draws its panel for players, follows its fields live, and a failing script is reported', async () => {
  await withPage({
    before: async (t) => {
      const install = async (key) => {
        const res = await t.request('POST', `/campaigns/${t.campaign.id}/modules/install`, { body: { key } });
        await t.request('PATCH', `/campaigns/${t.campaign.id}/modules/${res.json().id}`, { body: { enabled: true } });
        return res.json();
      };
      const doom = await install('doom_clock');
      const broken = t.modules.create(t.campaign.id, { key: 'broken', name: 'Broken', page: { script: 'app.panel("float", "Broken").append("x");\nnotThere();' } }, { by: null });
      t.modules.update(t.campaign.id, broken.id, { enabled: true }, { by: null });
      return { doom, broken };
    },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t, { doom, broken }) => {
    await page.waitFor(() => page.$('#tab-map .module-panel .doom-pips'), { what: 'the doom clock' });
    assert.equal(page.$$('#tab-map .doom-pip.on').length, 0);
    assert.ok(page.$('style[data-module-page]'), 'its look is on the page');
    // The DM fills a segment: the clock follows live.
    assert.equal((await t.request('POST', `/campaigns/${t.campaign.id}/modules/${doom.id}/buttons/advance`, { body: {} })).statusCode, 200);
    await page.waitFor(() => page.$$('#tab-map .doom-pip.on').length === 1, { what: 'one segment filled' });
    // The broken one ran until it failed, was taken off the page, and the DM can see why.
    await page.waitFor(() => t.modules.get(t.campaign.id, broken.id).page_error, { what: 'the error reported' });
    assert.match(t.modules.get(t.campaign.id, broken.id).page_error.message, /notThere/);
    assert.equal(page.$('#module-float .module-panel'), null);
  });
});
