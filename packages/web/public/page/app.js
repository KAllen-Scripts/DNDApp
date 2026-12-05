/**
 * The web page. Display only: it sends what people type to the DNDApp server
 * and shows what comes back. Players get Ask and Notes; the admin login gets
 * the admin screen (admin.js) instead. The Sheet tab is in sheet.js; the DM
 * gets Creatures (creatures.js) in its place, and Items (items.js) and
 * Merchants (merchants.js) to set up shops.
 */
import { api, stream, storage, getToken, setToken, LoggedOut } from './api.js';
import { showAdmin } from '../admin/admin.js';
import { loadSheet, initSheetActions, flush as flushSheet, placeInventory } from '../sheet/sheet.js';
import { markdownFragment } from './markdown.js';
import { CITATION_RE } from '/shared/citations.js';
import { initLook } from './look.js';
import { initDice, setDiceCampaign } from '../dice/dice.js';
import { loadMaps, initMapActions, stopMaps, openMapAt } from '../map/map.js';
import { enemiesOnMap, placeCreature, placeCreatures, placeMerchant } from '../map/dm-tools.js';
import { loadTable, stopTable, handoutsOpened } from '../campaign/table.js';
import { setRestsCampaign, initRests } from '../campaign/rests.js';
import { setRollCallsCampaign, initRollCalls } from '../campaign/roll-calls.js';
import { setGiftsCampaign, initGifts } from '../campaign/gifts.js';
import { setNextSessionCampaign, initNextSession } from '../campaign/next-session.js';
import { setCompendiumCampaign, initCompendium } from '../campaign/compendium.js';
import { setChatCampaign, initChat } from '../campaign/table-chat.js';
import { setSettingsCampaign, initSettings } from '../campaign/settings.js';
import { loadArchivist, initArchivistActions } from '../campaign/archivist.js';
import { loadSessions, initSessionActions } from '../campaign/sessions.js';
import { loadWiki } from '../wiki/wiki.js';
import { setSpace, spaceInUrl, routeFromUrl, initSpace } from '../wiki/space.js';
import { panelHooks } from '../wiki/panels.js';
import { initFind } from '../wiki/find.js';
import { markNames } from '../wiki/names.js';
import { nav as wikiNav } from '../wiki/data.js';
import { loadCreatures, initCreatureActions } from '../creatures/creatures.js';
import { loadItems, initItemActions } from '../items/items.js';
import { loadMerchants, initMerchantActions, merchantsOpened, openShop } from '../items/merchants.js';
import { loadStash, openStash } from '../items/stash.js';
import { initPhone, phoneMenu, phoneSheet } from './phone.js';
import { initBarFit } from './topbar-fit.js';
import { WINDOW_TAB, SHEET_WINDOW, windowCampaign, besidePanel, placeBeside, setSheetCampaign, initSheetPlace } from './side-panel.js';
import { $, h } from './dom.js';
import { initUsage, setUsageCampaign } from './usage.js';
import { initAbout } from './about.js';
import { initModules, setModulesCampaign } from '../campaign/modules.js';
import { setModulePages } from '../campaign/module-pages.js';
import { offerPickLogin, picking } from './pick-login.js';

const APP_NAME = 'The Party Ledger'; // the site's name (the domain is thepartyledger.fyi)
const CAMPAIGN_KEY = 'dndapp.campaign'; // last campaign chosen in this browser (pre-selected next time)

// The campaign this browser tab is in. Survives reloads, but a new visit asks again.
const TAB_CAMPAIGN_KEY = 'dndapp.tabCampaign';
const tabCampaign = {
  get() {
    try { return sessionStorage.getItem(TAB_CAMPAIGN_KEY); } catch { return null; }
  },
  set(id) {
    try { id == null ? sessionStorage.removeItem(TAB_CAMPAIGN_KEY) : sessionStorage.setItem(TAB_CAMPAIGN_KEY, String(id)); } catch { /* ignore */ }
  },
};

// ---------- state ----------

const state = {
  me: null,
  campaign: null, // { id, name, role, character_name }
  conversationId: null,
  asking: false,
};

// ---------- views ----------

function hideAll() {
  for (const id of ['#login-view', '#password-view', '#campaign-view', '#app-view', '#admin-view']) $(id).hidden = true;
}

function showLogin(message) {
  stopMaps();
  setToken(null);
  tabCampaign.set(null);
  state.me = null;
  hideAll();
  $('#login-view').hidden = false;
  document.title = APP_NAME;
  const err = $('#login-error');
  err.textContent = message ?? '';
  err.hidden = !message;
  $('#login-form [name=password]').value = '';
  $('#login-form [name=name]').focus();
  offerPickLogin($('#login-form'));
}

/** Run an action; if the login has expired, go back to the login screen. */
async function guarded(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LoggedOut) showLogin(err.message || 'Please log in again.');
    else throw err;
  }
}

