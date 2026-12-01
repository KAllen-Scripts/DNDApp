/**
 * View as a player (the DM): the map on screen exactly as one player gets it from the server
 * (their fog, the tokens and doors they can see, the places revealed to them), drawn the way
 * their page draws it. Look only: the DM's tools are hidden until they go back to their own view.
 */
import { api } from '../page/api.js';
import { $, h } from '../page/dom.js';
import { base, report, state } from './state.js';

let render = () => {};
let fetching = null; // the map id being fetched as the player, so updates don't pile up
let again = false;

/** Who the page draws the fog and darkvision for: the player being viewed as, else this person. */
export const viewer = () => state.viewAs?.id ?? state.userId;

const playerName = (p) => p.character_name || p.name;

/** The View as picker in the DM's bar (filled from the players GET /maps gave). */
export function renderViewAs() {
  const select = $('#map-view-as');
  if (!select) return;
  const players = state.players ?? [];
  select.hidden = !state.dmView || !players.length;
  select.replaceChildren(
    h('option', { value: '' }, 'View as…'),
    ...players.map((p) => h('option', { value: String(p.id) }, playerName(p))),
  );
  select.value = state.viewAs ? String(state.viewAs.id) : '';
  const bar = $('#map-view-as-bar');
  bar.hidden = !state.viewAs;
  if (state.viewAs) {
    bar.querySelector('.map-view-as-who').textContent = `Seeing this map as ${playerName(state.viewAs)} sees it. Only you see this; nothing you do here changes the map.`;
  }
}

/** Start (a player's id) or stop (null) viewing as a player. */
export async function setViewAs(id) {
  const player = id == null ? null : (state.players ?? []).find((p) => p.id === id) ?? null;
  state.viewAs = player;
  // Their page: no DM tools, no editing, and only what the server sends them.
  state.canEdit = !player && state.dmView;
  if (player) {
    state.editing = false;
    state.fogMode = null;
    state.wallMode = null;
    state.selected = null;
  }
  $('#tab-map').classList.toggle('can-edit', state.canEdit);
  $('#tab-map').classList.toggle('viewing-as', !!player);
  renderViewAs();
  const id_ = state.current?.id;
  if (!id_) return render();
  if (!player) {
    state.current = state.maps.find((m) => m.id === id_) ?? null;
    return render();
  }
  await refreshViewAs(id_);
}

/** The map as the player gets it, put on screen (or a note that it isn't shown to them). */
export async function refreshViewAs(mapId = state.current?.id) {
  if (!state.viewAs || !mapId) return;
  if (fetching === mapId) {
    again = true;
    return;
  }
  fetching = mapId;
  try {
    const as = state.viewAs.id;
    const map = await state.guarded(() => api('GET', `${base()}/${mapId}?as=${as}`));
    if (!map || state.viewAs?.id !== as) return;
    if (map.not_shown) {
      state.current = null;
      render();
      const empty = $('#map-empty');
      empty.hidden = false;
      empty.textContent = `${playerName(state.viewAs)} isn't shown this map. Pick another, or go back to your own view.`;
      state.notShown = mapId;
      return;
    }
    state.notShown = null;
    state.current = map;
    render();
  } catch (err) {
    report(err);
  } finally {
    fetching = null;
    if (again) {
      again = false;
      refreshViewAs();
    }
  }
}

/** Wire the picker and the bar's Back button; `draw` re-renders the map. */
export function initViewAs(draw) {
  render = draw;
  $('#map-view-as')?.addEventListener('change', (e) => setViewAs(e.target.value ? Number(e.target.value) : null).catch(report));
  $('#map-view-as-stop')?.addEventListener('click', () => setViewAs(null).catch(report));
}
