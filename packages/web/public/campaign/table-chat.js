/**
 * The table chat (gaps list, 2026-12-01): a Chat button in the top bar opens a
 * panel with the campaign's messages; send one to everyone or whisper it to
 * one person (players to the DM or another player; the DM to anyone). The DM
 * sees every whisper. Messages arrive live (table.js calls chatHeard); with
 * the panel shut, the button counts the new ones and a note pops up. The
 * server decides who sees what (GET/POST …/chat).
 */
import { api } from '../page/api.js';
import { showToast } from '../dice/dice.js';
import { markdownFragment } from '../page/markdown.js';
import { $, h } from '../page/dom.js';

const state = { campaignId: null, guarded: (fn) => fn(), userId: null, isDm: false, messages: [], people: [], unread: 0, to: '' };
const base = () => `/campaigns/${state.campaignId}/chat`;
const panel = () => $('#talk-panel');
const isOpen = () => panel() && !panel().hidden;
const time = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** Enter a campaign: load the messages and who can be whispered to. */
export async function setChatCampaign({ campaignId, guarded, userId, isDm }) {
  Object.assign(state, { campaignId, guarded, userId, isDm, messages: [], people: [], unread: 0, to: '' });
  setUnread(0);
  drawList();
  try {
    const res = await guarded(() => api('GET', base()));
    if (!res || state.campaignId !== campaignId) return;
    state.messages = res.messages;
    state.people = res.people;
    drawTo();
    drawList();
  } catch { /* the chat is a nicety; the page works without it */ }
}

function setUnread(n) {
  state.unread = n;
  const badge = $('#talk-open .talk-unread');
  if (!badge) return;
  badge.textContent = n ? String(n) : '';
  badge.hidden = !n;
}

/** A message arrived live (table.js). */
export function chatHeard(m) {
  if (state.messages.some((x) => x.id === m.id)) return;
  state.messages.push(m);
  if (state.messages.length > 200) state.messages.shift();
  drawList();
  if (m.user_id === state.userId) return;
  if (!isOpen()) {
    setUnread(state.unread + 1);
    showToast(h('strong', {}, m.name), m.to != null ? ` (whispering${m.to === state.userId ? '' : ` to ${m.to_name}`})` : '', `: ${m.text.length > 80 ? `${m.text.slice(0, 80)}…` : m.text}`);
  }
}

function messageItem(m) {
  const mine = m.user_id === state.userId;
  const whisper = m.to != null;
  const who = whisper
    ? `${mine ? 'You' : m.name} → ${m.to === state.userId ? 'you' : m.to_name}`
    : mine ? 'You' : m.name;
  return h('li', { class: `talk-msg${mine ? ' mine' : ''}${whisper ? ' whisper' : ''}${m.from_dm ? ' from-dm' : ''}` },
    h('div', { class: 'talk-meta small' }, h('strong', {}, who), whisper ? h('span', { class: 'talk-tag' }, ' whisper') : null, h('span', { class: 'muted' }, ` · ${time(m.sent_at)}`)),
    // Markdown, so [[1d20+3]] rolls and **bold** works; sanitised like everything else.
    h('div', { class: 'talk-text' }, markdownFragment(m.text)));
}

function drawList() {
  const list = $('#talk-list');
  if (!list) return;
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  list.replaceChildren(...(state.messages.length ? state.messages.map(messageItem) : [h('li', { class: 'muted small' }, 'No messages yet. Say hello, or whisper to the DM.')]));
  if (atBottom || !list.dataset.drawn) list.scrollTop = list.scrollHeight;
  list.dataset.drawn = '1';
}

function drawTo() {
  const select = $('#talk-to');
  if (!select) return;
  const dm = state.people.filter((p) => p.role === 'dm');
  const players = state.people.filter((p) => p.role !== 'dm');
  select.replaceChildren(
    h('option', { value: '' }, 'Everyone'),
    ...dm.map((p) => h('option', { value: p.id }, `Whisper to ${p.name}`)),
    ...players.map((p) => h('option', { value: p.id }, `Whisper to ${p.name}`)));
  select.value = state.people.some((p) => String(p.id) === state.to) ? state.to : '';
}

async function send(text) {
  const to = $('#talk-to').value;
  const res = await state.guarded(() => api('POST', base(), { text, ...(to && { to: Number(to) }) }));
  if (res) chatHeard(res);
}

function toggle(show = panel().hidden) {
  panel().hidden = !show;
  $('#talk-open').setAttribute('aria-expanded', String(show));
  if (show) {
    setUnread(0);
    drawList();
    const list = $('#talk-list');
    list.scrollTop = list.scrollHeight;
    if (!document.documentElement.hasAttribute('data-phone')) $('#talk-text').focus();
  }
}

export function initChat() {
  const open = $('#talk-open');
  const text = h('textarea', { id: 'talk-text', rows: 2, maxLength: 2000, placeholder: 'Message (Enter sends; Shift+Enter for a new line)', 'aria-label': 'Message' });
  const error = h('p', { class: 'error small', role: 'alert', hidden: true });
  const submit = async () => {
    const value = text.value.trim();
    if (!value) return;
    error.hidden = true;
    try {
      await send(value);
      text.value = '';
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    }
  };
  text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  });
  const to = h('select', { id: 'talk-to', 'aria-label': 'Send to', onchange: (e) => { state.to = e.target.value; } }, h('option', { value: '' }, 'Everyone'));
  const box = h('section', { id: 'talk-panel', class: 'dice-panel talk-panel', hidden: true, 'aria-label': 'Chat' },
    h('header', { class: 'dice-panel-head' }, h('h2', {}, 'Chat'), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: () => toggle(false) }, '×')),
    h('ol', { id: 'talk-list', class: 'talk-list', 'aria-live': 'polite' }),
    h('form', { class: 'talk-form', onsubmit: (e) => { e.preventDefault(); submit(); } },
      text,
      h('div', { class: 'talk-send' }, to, h('button', { type: 'submit', class: 'primary' }, 'Send')),
      error),
    h('p', { class: 'muted small' }, 'The DM sees every whisper. [[1d20+3]] in a message is a roll button.'));
  $('#app-view').append(box);
  open.setAttribute('aria-expanded', 'false');
  open.setAttribute('aria-controls', 'talk-panel');
  open.addEventListener('click', () => toggle());
  box.addEventListener('keydown', (e) => e.key === 'Escape' && (toggle(false), open.focus()));
  drawTo();
  drawList();
}