async function start() {
  if (!getToken()) return showLogin();
  await guarded(async () => {
    state.me = await api('GET', '/me');
    // The server is the authority for which accounts may see adult-only theme choices.
    document.documentElement.dataset.adultModeAllowed = state.me.user.adult_mode_enabled ? 'true' : 'false';
    window.dndLook?.setAdultAllowed?.(!!state.me.user.adult_mode_enabled);
    hideAll();
    // The admin can require a new password at next login; nothing else works until it's done.
    if (state.me.user.must_change_password) return showPasswordChange({ forced: true });
    if (state.me.user.is_admin) {
      $('#admin-view').hidden = false;
      return showAdmin({ me: state.me.user, guarded });
    }
    const campaigns = state.me.campaigns;
    // A popped-out window is for the campaign it was opened from.
    const current = campaigns.find((c) => String(c.id) === ((WINDOW_TAB && windowCampaign()) || tabCampaign.get()));
    if (current) return enterCampaign(current);
    if (campaigns.length === 1) return enterCampaign(campaigns[0]);
    showCampaignPicker();
  });
}

// ---------- the account menu in the top bar ----------

/**
 * The top bar's account button opens a small menu under it (campaign
 * settings, Look, change password, log out), so the bar fits on one row.
 * On a phone the menu's buttons sit in the ☰ sheet with the rest (styles/phone.css).
 */
function initAccountMenu() {
  const button = $('#account-menu-open');
  const list = $('#account-menu');
  const setOpen = (open) => {
    list.classList.toggle('open', open);
    button.setAttribute('aria-expanded', String(open));
  };
  button.addEventListener('click', () => setOpen(!list.classList.contains('open')));
  // Choosing something closes it (the button's own handler runs first).
  list.addEventListener('click', (e) => { if (e.target.closest('button')) setOpen(false); });
  // So does a click anywhere else, or Escape.
  document.addEventListener('click', (e) => { if (!e.target.closest?.('.account-menu')) setOpen(false); });
  list.parentElement.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && list.classList.contains('open')) { e.stopPropagation(); setOpen(false); button.focus(); }
  });
}

// ---------- changing your own password ----------

function showPasswordChange({ forced }) {
  hideAll();
  $('#password-view').hidden = false;
  const form = $('#password-form');
  form.reset();
  form.username.value = state.me.user.name;
  $('#password-error').hidden = true;
  $('#password-reason').textContent = forced
    ? `Hi ${state.me.user.name}. Before you continue, please replace the password you were given with one of your own.`
    : 'Your other devices will be logged out. This one stays logged in.';
  $('#password-cancel').hidden = forced;
  form.current.focus();
}

$('#password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const error = (text) => {
    $('#password-error').textContent = text;
    $('#password-error').hidden = false;
  };
  $('#password-error').hidden = true;
  if (form.next.value !== form.again.value) return error("The new passwords don't match.");
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  try {
    await guarded(() => api('POST', '/account/password', { current_password: form.current.value, new_password: form.next.value }));
    form.reset();
    await start();
  } catch (err) {
    error(err.message);
  } finally {
    button.disabled = false;
  }
});

$('#password-cancel').addEventListener('click', () => start());
for (const button of document.querySelectorAll('.change-password')) {
  button.addEventListener('click', () => showPasswordChange({ forced: false }));
}

const describe = (c) => (c.role === 'dm' ? 'DM' : c.character_name ? `playing ${c.character_name}` : 'player');

/** After logging in: choose which campaign to be in (skipped when there's only one). */
function showCampaignPicker() {
  hideAll();
  tabCampaign.set(null);
  $('#campaign-view').hidden = false;
  const campaigns = state.me.campaigns;
  $('#campaign-hello').textContent = `Hi ${state.me.user.name}`;
  $('#campaign-form').hidden = !campaigns.length;
  $('#no-campaigns').hidden = !!campaigns.length;
  const select = $('#campaign-pick');
  select.replaceChildren(...campaigns.map((c) => new Option(`${c.name} (${describe(c)})`, c.id)));
  const last = campaigns.find((c) => String(c.id) === storage.get(CAMPAIGN_KEY));
  if (last) select.value = last.id;
  select.focus();
}

$('#campaign-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const campaign = state.me.campaigns.find((c) => String(c.id) === $('#campaign-pick').value);
  if (campaign) guarded(() => enterCampaign(campaign));
});

// Beside the campaign's name, and in the account menu (on a phone, the ☰ sheet).
for (const button of document.querySelectorAll('.switch-campaign')) {
  button.addEventListener('click', async () => {
    await flushSheet();
    stopMaps();
    showCampaignPicker();
  });
}

