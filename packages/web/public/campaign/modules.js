/**
 * Campaign modules on the page (SPEC §6.13, docs/spec/modules.md): ⚙ → Modules.
 *
 *   - The DM: the campaign's modules (switch each on and off, its settings, its rules in words, the JSON to edit,
 *     its versions to go back to, export, remove), the catalogue of ready-made ones, importing a file, the party's
 *     fields (set by hand) with the DM's buttons, and what modules did lately (the log).
 *   - Players: "House rules", the enabled modules in words. Their own fields and buttons are on the sheet's
 *     Features tab (sheet/modules.js).
 *   - Everyone: a module's message arrives live (table.js calls moduleHeard) as a toast; a change to fields
 *     (`module-data`) redraws what shows them.
 */
import { api } from '../page/api.js';
import { $, h, setChildren } from '../page/dom.js';
import { showToast } from '../dice/dice.js';

const state = { campaignId: null, isDm: false, guarded: (fn) => fn(), view: 'installed', modules: [], off: false, said: null, changing: null, built: null, asked: '' };
const base = () => `/campaigns/${state.campaignId}/modules`;
const listeners = [];

/** Call `fn` when a module's fields change (live), e.g. the sheet's House rules box. */
export const onModuleData = (fn) => listeners.push(fn);

/** Enter a campaign: everyone gets ⚙ → Modules (the DM) or House rules (players). */
export function setModulesCampaign({ campaignId, isDm, guarded }) {
  Object.assign(state, { campaignId, isDm, guarded: guarded ?? state.guarded, view: 'installed' });
  const button = $('#modules-open');
  if (button) {
    button.hidden = false;
    button.textContent = isDm ? 'Modules' : 'House rules';
  }
}

/** A module said something (live): a toast, with the module's name. */
export function moduleHeard({ module, text, to }) {
  showToast(h('strong', {}, `${module}: `), text, ...(to === 'dm' && state.isDm ? [h('span', { class: 'muted small' }, ' (only you)')] : []));
}

/** A module's fields changed (live). */
export function moduleDataHeard(data) {
  for (const fn of listeners) fn(data);
  if ($('#modules-dialog')?.open && state.view === 'party') draw();
}

const TABS = [['installed', 'Installed'], ['build', 'Ask the AI'], ['catalogue', 'Catalogue'], ['party', 'Fields and buttons'], ['log', 'What they did'], ['add', 'Add or import']];
const MADE_BY = { dm: 'written by you', ai: 'made by the AI', catalogue: 'from the catalogue', import: 'imported' };

/** Open the dialog. */
export async function openModules() {
  const dialog = $('#modules-dialog');
  state.said = null;
  if (!dialog.open) dialog.showModal();
  await draw();
}

async function draw() {
  const dialog = $('#modules-dialog');
  const status = h('p', { class: 'muted small modules-status', role: 'status' });
  const body = h('div', { class: 'modules-body' });
  const tabs = state.isDm
    ? h('div', { class: 'modules-tabs', role: 'tablist' }, TABS.map(([key, title]) => h('button', {
      type: 'button', role: 'tab', class: 'ghost', 'aria-selected': String(state.view === key), 'data-view': key,
      onclick: () => { state.view = key; state.said = null; if (key === 'build') state.changing = null; draw(); },
    }, title)))
    : null;
  dialog.replaceChildren(h('div', { class: 'modules-inner' },
    h('h2', {}, state.isDm ? 'Modules' : 'House rules'),
    h('p', { class: 'muted small' }, state.isDm
      ? 'House rules and add-ons for this campaign: the app applies them by itself in fights, rests and rolls. A new module starts switched off.'
      : 'The house rules the DM has switched on for this campaign. The app applies them by itself.'),
    tabs, status, body,
    h('div', { class: 'map-dialog-actions' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'primary', onclick: () => dialog.close() }, 'Done')),
  ));
  if (state.said) say(state.said.text, state.said.error);
  try {
    if (!state.isDm) return body.replaceChildren(...(await playerView()));
    const views = { installed, build, catalogue, party, log, add };
    body.replaceChildren(...(await views[state.view]({ show })));
  } catch (err) {
    show(`Couldn’t load the modules: ${err.message}`, true);
  }
}

/**
 * Say something in the dialog's status line. It stays when the dialog is drawn again (a field changing live
 * redraws it, maybe before the change's own answer arrives).
 */
