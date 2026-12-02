/**
 * The turn order panel on the map (initiative): starting and ending a fight, rolling, turns.
 */
import { outOfFight } from '/shared/dying.js';
import { onMap, select } from './map.js';
import { api, storage } from '../page/api.js';
import { base, report, state, status } from './state.js';
import { roll, rollModeFromEvent } from '../dice/dice.js';
import { $, h } from '../page/dom.js';
import { creatureActions } from '/shared/attacks.js';
import { monsterFeatures, usesLeft } from '/shared/monster-actions.js';
import { TURN_USES, ownToken } from '/shared/map.js';
import { timedChips, timedForm } from './timed.js';
import { pickAction } from './attacks.js';

// ---------- initiative (the turn order in a fight) ----------

async function combat(body) {
  try {
    const res = await state.guarded(() => api('POST', `${base()}/${state.current.id}/combat`, body));
    if (!res) return;
    onMap(res.map);
    const sign = (n) => `${n < 0 ? '−' : '+'} ${Math.abs(n)}`;
    if (res.rolls.length === 1) {
      const [r] = res.rolls;
      status(`${r.name} rolled ${r.total} for initiative (d20 ${r.d20} ${sign(r.mod)}).`);
    } else if (res.rolls.length) {
      status(`Initiative: ${res.rolls.map((r) => `${r.name} ${r.total}`).join(', ')}.`);
    }
    if (res.notes?.length) status(`${res.notes.join('. ')}.`);
    // A creature's turn started (the DM): its Recharge abilities rolled a d6.
    if (res.recharge?.length) status(res.recharge.map((r) => `${r.token}: ${r.name.replace(/\b\w/g, (c) => c.toUpperCase())} ${r.back ? 'recharged' : 'not yet'} (d6 ${r.d6})`).join('; '));
  } catch (err) {
    report(err);
  }
}

/**
 * What a creature has left, for the DM's turn order row (monster-actions.js, from its stat block and `spent`):
 * "LA 2/3" (legendary actions), "LR 1/3" (Legendary Resistance), a Recharge ability ready or not.
 */
function monsterChips(t) {
  if (!state.canEdit || t.kind === 'pc' || !t.stats?.text) return [];
  const actions = creatureActions(t.stats.text);
  const left = usesLeft(t.spent, monsterFeatures(t.stats.text, actions), actions);
  const chips = [];
  if (left.legendary) chips.push(h('span', { class: 'chip small', title: 'Legendary actions left this round (they come back at the start of its turn)' }, `LA ${left.legendary.left}/${left.legendary.of}`));
  if (left.resistance) chips.push(h('span', { class: 'chip small', title: 'Legendary Resistance left today' }, `LR ${left.resistance.left}/${left.resistance.of}`));
  for (const r of left.recharge) chips.push(h('span', { class: `chip small${r.ready ? '' : ' muted'}`, title: r.ready ? `${r.name} is ready` : `${r.name} hasn't recharged${r.rolled ? ` (rolled ${r.rolled})` : ''}` }, `${r.name} ${r.ready ? '✓' : '✗'}`));
  return chips.length ? [h('span', { class: 'monster-uses' }, ...chips)] : [];
}

/** Lair actions on initiative 20 (the DM sees each creature's options from its stat block). */
function lairRow(map, c) {
  const options = state.canEdit ? map.tokens.filter((t) => c.entries.some((e) => e.id === t.id) && t.kind !== 'pc' && t.stats?.text)
    .flatMap((t) => (monsterFeatures(t.stats.text).lair?.options ?? []).map((o) => ({ who: t.name, ...o }))) : [];
  return h('li', { class: `lair-turn${c.turn === 'lair' ? ' current' : ''}`, 'data-id': 'lair' },
    h('span', { class: 'swatch lair' }),
    h('span', { class: 'who', title: 'Lair actions: on initiative 20, losing ties' }, 'Lair actions'),
    h('span', { class: 'init' }, '20'),
    c.turn === 'lair' && options.length ? h('ul', { class: 'lair-options small' }, options.map((o) => h('li', {}, h('strong', {}, `${o.who}: `), o.name ? `${o.name}. ` : '', o.text.slice(o.name ? o.name.length + 1 : 0).trim() || o.text))) : null);
}