/** Everything on the Ask and Notes tabs belongs to this campaign. */
async function enterCampaign(campaign) {
  hideAll();
  $('#app-view').hidden = false;
  state.campaign = campaign;
  storage.set(CAMPAIGN_KEY, String(campaign.id));
  tabCampaign.set(campaign.id);
  $('#campaign-name').textContent = campaign.name;
  $('#campaign-name').title = campaign.name;
  $('#character').textContent = describe(campaign);
  for (const button of document.querySelectorAll('.switch-campaign')) button.hidden = state.me.campaigns.length < 2;
  $('#account-name').textContent = state.me.user.name;
  if (!WINDOW_TAB) document.title = `${campaign.name} · ${APP_NAME}`;
  newConversation();
  const isDm = campaign.role === 'dm';
  // The Archivist tab is the DM's; a player who was on it goes back to the first tab.
  $('[data-tab=archivist]').hidden = !isDm;
  // ...and Sessions, to upload this campaign's transcripts.
  $('[data-tab=sessions]').hidden = !isDm;
  // Everyone gets the Wiki: a player reads their own version of it, filtered on the server.
  $('[data-tab=wiki]').hidden = false;
  // The DM gets the Bestiary (creatures and people to put on maps) instead of a character sheet.
  $('[data-tab=sheet]').hidden = isDm;
  $('[data-tab=inventory]').hidden = isDm;
  $('[data-tab=creatures]').hidden = !isDm;
  // Items and Merchants (to set up shops players buy from) are in the DM's wiki (wiki/panels.js), not tabs.
  $('#map-sheet-window').hidden = isDm;
  // A tab this person doesn't have (now) goes to Creatures for the DM's sheet, else the first tab.
  const here = $(`[data-tab="${currentTab}"]`);
  if (isDm && (currentTab === 'sheet' || currentTab === 'inventory')) showTab('creatures');
  else showTab(here.hidden || here.classList.contains('user-hidden') ? firstTab() : currentTab);
  setSheetCampaign(campaign.id);
  setRestsCampaign({ campaignId: campaign.id, guarded, isDm, userId: state.me.user.id });
  setRollCallsCampaign({ campaignId: campaign.id, guarded, isDm, userId: state.me.user.id });
  setGiftsCampaign({ campaignId: campaign.id, guarded, isDm });
  setSettingsCampaign({ campaignId: campaign.id, guarded, isDm, settings: campaign.settings });
  setNextSessionCampaign({ campaignId: campaign.id, guarded, isDm, userId: state.me.user.id });
  setCompendiumCampaign({ campaignId: campaign.id, guarded });
  setChatCampaign({ campaignId: campaign.id, guarded, userId: state.me.user.id, isDm });
  setUsageCampaign({ campaignId: campaign.id, isDm, guarded });
  setModulesCampaign({ campaignId: campaign.id, isDm, guarded });
  setModulePages({ campaignId: campaign.id, userId: state.me.user.id, isDm, guarded });
  if (SHEET_WINDOW && isDm) {
    // A sheet window left open from before someone became the DM: there's no sheet to show.
    $('#tab-sheet').hidden = false;
    $('#sheet').replaceChildren(h('p', { class: 'muted' }, 'The DM has the Bestiary instead of a character sheet. Close this window.'));
    $('.sheet-bar').hidden = true;
    return;
  }
  if (SHEET_WINDOW) {
    // The popped-out sheet: only the sheet, and dice to roll from it.
    document.title = `${campaign.character_name || 'Sheet'} · ${campaign.name}`;
    showTab('sheet');
    await Promise.all([
      setDiceCampaign({ campaignId: campaign.id, guarded, roller: state.me.dice?.roller, isDm, userId: state.me.user.id }),
      loadSheet({ campaignId: campaign.id, userId: state.me.user.id, guarded }),
    ]);
    return;
  }
  if (WINDOW_TAB) {
    // Any other popped-out page: only that tab, loaded as in the main window.
    const tab = $(`[data-tab="${WINDOW_TAB}"]`);
    document.title = `${tab.querySelector('[data-label]').dataset.label} · ${campaign.name}`;
    if (tab.hidden) {
      // A window left open from before this person's role changed: the page isn't theirs now.
      for (const t of document.querySelectorAll('[data-tab]')) $(`#tab-${t.dataset.tab}`).hidden = true;
      $(`#tab-${WINDOW_TAB}`).hidden = false;
      $(`#tab-${WINDOW_TAB}`).replaceChildren(h('p', { class: 'muted' }, "This page isn't yours in this campaign. Close this window."));
      return;
    }
    showTab(WINDOW_TAB);
    if (WINDOW_TAB === 'handouts') handoutsOpened();
  }
  await Promise.all([
    setDiceCampaign({ campaignId: campaign.id, guarded, roller: state.me.dice?.roller, isDm, userId: state.me.user.id }),
    loadConversations(),
    loadNotes(),
    isDm ? null : loadSheet({ campaignId: campaign.id, userId: state.me.user.id, guarded }),
    loadMaps({ campaignId: campaign.id, userId: state.me.user.id, guarded }),
    loadTable({ campaignId: campaign.id, guarded }),
    isDm ? loadArchivist({ campaignId: campaign.id, guarded }) : null,
    isDm ? loadSessions({ campaign, guarded }) : null,
    loadWiki({ campaignId: campaign.id, guarded, isDm, userId: state.me.user.id }),
    isDm ? loadCreatures({ campaignId: campaign.id, guarded }) : null,
    isDm ? loadItems({ campaignId: campaign.id, guarded }) : null,
    loadMerchants({ campaignId: campaign.id, guarded, isDm }),
    loadStash({ campaignId: campaign.id, guarded, isDm }),
  ]);
  // Reloaded in the wiki's space (or a popped-out wiki): back to the page the address names.
  if (spaceInUrl() || WINDOW_TAB === 'wiki') {
    if (!WINDOW_TAB) showTab('wiki', { push: false });
    await routeFromUrl();
  }
}