function say(text, error = false) {
  state.said = { text, error };
  const status = $('#modules-dialog .modules-status');
  if (!status) return;
  status.textContent = text;
  status.classList.toggle('error', error);
}
const show = say;

/** Run a change, then draw again; problems show in the status line. */
async function act(show, fn, done = '') {
  try {
    const res = await state.guarded(fn);
    if (res === undefined) return null;
    if (done) state.said = { text: done, error: false };
    await draw();
    return res;
  } catch (err) {
    show(err.data?.problems?.length ? `${err.message}: ${err.data.problems.join(' ')}` : err.message, true);
    return null;
  }
}

/** A module's rules, in words. */
const rulesList = (lines) => h('ul', { class: 'modules-lines' }, lines.map((l) => h('li', {}, l)));

function playerView() {
  return api('GET', base()).then(({ modules }) => (modules.length
    ? modules.map((m) => h('section', { class: 'module-card' }, h('h3', {}, m.name), m.summary && h('p', {}, m.summary), h('details', {}, h('summary', {}, 'How it works'), rulesList(m.lines))))
    : [h('p', { class: 'muted' }, 'No house rules are switched on.')]));
}

// ---------- the DM's views ----------

async function installed({ show }) {
  const res = await api('GET', base());
  state.modules = res.modules;
  state.off = !!res.off;
  const out = [];
  if (state.off) out.push(h('p', { class: 'error' }, 'Modules are switched off on this server (MODULES=off in its settings): none of them runs until the host turns them back on.'));
  if (!res.modules.length) {
    out.push(h('p', { class: 'muted' }, 'No modules yet. Install one from the catalogue, or add your own.'));
    return out;
  }
  if (res.modules.some((m) => m.enabled && !m.paused)) {
    out.push(h('div', { class: 'modules-row' }, h('button', {
      type: 'button', class: 'ghost', title: 'Stop every module running until you switch it on again (if something’s going wrong mid-game)',
      onclick: () => act(show, () => api('POST', `${base()}/pause-all`), 'Every module is paused.'),
    }, 'Pause them all')));
  }
  for (const m of res.modules) out.push(card(m, show));
  return out;
}

function card(m, show) {
  const url = `${base()}/${m.id}`;
  const toggle = h('input', {
    type: 'checkbox', checked: m.enabled && !m.paused, 'aria-label': `${m.module.name} on`,
    onchange: () => act(show, () => api('PATCH', url, { enabled: toggle.checked }), toggle.checked ? `${m.module.name} is on.` : `${m.module.name} is off.`),
  });
  const extra = h('div', { class: 'module-extra' });
  const open = (what) => () => {
    if (extra.dataset.open === what) { extra.dataset.open = ''; return extra.replaceChildren(); }
    extra.dataset.open = what;
    ({ settings: settingsForm, json: jsonEditor, history })[what](m, extra, show);
  };
  return h('section', { class: `module-card${m.enabled ? ' on' : ''}${m.paused ? ' paused' : ''}`, 'data-id': m.id },
    h('div', { class: 'module-head' },
      h('label', { class: 'module-switch' }, toggle, h('span', { class: 'module-name' }, m.module.name)),
      h('span', { class: 'muted small' }, `v${m.version} · ${MADE_BY[m.source.made_by] ?? ''}`),
    ),
    m.paused && h('p', { class: 'error small' }, `Paused: ${m.paused}. Switch it on again when it’s fixed.`),
    m.repair_failed && h('p', { class: 'error small module-repair-failed' }, `After an update: ${m.repair_failed.why} `,
      h('button', { type: 'button', class: 'ghost small', onclick: () => { state.view = 'build'; state.changing = m; state.built = null; state.asked = `The app was updated and this module no longer works: ${m.repair_failed.why}. Fix it.`; state.said = null; draw(); } }, 'Fix with the AI')),
    m.page_error && h('p', { class: 'error small module-page-error' }, `Its page code failed (${m.page_error.role === 'dm' ? 'on your page' : 'on a player’s page'}): ${m.page_error.message} `,
      h('button', { type: 'button', class: 'ghost small', onclick: () => { state.view = 'build'; state.changing = m; state.built = null; state.asked = `Its page code fails with this error, fix it: ${m.page_error.message}`; state.said = null; draw(); } }, 'Fix with the AI')),
    m.module.summary && h('p', { class: 'small' }, m.module.summary),
    h('details', {}, h('summary', {}, 'How it works'), rulesList(m.lines)),
    h('div', { class: 'modules-row' },
      Object.keys(m.module.settings).length ? h('button', { type: 'button', class: 'ghost', onclick: open('settings') }, 'Settings') : null,
      h('button', { type: 'button', class: 'ghost', onclick: () => { state.view = 'build'; state.changing = m; state.built = null; state.asked = ''; state.said = null; draw(); }, title: 'Say what to change, and the AI changes it' }, 'Change with the AI'),
      h('button', { type: 'button', class: 'ghost', onclick: open('json'), title: 'Change its rules as JSON (a new version)' }, 'Edit'),
      h('button', { type: 'button', class: 'ghost', onclick: open('history') }, 'Versions'),
      h('button', { type: 'button', class: 'ghost', onclick: () => download(m.module), title: 'Save it as a file, to keep or to give to another campaign' }, 'Export'),
      h('button', {
        type: 'button', class: 'ghost danger',
        onclick: (e) => {
          if (e.currentTarget.dataset.sure !== '1') { e.currentTarget.dataset.sure = '1'; e.currentTarget.textContent = 'Really remove?'; return; }
          act(show, () => api('DELETE', url), `${m.module.name} removed.`);
        },
      }, 'Remove'),
    ),
    extra,
  );
}