// ---------- what a creature has left this turn ----------

const USE_NAMES = { action: 'Action', bonus: 'Bonus', reaction: 'Reaction' };
const USE_TITLES = { action: 'its action this turn', bonus: 'its bonus action this turn', reaction: 'its reaction (back at the start of its turn)' };

/**
 * What a token in the fight has left this turn: Action, Bonus, Reaction (crossed out when used) and the
 * feet it can still move. Whoever runs it (the DM, or its player) taps one to tick it off or give it back;
 * attacks from the map tick them off by themselves. Null when it isn't in the fight.
 */
export function turnStrip(token) {
  const c = state.current?.combat;
  const e = c?.entries.find((x) => x.id === token.id);
  if (!e) return null;
  const mine = state.canEdit || ownToken(token, state.userId);
  const used = new Set(e.used ?? []);
  const pips = TURN_USES.map((u) => {
    const label = `${USE_NAMES[u]}${used.has(u) ? ' (used)' : ''}`;
    const attrs = { class: `turn-use${used.has(u) ? ' used' : ''}`, 'data-use': u, title: `${token.name}: ${USE_TITLES[u]}${used.has(u) ? ' is used' : ' is left'}${mine ? '. Tap to change.' : ''}` };
    return mine
      ? h('button', { type: 'button', ...attrs, 'aria-pressed': String(used.has(u)), 'aria-label': `${token.name}: ${label}`, onclick: () => combat({ action: 'use', id: token.id, use: { [u]: !used.has(u) } }) }, USE_NAMES[u])
      : h('span', attrs, USE_NAMES[u]);
  });
  const unit = state.current.scale?.unit ?? 'ft';
  const moved = Math.round((e.moved ?? 0) * 10) / 10;
  const feet = token.move_speed
    ? `${Math.max(0, Math.round((token.move_speed - moved) * 10) / 10)} ${unit} left`
    : moved ? `moved ${moved} ${unit}` : '';
  return h('span', { class: 'turn-strip small', 'data-turn-strip': token.id }, ...pips, feet ? h('span', { class: 'turn-feet muted', title: token.move_speed ? `Moved ${moved} of ${token.move_speed} ${unit} this turn` : 'How far it has moved this turn' }, feet) : null);
}

// ---------- moving the panel (its header is the handle) ----------

const PLACE_KEY = 'dndapp.turnOrderPlace'; // where this browser keeps the panel: { x, y }, 0..1 of the free room each way
const MOVE_HINT = 'Drag to move this panel (double-click to put it back)';
const isPhone = () => document.documentElement.hasAttribute('data-phone');

function savedPlace() {
  try {
    const p = JSON.parse(storage.get(PLACE_KEY));
    return Number.isFinite(p?.x) && Number.isFinite(p?.y) ? p : null;
  } catch { return null; }
}

/** The free room the panel can move in: the map's box less the panel's own size. */
function room(panel) {
  const box = panel.parentElement.getBoundingClientRect();
  const own = panel.getBoundingClientRect();
  return { box, w: Math.max(0, box.width - own.width), h: Math.max(0, box.height - own.height) };
}

/** Put the panel where it was moved to (kept on screen), or back in its usual corner. On a phone it stays put (styles/phone.css). */
export function placeCombat() {
  const panel = $('#map-combat');
  const place = savedPlace();
  if (!panel || panel.hidden || !place || isPhone()) {
    panel?.classList.remove('moved');
    panel?.style.removeProperty('left');
    panel?.style.removeProperty('top');
    return;
  }
  const { w, h: free } = room(panel);
  panel.classList.add('moved');
  panel.style.left = `${Math.round(Math.min(1, Math.max(0, place.x)) * w)}px`;
  panel.style.top = `${Math.round(Math.min(1, Math.max(0, place.y)) * free)}px`;
}