const base = () => `/campaigns/${state.campaign.id}`;

// ---------- login / logout ----------

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const { token } = picking(form)
      ? await api('POST', '/login/pick', { name: form.pick.value })
      : await api('POST', '/login', { name: form.name.value, password: form.password.value });
    setToken(token);
    form.password.value = '';
    $('#login-error').hidden = true;
    await start();
  } catch (err) {
    $('#login-error').textContent = err.message;
    $('#login-error').hidden = false;
  } finally {
    button.disabled = false;
  }
});

for (const button of document.querySelectorAll('.logout')) {
  button.addEventListener('click', async () => {
    await flushSheet().catch(() => {});
    stopMaps();
    stopTable();
    await api('POST', '/logout').catch(() => {});
    showLogin();
  });
}

// ---------- tabs ----------

// The tab to open on: chosen under Look (page/look-boot.js), Ask unless changed.
// An address in the wiki's space (a reload, a link) opens there.
let currentTab = spaceInUrl() && !WINDOW_TAB ? 'wiki' : window.dndLook.get().startTab;

// The table's tab to go back to from the wiki's space.
let tableTab = currentTab === 'wiki' ? 'ask' : currentTab;

/**
 * Show a tab. On the map, another panel can be beside it too (page/side-panel.js).
 * The Wiki is a space of its own (wiki/space.js): `push` puts going in or out
 * of it in the browser's history, so Back returns (not when Back brought us here).
 */
function showTab(name, { push = true } = {}) {
  currentTab = name;
  if (name !== 'wiki') tableTab = name;
  setSpace(name === 'wiki' ? 'wiki' : 'table', { push: push && !WINDOW_TAB });
  const beside = name === 'map' ? besidePanel() : null; // never a tab this person doesn't have (page/side-panel.js)
  for (const t of document.querySelectorAll('[data-tab]')) {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on));
    $(`#tab-${t.dataset.tab}`).hidden = !(on || t.dataset.tab === beside);
  }
  placeBeside(beside);
  // The Inventory's form and list show in the page's Inventory tab or in the sheet's own Inventory tab (sheet/sheet.js).
  if (name === 'inventory') placeInventory($('#tab-inventory'));
  else if (name === 'sheet' || beside === 'sheet') placeInventory($('#sheet .sh-inventory'));
  if (beside === 'handouts') handoutsOpened();
  // The sheet and maps need more room than Ask and Notes.
  $('#app-view').classList.toggle('wide', name === 'sheet' || name === 'inventory' || name === 'map' || name === 'creatures' || name === 'wiki');
  // Campaign modules' page scripts hear it (campaign/module-pages.js).
  document.dispatchEvent(new CustomEvent('dndtab', { detail: { tab: name } }));
}

/** The first tab along the bar that's shown (tabs can be reordered and hidden under Look). */
const firstTab = () => [...document.querySelectorAll('[data-tab]')].find((t) => !t.hidden && !t.classList.contains('user-hidden'))?.dataset.tab ?? 'ask';

// Changing the look can hide the tab you're on, or change what goes beside the map.
window.addEventListener('dndlook', () => {
  if (WINDOW_TAB) return;
  showTab($(`[data-tab="${currentTab}"]`).classList.contains('user-hidden') ? firstTab() : currentTab);
});

for (const tab of document.querySelectorAll('[data-tab]')) {
  tab.addEventListener('click', () => {
    showTab(tab.dataset.tab);
    // Straight into the text box, except on a phone, where that would pop the keyboard up over the page.
    const typing = tab.dataset.tab === 'ask' || tab.dataset.tab === 'notes';
    if (typing && !document.documentElement.hasAttribute('data-phone')) $(`#tab-${tab.dataset.tab} textarea`)?.focus();
    if (tab.dataset.tab === 'handouts') handoutsOpened();
  });
}

// ---------- answers: text, citations, evidence ----------

const citationKey = (num, from, to) => `S${num}${from ? ` ${from}${to ? `-${to}` : ''}` : ''}`;

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Citations in text -> buttons that jump to the evidence (plain labels when there's no evidence for them). */
function linkCitations(root, sources) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('code, pre') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const texts = [];
  while (walker.nextNode()) if (walker.currentNode.data.search(CITATION_RE) >= 0) texts.push(walker.currentNode);
  for (const node of texts) {
    const html = escapeHtml(node.data).replace(CITATION_RE, (match, num, from, to) => {
      const key = citationKey(num, from, to);
      const label = escapeHtml(match.slice(1, -1));
      return sources.has(key)
        ? `<button type="button" class="cite" data-source="${escapeHtml(key)}">${label}</button>`
        : `<span class="cite static">${label}</span>`;
    });
    const t = document.createElement('template');
    t.innerHTML = html;
    node.replaceWith(t.content);
  }
}