function settingsForm(m, box, show) {
  const inputs = {};
  const rows = Object.entries(m.module.settings).map(([k, s]) => {
    let input;
    if (s.type === 'check') input = h('input', { type: 'checkbox', checked: !!s.value });
    else if (s.type === 'choice') input = h('select', {}, s.options.map((o) => h('option', { value: o, selected: o === s.value }, o)));
    else input = h('input', { type: s.type === 'number' ? 'number' : 'text', value: String(s.value ?? '') });
    inputs[k] = { s, input };
    return h('label', { class: 'module-setting' }, h('span', {}, s.label), input);
  });
  const save = () => {
    const settings = Object.fromEntries(Object.entries(inputs).map(([k, { s, input }]) => [k, s.type === 'check' ? input.checked : s.type === 'number' ? Number(input.value) : input.value]));
    return act(show, () => api('PATCH', `${base()}/${m.id}`, { settings }), 'Settings saved.');
  };
  box.replaceChildren(h('div', { class: 'module-form' }, rows, h('div', { class: 'modules-row' }, h('button', { type: 'button', class: 'primary', onclick: save }, 'Save settings'))));
}

function jsonEditor(m, box, show) {
  const area = h('textarea', { class: 'module-json', rows: 14, spellcheck: false, 'aria-label': `${m.module.name} as JSON` }, JSON.stringify(m.module, null, 2));
  const problems = h('div', { class: 'module-problems', role: 'status' });
  const parse = () => {
    try { return JSON.parse(area.value); } catch (err) { problems.replaceChildren(h('p', { class: 'error small' }, `Not valid JSON: ${err.message}`)); return null; }
  };
  const check = async () => {
    const mod = parse();
    if (!mod) return;
    const res = await state.guarded(() => api('POST', `${base()}/check`, { module: mod }));
    if (!res) return;
    problems.replaceChildren(res.problems.length ? h('ul', { class: 'error small' }, res.problems.map((p) => h('li', {}, p))) : h('div', {}, h('p', { class: 'small' }, 'No problems. In words:'), rulesList(res.lines)));
  };
  const save = () => {
    const mod = parse();
    if (mod) act(show, () => api('PATCH', `${base()}/${m.id}`, { module: mod }), `${m.module.name}: saved as a new version.`);
  };
  box.replaceChildren(h('div', { class: 'module-form' }, area, problems,
    h('div', { class: 'modules-row' }, h('button', { type: 'button', class: 'ghost', onclick: check }, 'Check'), h('button', { type: 'button', class: 'primary', onclick: save }, 'Save'))));
}