function startMove(e) {
  const panel = $('#map-combat');
  if (e.button !== 0 || isPhone() || !e.target.closest('header') || e.target.closest('button, input, select')) return;
  e.preventDefault();
  const start = { x: e.clientX, y: e.clientY, ...room(panel), left: panel.getBoundingClientRect().left, top: panel.getBoundingClientRect().top };
  const at = (ev) => ({
    x: start.w ? Math.min(1, Math.max(0, (start.left - start.box.left + ev.clientX - start.x) / start.w)) : 0,
    y: start.h ? Math.min(1, Math.max(0, (start.top - start.box.top + ev.clientY - start.y) / start.h)) : 0,
  });
  panel.setPointerCapture?.(e.pointerId);
  panel.classList.add('moving');
  let moved = false;
  const move = (ev) => {
    if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return; // a click, not a drag
    moved = true;
    const p = at(ev);
    panel.classList.add('moved');
    panel.style.left = `${Math.round(p.x * start.w)}px`;
    panel.style.top = `${Math.round(p.y * start.h)}px`;
  };
  const end = (ev) => {
    panel.removeEventListener('pointermove', move);
    panel.removeEventListener('pointerup', end);
    panel.removeEventListener('pointercancel', end);
    panel.classList.remove('moving');
    if (ev.type !== 'pointerup') return;
    move(ev);
    if (moved) storage.set(PLACE_KEY, JSON.stringify(at(ev)));
  };
  panel.addEventListener('pointermove', move);
  panel.addEventListener('pointerup', end);
  panel.addEventListener('pointercancel', end);
}

function initMoving(panel) {
  if (panel.dataset.movable) return;
  panel.dataset.movable = '1';
  panel.addEventListener('pointerdown', startMove);
  // A double-click on the header puts it back in its corner.
  panel.addEventListener('dblclick', (e) => {
    if (!e.target.closest('header') || e.target.closest('button, input, select')) return;
    storage.set(PLACE_KEY, null);
    placeCombat();
  });
  // The map's box changes size (the window, full screen, a panel beside it): keep the panel inside it.
  if (window.ResizeObserver) new ResizeObserver(() => placeCombat()).observe(panel.parentElement);
  else window.addEventListener('resize', placeCombat);
  window.addEventListener('dndlook', placeCombat);
}

// Creatures of one kind ("Goblin 1".."Goblin 4") share one initiative roll: kept per browser.
const GROUP_KEY = 'dndapp.groupInitiative';
const groupOn = () => storage.get(GROUP_KEY) === '1';

/** Ready: what it's waiting for, until its next turn (empty takes it off). */
function readyDialog(t, e) {
  const text = prompt(`${t.name} readies an action. What's the trigger and what happens? (Empty takes it off.)`, e.ready ?? '');
  if (text !== null) combat({ action: 'ready', id: t.id, text: text.slice(0, 120) });
}

/** Start a fight with some caught by surprise: tick who. */
function surpriseDialog() {
  const dialog = $('#map-dialog');
  const map = state.current;
  const boxes = map.tokens.map((t) => h('label', { class: 'map-check' }, h('input', { type: 'checkbox', value: t.id, 'aria-label': `${t.name} is surprised` }), ` ${t.name}`));
  dialog.replaceChildren(
    h('form', { method: 'dialog', class: 'map-dialog-inner', onsubmit: (e) => {
      e.preventDefault();
      const surprised = boxes.map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
      dialog.close();
      combat({ action: 'start', surprised, group: groupOn() });
    } },
      h('h2', {}, 'Start a fight with surprise'),
      h('p', { class: 'muted small' }, 'Tick who is caught by surprise. 2014 rules: they get no turn in the first round. 2024 rules: they roll initiative with disadvantage.'),
      h('div', { class: 'surprise-list' }, ...boxes),
      h('div', { class: 'map-dialog-actions' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'ghost', onclick: () => dialog.close() }, 'Cancel'), h('button', { class: 'primary' }, 'Start the fight')),
    ),
  );
  dialog.onclose = null;
  dialog.showModal();
}