/** Answer text (markdown and/or HTML) -> sanitised HTML, with citations as buttons. */
function renderAnswer(text, evidence = []) {
  const root = markdownFragment(text);
  // Wide tables scroll inside the answer rather than stretching the page.
  for (const table of root.querySelectorAll('table')) {
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    table.replaceWith(wrap);
    wrap.append(table);
  }
  linkCitations(root, new Set(evidence.map((e) => e.source)));
  const box = document.createElement('div');
  box.append(root);
  return box.innerHTML;
}

function renderEvidence(evidence) {
  if (!evidence?.length) return null;
  const box = document.createElement('div');
  box.className = 'evidence';
  box.innerHTML = '<h3>From the sessions</h3>';
  for (const e of evidence) {
    const fig = document.createElement('figure');
    fig.dataset.source = e.source;
    const cap = document.createElement('figcaption');
    cap.textContent = e.source.replace(/^S(\d+)/, 'Session $1');
    const pre = document.createElement('pre');
    pre.textContent = e.excerpt;
    fig.append(cap, pre);
    box.append(fig);
  }
  return box;
}

$('#thread').addEventListener('click', (e) => {
  const cite = e.target.closest('button.cite');
  if (!cite) return;
  const fig = [...cite.closest('.a').querySelectorAll('.evidence figure')].find((f) => f.dataset.source === cite.dataset.source);
  if (!fig) return;
  fig.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  fig.classList.add('flash');
  setTimeout(() => fig.classList.remove('flash'), 1200);
});

function addTurn(question, answer = '', evidence = []) {
  $('#thread .empty')?.remove();
  const q = document.createElement('div');
  q.className = 'q';
  q.textContent = question;
  const a = document.createElement('div');
  a.className = 'a';
  const body = document.createElement('div');
  body.innerHTML = renderAnswer(answer, evidence);
  markNames(body);
  a.append(body);
  const ev = renderEvidence(evidence);
  if (ev) a.append(ev);
  $('#thread').append(q, a);
  return { a, body };
}

// ---------- asking ----------

// ---------- chats: list, open, pin, rename, delete ----------