async function history(m, box, show) {
  box.replaceChildren(h('p', { class: 'muted small' }, 'Loading its versions…'));
  const res = await state.guarded(() => api('GET', `${base()}/${m.id}/history`));
  if (!res) return;
  box.replaceChildren(h('ol', { class: 'module-versions' }, res.versions.map((v) => h('li', {},
    h('div', { class: 'modules-row' },
      h('strong', {}, `Version ${v.version}`),
      h('span', { class: 'muted small' }, `${v.updated_at ? new Date(v.updated_at).toLocaleString() : ''} · ${MADE_BY[v.made_by] ?? ''}`),
      v.version === m.version ? h('span', { class: 'muted small' }, '(now)') : h('button', { type: 'button', class: 'ghost', onclick: () => act(show, () => api('POST', `${base()}/${m.id}/revert`, { version: v.version }), `Back to version ${v.version} (saved as a new version).`) }, 'Go back to this'),
    ),
    v.asked && h('p', { class: 'muted small' }, `Asked for: “${v.asked}”`),
    h('details', {}, h('summary', {}, 'Its rules'), rulesList(v.lines)),
  ))));
}

function download(mod) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(mod, null, 2)], { type: 'application/json' }));
  const a = h('a', { href: url, download: `${mod.key}.module.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The module builder (stage 4): the DM says what they want, the AI writes the module and tries a few examples;
 * nothing is kept until the DM adds it (switched off) or saves it as the module's new version.
 */
function build() {
  const changing = state.changing;
  const area = h('textarea', { class: 'module-ask', rows: 4, 'aria-label': 'What the module should do', placeholder: changing ? 'What to change, e.g. “only for melee attacks”' : 'e.g. “When someone rolls a natural 1 on an attack, they drop their weapon”, or “players get a Luck point each long rest, up to 3, and spend it to reroll”' }, state.asked);
  const go = h('button', { type: 'button', class: 'primary' }, changing ? 'Change it' : 'Write it');
  const result = h('div', { class: 'module-built' });
  const run = async () => {
    const asked = area.value.trim();
    if (asked.length < 3) return say('Say what you want the module to do.', true);
    state.asked = asked;
    go.disabled = true;
    say('The AI is writing it… (this can take a minute)');
    try {
      const res = await state.guarded(() => api('POST', `${base()}/build`, { asked, ...(changing && { module_id: changing.id }) }));
      if (!res) return;
      state.built = res;
      say(res.module ? 'Here’s what it wrote. Nothing is kept until you add it.' : 'It couldn’t write a module for that.', !res.module);
      setChildren(result, builtView(res));
    } catch (err) {
      say(`The AI couldn’t write it: ${err.message}`, true);
    } finally {
      go.disabled = false;
    }
  };
  go.addEventListener('click', run);
  if (state.built) setChildren(result, builtView(state.built));
  return [
    h('p', { class: 'muted small' }, changing
      ? `Say what to change in ${changing.module.name}, and the AI writes a new version. You see it, with a few worked examples, before it’s saved.`
      : 'Say what you want in your own words, and the AI writes a module for it, with a few worked examples. It can use the moments, facts and actions modules have; if it can’t do something, it says so, and that’s noted for the app’s owner.'),
    area, h('div', { class: 'modules-row' }, go, changing ? h('button', { type: 'button', class: 'ghost', onclick: () => { state.changing = null; state.built = null; draw(); } }, 'Write a new one instead') : null),
    result,
  ];
}

function builtView(res) {
  const changing = state.changing;
  const keep = async () => {
    const source = { made_by: 'ai', asked: state.asked };
    const done = changing ? `${res.module.name}: saved as a new version.` : `${res.module.name} added: switch it on when you’re ready.`;
    const ok = await act(say, () => (changing
      ? api('PATCH', `${base()}/${changing.id}`, { module: res.module, source: { made_by: 'ai', asked: state.asked } })
      : api('POST', base(), { module: res.module, source: { ...source, catalogue: null } })), done);
    if (ok) {
      state.built = null;
      state.asked = '';
      state.changing = null;
      state.view = 'installed';
      await draw();
    }
  };
  return [
    h('p', { class: 'module-reply' }, res.reply),
    res.problems.length ? h('ul', { class: 'error small' }, res.problems.map((p) => h('li', {}, p))) : null,
    res.feature_request ? h('p', { class: 'muted small' }, `Noted for the app’s owner: ${res.feature_request}`) : null,
    res.module && h('section', { class: 'module-card' },
      h('div', { class: 'module-head' }, h('span', { class: 'module-name' }, res.module.name), h('button', { type: 'button', class: 'primary', onclick: keep }, changing ? 'Save as a new version' : 'Add it')),
      res.module.summary && h('p', { class: 'small' }, res.module.summary),
      rulesList(res.lines),
      res.examples.length ? h('div', { class: 'module-examples' }, h('h4', {}, 'Tried on examples'), res.examples.map((ex) => h('div', { class: 'module-example' },
        h('p', { class: 'small' }, h('strong', {}, `${ex.event}: `), `should: ${ex.expect}`),
        h('p', { class: `small${ex.problems.length ? ' error' : ''}` }, ex.problems.length ? `Problem: ${ex.problems.join(' ')}` : `did: ${[...ex.notes, ...ex.actions.map((x) => x.kind.replace(/_/g, ' '))].join('; ') || 'nothing'}`)))) : null,
      h('details', {}, h('summary', {}, 'Its JSON'), h('pre', { class: 'module-json' }, JSON.stringify(res.module, null, 2))),
    ),
  ];
}

async function catalogue({ show }) {
  const { catalogue: list } = await api('GET', `${base()}/catalogue`);
  return [
    h('p', { class: 'muted small' }, 'Ready-made modules, from popular Foundry modules and the DMG’s optional rules. Install one, then switch it on; change anything you like after.'),
    ...list.map((c) => h('section', { class: 'module-card' },
      h('div', { class: 'module-head' }, h('span', { class: 'module-name' }, c.name), c.installed ? h('span', { class: 'muted small' }, 'installed') : h('button', {
        type: 'button', class: 'primary',
        onclick: async () => { state.view = 'installed'; await act(show, () => api('POST', `${base()}/install`, { key: c.key }), `${c.name} installed: switch it on when you’re ready.`); },
      }, 'Install')),
      h('p', { class: 'small' }, c.summary),
      c.inspired_by && h('p', { class: 'muted small' }, `Idea from: ${c.inspired_by}`),
      h('details', {}, h('summary', {}, 'How it works'), rulesList(c.lines)),
    )),
  ];
}

/** The party's fields, set by hand, and the DM's buttons (pressed for a character). */
async function party({ show }) {
  const res = await api('GET', `/campaigns/${state.campaignId}/module-fields`);
  if (!res.modules.length) return [h('p', { class: 'muted' }, 'None of the switched-on modules keeps fields or has buttons.')];
  const names = new Map(res.characters.map((c) => [c.key, c.name]));
  names.set('c', 'The campaign');
  return res.modules.map((m) => {
    const keys = Object.keys(m.values);
    const fields = Object.entries(m.fields);
    const table = fields.length && keys.length ? h('table', { class: 'module-fields' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), fields.map(([, f]) => h('th', {}, f.label)))),
      h('tbody', {}, keys.map((key) => h('tr', {}, h('th', {}, names.get(key) ?? 'A creature'), fields.map(([name, f]) => h('td', {}, key in m.values && name in m.values[key] ? fieldInput(m.id, key, name, f, m.values[key][name], show) : '')))))) : null;
    const who = h('select', { 'aria-label': 'For whom' }, h('option', { value: '' }, 'No one in particular'), res.characters.map((c) => h('option', { value: String(c.user_id) }, c.name)));
    const buttons = m.buttons.length ? h('div', { class: 'modules-row' }, who, m.buttons.map((b) => h('button', {
      type: 'button', class: 'ghost', title: b.who === 'player' ? 'A player’s button: you press it for them' : 'Your button',
      onclick: async () => {
        try {
          const r = await state.guarded(() => api('POST', `${base()}/${m.id}/buttons/${b.id}`, who.value ? { user_id: Number(who.value) } : {}));
          if (r) show(r.notes.join(' ') || 'Nothing happened (its rules didn’t apply).');
        } catch (err) { show(err.message, true); }
      },
    }, b.label))) : null;
    return h('section', { class: 'module-card' }, h('h3', {}, m.name), table, buttons);
  });
}

/** One field's value as something to change. */
export function fieldInput(id, key, name, f, value, show, { canEdit = true } = {}) {
  const save = async (v) => {
    try {
      await state.guarded(() => api('PATCH', `/campaigns/${state.campaignId}/modules/${id}/fields`, { key, field: name, value: v }));
    } catch (err) { show?.(err.message, true); }
  };
  if (!canEdit) return h('span', { class: 'module-value' }, f.type === 'list' ? (value ?? []).join(', ') || '–' : f.type === 'check' ? (value ? 'yes' : 'no') : f.type === 'counter' && f.max != null ? `${value} / ${f.max}` : String(value ?? ''));
  if (f.type === 'check') return h('input', { type: 'checkbox', checked: !!value, 'aria-label': f.label, onchange: (e) => save(e.target.checked) });
  if (f.type === 'list') return h('input', { type: 'text', value: (value ?? []).join(', '), 'aria-label': f.label, title: 'Separate them with commas', onchange: (e) => save(e.target.value.split(',').map((x) => x.trim()).filter(Boolean)) });
  if (f.type === 'text') return h('input', { type: 'text', value: String(value ?? ''), 'aria-label': f.label, onchange: (e) => save(e.target.value) });
  return h('span', { class: 'module-number' },
    h('input', { type: 'number', value: String(value ?? 0), min: f.type === 'counter' ? 0 : null, max: f.max ?? null, 'aria-label': f.label, onchange: (e) => save(Number(e.target.value)) }),
    f.type === 'counter' && f.max != null ? h('span', { class: 'muted small' }, `/ ${f.max}`) : null);
}

async function log() {
  const res = await api('GET', `${base()}/log?limit=100`);
  const names = new Map(state.modules.map((m) => [m.id, m.module.name]));
  if (!res.log.length) return [h('p', { class: 'muted' }, 'Nothing yet: what modules do in play shows here.')];
  return [h('ol', { class: 'module-log' }, res.log.map((l) => h('li', {},
    h('span', { class: 'muted small' }, new Date(l.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })), ' ',
    h('strong', {}, names.get(l.module_id) ?? 'A module'), ` · ${l.event} · ${l.kind}${l.who ? ` (${l.who})` : ''}${l.text ? `: ${l.text}` : ''}`,
    l.change && !l.undone ? h('button', { type: 'button', class: 'ghost small', title: 'Put the field back as it was', onclick: () => act(say, () => api('POST', `${base()}/log/${l.id}/undo`), 'Undone.') }, 'Undo') : null,
    l.undone ? h('span', { class: 'muted small' }, ' (undone)') : null)))];
}

/** Write a module as JSON or import a file; it's checked first. */
async function add({ show }) {
  const area = h('textarea', { class: 'module-json', rows: 14, spellcheck: false, 'aria-label': 'A module as JSON', placeholder: '{ "name": "…", "rules": [ … ] }' });
  const problems = h('div', { class: 'module-problems', role: 'status' });
  const file = h('input', {
    type: 'file', accept: '.json,application/json', 'aria-label': 'A module file',
    onchange: async () => { const f = file.files[0]; if (f) area.value = await f.text(); },
  });
  const save = async () => {
    let mod;
    try { mod = JSON.parse(area.value); } catch (err) { return problems.replaceChildren(h('p', { class: 'error small' }, `Not valid JSON: ${err.message}`)); }
    const check = await state.guarded(() => api('POST', `${base()}/check`, { module: mod }));
    if (!check) return;
    if (check.problems.length) return problems.replaceChildren(h('ul', { class: 'error small' }, check.problems.map((p) => h('li', {}, p))));
    state.view = 'installed';
    await act(show, () => api('POST', base(), { module: mod, source: { made_by: file.files?.length ? 'import' : 'dm', asked: '', catalogue: null } }), `${check.module.name} added: switch it on when you’re ready.`);
  };
  const { events, actions } = await api('GET', `${base()}/vocabulary`);
  return [
    h('p', { class: 'muted small' }, 'Import a module file (from Export in another campaign) or write one. Modules say when (an event), if (a condition) and do (actions).'),
    file, area, problems,
    h('div', { class: 'modules-row' }, h('button', { type: 'button', class: 'primary', onclick: save }, 'Check and add')),
    h('details', {}, h('summary', {}, 'What modules can do'),
      h('h4', {}, 'When'), h('ul', { class: 'modules-lines' }, Object.entries(events).map(([k, e]) => h('li', {}, h('code', {}, k), ` ${e.label}`))),
      h('h4', {}, 'Do'), h('ul', { class: 'modules-lines' }, Object.entries(actions).map(([k, a]) => h('li', {}, h('code', {}, k), ` ${a.label}${a.on ? ` (${a.on.join(', ')})` : ''}`)))),
  ];
}

export function initModules() {
  $('#modules-open')?.addEventListener('click', () => openModules());
}
