/** The 3D button on the map bar. The 3D view itself (view.js, with three.js and map3d) is only loaded when someone presses it. */
import { $ } from '../../page/dom.js';
import { eyesOf, has3d } from '/shared/map-3d.js';
import { report, state } from '../state.js';
import { viewer } from '../view-as.js';

/** Players see 3D through a token of theirs; the DM flies. */
export const canOpen3d = (map = state.current) => has3d(map) && (state.canEdit || !!eyesOf(map, viewer()));

const isOpen = () => $('#tab-map').classList.contains('in-3d');

export function renderOpen3d() {
  const button = $('#map-3d-open');
  button.hidden = !canOpen3d() && !isOpen();
  button.setAttribute('aria-pressed', String(isOpen()));
}

export function initOpen3d() {
  $('#map-3d-open').addEventListener('click', async () => {
    try {
      const view = await import('./view.js');
      if (isOpen()) view.leave();
      else await view.enter();
    } catch (err) {
      report(err);
    }
  });
}