/** Hit points in a few characters: numbers where this viewer gets them, else how hurt it looks. */
const HURT = { unhurt: 'Unhurt', hurt: 'Hurt', bloodied: 'Bloodied', down: 'Down' };
function hpShort(t) {
  if (t.hp?.max != null || t.hp?.current != null) return t.hp.max != null ? `${t.hp.current ?? '?'}/${t.hp.max}` : `${t.hp.current}`;
  return HURT[t.health] ?? '';
}

/** The turn order panel: open when there's a fight (or when someone opens it). */
export function renderCombat() {
  drawCombat();
  placeCombat();
}

function drawCombat() {
  const panel = $('#map-combat');
  const map = state.current;
  if (map) {
    const active = !!map.combat;
    const was = state.combatActive.get(map.id);
    if (active && !was) state.combatOpen = true; // a fight started (or this is the first look at one)
    if (!active && was && !state.canEdit) state.combatOpen = false;
    state.combatActive.set(map.id, active);
  }
  $('#map-combat-open').setAttribute('aria-pressed', String(!!map && state.combatOpen));
  panel.hidden = !map || !state.combatOpen;
  initMoving(panel);
  if (panel.hidden) return panel.replaceChildren();
  // Don't rebuild the list while someone is typing a roll into it.
  if (panel.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  const c = map.combat;
  const close = h('button', { class: 'ghost icon-btn', 'aria-label': 'Close the turn order', onclick: () => {
    state.combatOpen = false;
    renderCombat();
  } }, '✕');
  if (!c) {
    return panel.replaceChildren(...[
      h('header', { title: MOVE_HINT }, h('strong', {}, 'Initiative'), close),
      h('p', { class: 'muted small' }, state.canEdit
        ? 'No fight on this map. Start one: everyone on the map joins, and NPCs and enemies roll straight away (with their Dexterity from the stat block). Players roll their own.'
        : 'No fight on this map.'),
      state.canEdit ? h('label', { class: 'map-check small', title: 'Goblin 1, Goblin 2… roll once and go together' }, h('input', { type: 'checkbox', checked: groupOn(), 'aria-label': 'Group identical creatures', onchange: (ev) => storage.set(GROUP_KEY, ev.target.checked ? '1' : null) }), ' Group identical creatures') : null,
      h('footer', {}, state.canEdit ? h('button', { class: 'primary', onclick: () => combat({ action: 'start', group: groupOn() }) }, 'Start a fight') : null,
        state.canEdit && map.tokens.length ? h('button', { class: 'ghost', title: 'Some are caught by surprise', onclick: surpriseDialog }, 'With surprise…') : null),
    ].filter(Boolean));
  }
  const byId = new Map(map.tokens.map((t) => [t.id, t]));
  const turnToken = byId.get(c.turn);
  const mine = (t) => state.canEdit || (t.user_id != null && t.user_id === state.userId);
  const rows = c.entries.map((e) => {
    const t = byId.get(e.id);
    if (!t) return null;
    let init;
    if (mine(t)) {
      init = h('input', { type: 'number', step: '1', value: e.init ?? '', placeholder: '–', 'aria-label': `Initiative for ${t.name}`, title: 'Type what you rolled at the table' });
      init.addEventListener('change', () => init.value !== '' && combat({ action: 'set', id: t.id, init: Math.round(Number(init.value)) }));
      init.addEventListener('keydown', (ev) => ev.key === 'Enter' && init.blur());
    } else {
      init = h('span', { class: 'init' }, e.init ?? '–');
    }
    // A monster or NPC at 0 hit points: down, passed over in the turn order (shared/dying.js).
    const down = outOfFight(t);
    // Whose turn it is: what they have left, on a line of its own; anyone else: only a used reaction.
    const strip = c.turn === e.id ? turnStrip(t) : null;
    const reacted = c.turn !== e.id && (e.used ?? []).includes('reaction') ? h('span', { class: 'turn-reacted muted small', title: `${t.name} has used its reaction` }, '↺✕') : null;
    return [h('li', { class: `${c.turn === e.id ? 'current' : ''}${t.hidden ? ' hidden-token' : ''}${strip ? ' with-strip' : ''}${down ? ' out' : ''}`, 'data-id': t.id, ...(down && { title: `${t.name} is down: their turns are skipped` }) },
      h('span', { class: 'swatch', style: `background:${t.color}` }),
      h('button', { class: 'who', title: `${t.name}: show on the map`, onclick: () => select(t.id) }, t.name),
      down ? h('span', { class: 'down-tag small' }, 'Down') : hpShort(t) ? h('span', { class: 'hp muted small', title: 'Hit points' }, hpShort(t)) : null,
      ...monsterChips(t),
      e.surprised && !(state.canEdit && c.round === 1) ? h('span', { class: 'surprised small', title: 'Surprised: under 2014 rules no turn this round; under 2024, initiative with disadvantage' }, '!') : null,
      state.canEdit && c.round === 1 ? h('button', { class: `ghost icon-btn surprise-toggle${e.surprised ? ' on' : ''}`, 'aria-pressed': String(!!e.surprised), 'aria-label': `${t.name} is surprised`, title: e.surprised ? 'Surprised (press to take it off)' : 'Mark as surprised', onclick: () => combat({ action: 'surprise', id: t.id, surprised: !e.surprised }) }, '!') : null,
      e.ready ? h('span', { class: 'readied small', title: `Readied: ${e.ready}` }, '⚑') : null,
      e.delayed ? h('span', { class: 'delayed muted small', title: 'Holding its turn back until it acts' }, 'waiting') : null,
      e.delayed && mine(t) ? h('button', { class: 'ghost', 'aria-label': `${t.name} acts now`, title: 'Take its turn straight after the one now (and keep that place)', onclick: () => combat({ action: 'act', id: t.id }) }, 'Act') : null,
      init,
      mine(t) && (e.init == null || state.canEdit) ? h('button', { class: 'ghost', 'aria-label': `Roll initiative for ${t.name}`, title: 'Roll a d20 plus their initiative', onclick: (ev) => (e.init == null && !state.canEdit && t.kind === 'pc'
        // A player's own character's roll goes through the dice (3D, shared like any roll) and into the fight;
        // a companion's or summon's is rolled by the server from its stat block, like an NPC's.
        ? roll(null, { label: 'Initiative', initiative: true, mode: rollModeFromEvent(ev) })
        : combat({ action: 'roll', id: t.id })) }, e.init == null ? 'Roll' : '↻') : null,
      reacted,
      state.canEdit ? h('button', { class: 'ghost icon-btn', 'aria-label': `Take ${t.name} out of the fight`, onclick: () => combat({ action: 'remove', id: t.id }) }, '✕') : null,
      strip),
    // Timed effects on it (Dodge, Sap, burning): until when, and ✕ to end one.
    timedChips(map, t)];
  });
  // The lair's turn sits after everyone on 20 or more.
  if (c.lair && c.entries.some((e) => e.init != null)) {
    const at = c.entries.findIndex((e) => e.init != null && e.init < 20);
    const lair = lairRow(map, c);
    if (at < 0) {
      const last = c.entries.findLastIndex((e) => e.init != null);
      rows.splice(last + 1, 0, lair);
    } else rows.splice(at, 0, lair);
  }
  const whose = c.turn === 'lair' ? 'lair actions (initiative 20)' : turnToken ? `${turnToken.name}'s turn` : c.turn_unseen ? "someone you can't see" : 'not started yet';
  const footer = [];
  if (state.canEdit) {
    const rolled = c.entries.some((e) => e.init != null);
    footer.push(h('button', { class: 'ghost', disabled: !c.turn, onclick: () => combat({ action: 'prev' }) }, 'Back'));
    footer.push(h('button', { class: 'primary', disabled: !rolled, onclick: () => combat({ action: 'next' }) }, c.turn ? 'Next turn' : 'First turn'));
    if (c.entries.some((e) => e.init == null && byId.get(e.id)?.kind !== 'pc')) footer.push(h('button', { class: 'ghost', onclick: () => combat({ action: 'roll' }) }, 'Roll for NPCs'));
    const out = map.tokens.filter((t) => !c.entries.some((e) => e.id === t.id));
    if (out.length) {
      const add = h('select', { 'aria-label': 'Add to the fight' }, new Option('+ Add', ''), ...out.map((t) => new Option(t.name, t.id)));
      add.addEventListener('change', () => add.value && combat({ action: 'add', ids: [add.value] }));
      footer.push(add);
    }
    footer.push(h('label', { class: 'map-check small', title: 'A turn on initiative 20 (losing ties) for lair actions' },
      h('input', { type: 'checkbox', checked: !!c.lair, 'data-lair': '', onchange: (ev) => combat({ action: 'lair', on: ev.target.checked }) }), ' Lair'));
    footer.push(h('button', { class: 'ghost danger', onclick: () => confirm('End the fight? The turn order is cleared.') && combat({ action: 'end' }) }, 'End fight'));
  } else if (turnToken && turnToken.user_id === state.userId) {
    footer.push(h('button', { class: 'primary', onclick: () => combat({ action: 'next' }) }, 'End my turn'));
  }
  // Whoever's turn it is (theirs, or any for the DM) can hold it back or ready an action.
  const turnEntry = c.entries.find((e) => e.id === c.turn);
  if (turnToken && turnEntry && mine(turnToken)) {
    footer.push(h('button', { class: 'ghost', title: `${turnToken.name} waits and acts later (press Act on its row)`, onclick: () => combat({ action: 'delay', id: turnToken.id }) }, 'Delay'));
    footer.push(h('button', { class: 'ghost', title: 'Ready an action for a trigger, until its next turn', onclick: () => readyDialog(turnToken, turnEntry) }, turnEntry.ready ? 'Readied ⚑' : 'Ready…'));
  }
  // Opportunity attacks a move gave (the DM's creatures, or this player's own): take it (its reaction) or let it go.
  const asks = (c.provoked ?? []).map((p) => {
    const by = byId.get(p.by);
    const target = byId.get(p.target);
    if (!by || !target) return null;
    return h('li', { 'data-provoked': `${p.by}>${p.target}` },
      h('span', {}, `${target.name} left ${by.name}'s reach.`),
      h('button', { class: 'primary', title: `${by.name} attacks ${target.name} with its reaction`, onclick: () => pickAction({ attacker: by, target }) }, 'Opportunity attack'),
      h('button', { class: 'ghost', title: 'No attack', onclick: () => combat({ action: 'let-go', id: by.id, target: target.id }) }, 'Let it go'));
  }).filter(Boolean);
  panel.replaceChildren(
    h('header', { title: MOVE_HINT }, h('strong', {}, `Round ${c.round}`), h('span', { class: 'muted small whose' }, whose), close),
    asks.length ? h('ul', { class: 'opportunity', 'aria-label': 'Opportunity attacks' }, ...asks) : '',
    h('ol', { 'aria-label': 'Turn order' }, ...rows.flat().filter(Boolean)),
    h('footer', {}, ...footer, timedForm(map)),
  );
}