const ICONS = {
  pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 3.5 20.5 9.5 17 11l-3.5 3.5.5 4-1.5 1.5-4-4-4.5 4.5L3.5 20l4.5-4.5-4-4L5.5 10l4 .5L13 7z" fill="currentColor"/></svg>',
  unpin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 3.5 20.5 9.5 17 11l-3.5 3.5.5 4-1.5 1.5-4-4-4.5 4.5L3.5 20l4.5-4.5-4-4L5.5 10l4 .5L13 7z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  rename: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const EMPTY_THREAD = '<p class="empty muted">Ask anything about the campaign, or about D&amp;D in general. Campaign answers only use what your character knows, with links back to the session.</p>';

const chats = { list: [] };
const currentChat = () => chats.list.find((c) => c.id === state.conversationId);
const chatName = (c) => c.title || 'Untitled chat';

const chatDate = (c) => {
  const d = new Date(`${(c.updated_at ?? c.created_at).replace(' ', 'T')}Z`);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (now - d < 6 * 86400000) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

/** The chat list is a drawer in some layouts (a sidebar on wide screens in others; CSS decides). */
function setChatsOpen(open) {
  $('#tab-ask').classList.toggle('chats-open', open);
  $('#chats-toggle').setAttribute('aria-expanded', String(open));
  if (open) $('#chat-filter').focus();
}
$('#chats-toggle').addEventListener('click', () => setChatsOpen(!$('#tab-ask').classList.contains('chats-open')));
$('.chats-close').addEventListener('click', () => setChatsOpen(false));
$('.chats-scrim').addEventListener('click', () => setChatsOpen(false));
$('#chats').addEventListener('keydown', (e) => e.key === 'Escape' && setChatsOpen(false));

function iconButton(button, icon, label) {
  button.innerHTML = ICONS[icon];
  button.title = label;
  button.setAttribute('aria-label', label);
}

/** The header above the thread: the open chat's title and its pin / rename / delete buttons. */
function drawChatHead() {
  const c = currentChat();
  $('#chat-title').textContent = c ? chatName(c) : 'New chat';
  for (const id of ['#chat-pin', '#chat-rename', '#chat-delete']) $(id).hidden = !c;
  if (!c) return;
  iconButton($('#chat-pin'), c.pinned ? 'pin' : 'unpin', c.pinned ? 'Unpin this chat' : 'Pin this chat to the top');
  $('#chat-pin').setAttribute('aria-pressed', String(c.pinned));
  iconButton($('#chat-rename'), 'rename', 'Rename this chat');
  iconButton($('#chat-delete'), 'trash', 'Delete this chat');
}

function drawChatList() {
  const filter = $('#chat-filter').value.trim().toLowerCase();
  const shown = chats.list.filter((c) => !filter || chatName(c).toLowerCase().includes(filter));
  const box = $('#chat-list');
  const none = (text) => {
    const p = document.createElement('p');
    p.className = 'muted small chat-none';
    p.textContent = text;
    box.replaceChildren(p);
  };
  if (!chats.list.length) return none('No chats yet. Ask something and it will appear here.');
  if (!shown.length) return none('No chats match.');
  const group = (label, items) => {
    if (!items.length) return [];
    const h = document.createElement('h3');
    h.textContent = label;
    return [h, ...items.map(chatRow)];
  };
  box.replaceChildren(...group('Pinned', shown.filter((c) => c.pinned)), ...group('Recent', shown.filter((c) => !c.pinned)));
}

function chatRow(c) {
  const row = document.createElement('div');
  row.className = 'chat-row';
  row.classList.toggle('current', c.id === state.conversationId);
  row.classList.toggle('pinned', c.pinned);
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'chat-open';
  if (c.id === state.conversationId) open.setAttribute('aria-current', 'true');
  const title = document.createElement('span');
  title.className = 'chat-name';
  title.textContent = chatName(c);
  const when = document.createElement('span');
  when.className = 'chat-when';
  when.textContent = chatDate(c);
  open.append(title, when);
  open.addEventListener('click', () => openChat(c.id));
  const pin = document.createElement('button');
  pin.type = 'button';
  pin.className = 'icon-btn chat-pin';
  iconButton(pin, c.pinned ? 'pin' : 'unpin', `${c.pinned ? 'Unpin' : 'Pin to the top'}: ${chatName(c)}`);
  pin.addEventListener('click', () => togglePin(c));
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'icon-btn chat-del danger';
  iconButton(del, 'trash', `Delete: ${chatName(c)}`);
  del.addEventListener('click', () => deleteChat(c));
  row.append(open, pin, del);
  return row;
}

$('#chat-filter').addEventListener('input', drawChatList);

function newConversation() {
  state.conversationId = null;
  $('#thread').innerHTML = EMPTY_THREAD;
  drawChatHead();
  drawChatList();
  setChatsOpen(false);
}

async function loadConversations() {
  chats.list = await api('GET', `${base()}/conversations`);
  drawChatHead();
  drawChatList();
}

for (const b of document.querySelectorAll('.new-chat')) {
  b.addEventListener('click', () => {
    if (state.asking) return;
    newConversation();
    $('#ask-form textarea').focus();
  });
}

function openChat(id) {
  if (state.asking) return;
  return guarded(async () => {
    const conv = await api('GET', `${base()}/conversations/${id}`);
    state.conversationId = conv.id;
    $('#thread').replaceChildren();
    for (const t of conv.turns) addTurn(t.question, t.answer ?? '', t.evidence);
    if (!conv.turns.length) $('#thread').innerHTML = EMPTY_THREAD;
    $('#thread').scrollTop = $('#thread').scrollHeight;
    drawChatHead();
    drawChatList();
    setChatsOpen(false);
  }).catch((err) => alert(`Couldn't open that chat: ${err.message}`));
}

const changeChat = (c, body, what) =>
  guarded(async () => {
    await api('PATCH', `${base()}/conversations/${c.id}`, body);
    await loadConversations();
  }).catch((err) => alert(`Couldn't ${what}: ${err.message}`));

const togglePin = (c) => changeChat(c, { pinned: !c.pinned }, c.pinned ? 'unpin it' : 'pin it');

function renameChat(c) {
  const title = prompt('Name this chat:', c.title ?? '')?.trim();
  if (title && title !== c.title) return changeChat(c, { title: title.slice(0, 80) }, 'rename it');
}

async function deleteChat(c) {
  if (state.asking && c.id === state.conversationId) return;
  if (!confirm(`Delete "${chatName(c)}"?\n\nIts questions and answers are erased for good.`)) return;
  await guarded(async () => {
    await api('DELETE', `${base()}/conversations/${c.id}`);
    if (c.id === state.conversationId) newConversation();
    await loadConversations();
  }).catch((err) => alert(`Couldn't delete it: ${err.message}`));
}

$('#chat-pin').addEventListener('click', () => currentChat() && togglePin(currentChat()));
$('#chat-rename').addEventListener('click', () => currentChat() && renameChat(currentChat()));
$('#chat-delete').addEventListener('click', () => currentChat() && deleteChat(currentChat()));

const TOOL_LABELS = {
  search_kb: 'Checking the campaign records',
  list_records: 'Checking the campaign records',
  get_records: 'Reading the campaign records',
  list_sessions: 'Looking at the session list',
  search_transcript: 'Searching the session transcripts',
  read_transcript: 'Reading a session transcript',
  search_my_notes: 'Searching your notes',
  search_books: 'Searching the rulebooks',
  read_book: 'Reading the rulebook',
  book_contents: 'Checking the rulebook contents',
};

$('#ask-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (state.asking) return;
  const field = e.target.question;
  const question = field.value.trim();
  if (!question) return;
  field.value = '';
  ask(question);
});

$('#ask-form textarea').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    e.target.form.requestSubmit();
  }
});

