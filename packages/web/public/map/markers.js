/**
 * The map's markers: what's set up on it (walls, obstacles, the reach of
 * lights, roads, difficult terrain, heights, roofs, stairs) drawn as lines,
 * rings and hatching. They show while the DM sets the map up (Edit map). In
 * play the map shows only what they do (light, shadow, roofs: lighting.js),
 * so it doesn't look painted on (owner, 2026-11-28: "we can see the height and
 * light markers like they're painted on! Immersion killer"), and anyone can
 * turn them back on: the Markers tick box (kept in this browser), or holding
 * M to peek.
 */
import { $ } from '../page/dom.js';
import { storage } from '../page/api.js';
import { state } from './state.js';

export const MARKERS_KEY = 'dndapp.map.markers';
let peeking = false;

/** Are the markers on show: in Edit map, a DM's tool picked, the tick box, or M held. */
export const markersOn = () => !!state.editing || !!state.wallMode || peeking || storage.get(MARKERS_KEY) === '1';

/**
 * Difficult terrain shows while it matters: with the markers, or while
 * someone is moving a token or measuring (a move through it costs more).
 */
export const terrainShown = () => markersOn() || !!state.drag?.moved || !!state.measuring;

/** The tick box and the M key; `redraw` draws the markers again. */
export function initMarkers(redraw) {
  const box = $('#map-markers');
  box.checked = storage.get(MARKERS_KEY) === '1';
  box.addEventListener('change', () => {
    storage.set(MARKERS_KEY, box.checked ? '1' : null);
    redraw();
  });
  const typing = (e) => e.target?.closest?.('input, select, textarea, [contenteditable]');
  const peek = (on) => {
    if (peeking === on) return;
    peeking = on;
    if (state.current) redraw();
  };
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'm' || e.key === 'M') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e) && !$('#tab-map').hidden) peek(true);
  });
  document.addEventListener('keyup', (e) => {
    if (e.key === 'm' || e.key === 'M') peek(false);
  });
  window.addEventListener('blur', () => peek(false));
}