/**
 * Under a quick answer (a general D&D lookup, answered fast from what the AI
 * knows) or one the faster model wrote from the records it was given: a
 * button to ask again the thorough way, with the books, the records and the
 * main model.
 */
function quickNote(question, path) {
  const button = h('button', { type: 'button', class: 'link small' }, 'Look it up properly');
  const note = h('p', { class: 'muted small answer-quick' }, path === 'quick' ? 'Quick answer. ' : 'Quick answer from the records. ', button);
  button.addEventListener('click', () => {
    if (state.asking) return;
    note.remove();
    ask(question, 'thorough');
  });
  return note;
}

/** @param {'auto' | 'thorough'} [mode]  thorough: the asker pressed "Look it up properly" */
async function ask(question, mode = 'auto') {
  state.asking = true;
  const button = $('#ask-form button');
  button.disabled = true;
  const { a, body } = addTurn(question);
  const status = document.createElement('p');
  status.className = 'status';
  status.textContent = 'Thinking…';
  body.replaceChildren(status);
  const thread = $('#thread');
  thread.scrollTop = thread.scrollHeight;

  let text = '';
  const show = () => {
    body.innerHTML = renderAnswer(text);
    thread.scrollTop = thread.scrollHeight;
  };
  try {
    await guarded(() =>
      stream(`${base()}/ask`, { question, ...(mode !== 'auto' && { mode }), ...(state.conversationId && { conversationId: state.conversationId }) }, (event, data) => {
        if (event === 'conversation') state.conversationId = data.conversationId;
        else if (event === 'turn') {
          // A new model turn: text so far was thinking aloud, so replace it.
          text = '';
          if (data.turn > 0) body.replaceChildren(status);
        } else if (event === 'tool') {
          status.textContent = `${TOOL_LABELS[data.name] ?? 'Looking things up'}…`;
          if (!text) body.replaceChildren(status);
        } else if (event === 'text') {
          text += data.delta;
          show();
        } else if (event === 'done') {
          body.innerHTML = renderAnswer(data.answer, data.evidence);
          markNames(body);
          const ev = renderEvidence(data.evidence);
          if (ev) a.append(ev);
          if (data.path === 'quick' || data.fast) a.append(quickNote(question, data.path));
        } else if (event === 'error') {
          throw new Error(data.error);
        }
      }),
    );
    await guarded(loadConversations);
  } catch (err) {
    const p = document.createElement('p');
    p.className = 'error';
    p.textContent = `Sorry, something went wrong: ${err.message}`;
    body.replaceChildren(p);
  } finally {
    state.asking = false;
    button.disabled = false;
  }
}

// ---------- notes ----------

const formatDate = (d) =>
  new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

async function loadNotes() {
  const [notes, sessions] = await Promise.all([api('GET', `${base()}/notes`), api('GET', `${base()}/sessions`).catch(() => [])]);
  const played = new Set(sessions.map((s) => s.played_on));
  const byDate = new Map();
  for (const n of [...notes].sort((x, y) => y.written_at.localeCompare(x.written_at))) {
    if (!byDate.has(n.session_date)) byDate.set(n.session_date, []);
    byDate.get(n.session_date).push(n);
  }
  const box = $('#notes');
  if (!notes.length) {
    box.innerHTML = '<p class="muted">No notes yet. Anything you write here is private to you, and helps the AI remember what your character knows.</p>';
    return;
  }
  box.replaceChildren(
    ...[...byDate].map(([date, list]) => {
      const section = h('section', {}, h('h2', {}, formatDate(date)));
      for (const n of list) section.append(noteCard(n));
      if (!played.has(date)) section.append(fromNotes(date));
      return section;
    }),
  );
}

/**
 * A day with notes but no session (nobody recorded it, or the DM hasn't uploaded it yet): send the notes to
 * the archivist, who builds the session from everyone's notes and the map events of that day.
 */
function fromNotes(date) {
  const said = h('span', { class: 'muted small', role: 'status' });
  const button = h('button', {
    type: 'button',
    class: 'ghost small notes-build',
    title: 'For a game nobody recorded. A transcript uploaded later reads the session again.',
    onclick: async () => {
      button.disabled = true;
      try {
        const res = await guarded(() => api('POST', `${base()}/sessions/from-notes`, { played_on: date }));
        if (res) said.textContent = ` Session ${res.session.number}: the archivist is reading the notes from that day.`;
      } catch (err) {
        said.textContent = ` ${err.message}`;
        button.disabled = false;
      }
    },
  }, 'Send my notes to the archivist');
  return h('p', { class: 'notes-from' }, button, said);
}

/** One of your notes, with Edit and Delete. Editing swaps the text for a box in place. */
function noteCard(n) {
  const div = h('div', { class: 'note card', 'data-id': n.id });
  const time = h('time', { datetime: n.written_at }, new Date(n.written_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));
  const show = () => div.replaceChildren(
    h('div', { class: 'note-head' }, time, n.edited_at ? h('span', { class: 'muted note-edited', title: `Edited ${new Date(n.edited_at).toLocaleString()}` }, '(edited)') : null),
    h('div', { class: 'note-text' }, n.text),
    h('span', { class: 'note-actions' },
      h('button', { type: 'button', class: 'link small', onclick: edit }, 'Edit'),
      h('button', { type: 'button', class: 'link small danger', onclick: remove }, 'Delete')),
  );
  const edit = () => {
    const box = h('textarea', { rows: 3, maxLength: 10000, 'aria-label': 'Edit your note' });
    box.value = n.text;
    const save = async () => {
      const text = box.value.trim();
      if (!text || text === n.text) return show();
      try {
        const saved = await guarded(() => api('PATCH', `${base()}/notes/${n.id}`, { text }));
        if (saved) Object.assign(n, saved);
        show();
      } catch (err) {
        alert(`Couldn't save your note: ${err.message}`);
      }
    };
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
      if (e.key === 'Escape') show();
    });
    div.replaceChildren(time, box, h('div', { class: 'composer-row' },
      h('button', { type: 'button', class: 'ghost', onclick: show }, 'Cancel'),
      h('button', { type: 'button', class: 'primary', onclick: save }, 'Save')));
    box.focus();
  };
  const remove = async () => {
    if (!confirm('Delete this note?')) return;
    try {
      await guarded(() => api('DELETE', `${base()}/notes/${n.id}`));
      await loadNotes();
    } catch (err) {
      alert(`Couldn't delete your note: ${err.message}`);
    }
  };
  show();
  return div;
}

$('#note-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target;
  const text = form.text.value.trim();
  if (!text) return;
  const button = form.querySelector('button');
  button.disabled = true;
  guarded(async () => {
    await api('POST', `${base()}/notes`, { text });
    form.text.value = '';
    await loadNotes();
  })
    .catch((err) => alert(`Couldn't save your note: ${err.message}`))
    .finally(() => {
      button.disabled = false;
      form.text.focus();
    });
});

$('#note-form textarea').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    e.target.form.requestSubmit();
  }
});

initPhone();
initAccountMenu();
initBarFit($('#app-view > .topbar'));
phoneMenu($('#admin-view > .topbar'), { label: 'Look, change password, log out', keep: '.who' });
phoneMenu($('.chat-actions'), { label: 'This chat: pin, rename, delete, new chat' });
initSheetActions();
phoneMenu($('.sheet-bar'), { label: 'Sheet: review, upload, download, print, pop out', keep: '#sheet-status, .sheet-modes' });
phoneMenu($('#gear-add'), { label: 'More ways to add', keep: '#gear-kind, #gear-name, #dl-gear, button[type=submit], #gear-status' });
initSheetPlace({ onChange: () => showTab(currentTab), currentTab: () => currentTab });
panelHooks.opened = (name) => { if (name === 'merchants') merchantsOpened(); };
initSpace({ table: WINDOW_TAB ? null : () => showTab(tableTab), enter: () => { if (currentTab !== 'wiki') showTab('wiki'); } });
// The wiki's On the map box opens a map on the Map tab, at the place.
wikiNav.showMap = WINDOW_TAB ? null : (id, at) => { showTab('map'); return openMapAt(id, at); };
wikiNav.openShop = WINDOW_TAB ? null : openShop;
initFind();
// Back and Forward in and out of the wiki's space, and between its pages.
window.addEventListener('popstate', async () => {
  if (WINDOW_TAB && WINDOW_TAB !== 'wiki') return;
  if (!spaceInUrl() && !WINDOW_TAB) {
    if (currentTab === 'wiki') showTab(tableTab, { push: false });
    return;
  }
  if ($('[data-tab=wiki]').hidden) return;
  if (currentTab !== 'wiki') showTab('wiki', { push: false });
  await guarded(routeFromUrl).catch(() => {});
});
showTab(currentTab);
initMapActions();
phoneSheet($('#map-main-bar'), $('#map-more')); // on a phone, ⋯ opens all the map's tools from the bottom
initArchivistActions();
initSessionActions();
initCreatureActions({ place: placeCreature, placeMany: placeCreatures, enemiesOnMap });
initItemActions();
initMerchantActions({ place: placeMerchant });
for (const id of ['#stash-open', '#stash-open-dm']) $(id)?.addEventListener('click', () => openStash());
// The DM's lists: Find and New stay in the row on a phone; the rest go in ⋯.
phoneMenu($('#tab-creatures > .creatures-bar'), { label: 'More: find a creature online', keep: 'input, .primary, .bestiary-switch, [role=status]' });
phoneMenu($('#tab-items > .creatures-bar'), { label: 'More: look up, find online', keep: 'input, .primary, [role=status]' });
initDice();
initRests();
initRollCalls();
initGifts();
initNextSession();
initCompendium();
initChat();
initSettings();
initUsage();
initAbout();
initModules();
initLook();
start().catch((err) => showLogin(err.message));
