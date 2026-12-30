/**
 * Looking about in the 3D view: drag to look, arrow keys to turn. The DM also flies: W A S D (or the
 * up and down arrows), R and F for height, Shift for faster, the wheel, or the buttons on screen.
 * Players stand where their token stands (walking is Stage 2).
 */
import { $ } from '../../page/dom.js';
import { isMapBig } from './minimap.js';

const TURN = 1.8; // radians a second, by key
const FLY = 25; // feet a second
const STEEPEST = 1.45;
const KEYS = { w: 'forward', s: 'back', a: 'left', d: 'right', r: 'up', f: 'down', ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'turnLeft', ArrowRight: 'turnRight', q: 'turnLeft', e: 'turnRight' };

/** `view`: { yaw (clockwise from up the map), pitch, x, y, z (feet) }, changed in place. `flies()`: is this the DM? `active()`: do keys count now? */
export function createLook(canvas, view, { flies, active, onChange }) {
  const down = new Set();
  const undo = [];
  const on = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    undo.push(() => target.removeEventListener(type, fn, opts));
  };
  let drag = null;
  let fast = false;
  const pitch = (by) => { view.pitch = Math.max(-STEEPEST, Math.min(STEEPEST, view.pitch + by)); };
  const go = (forward, right, up) => {
    const flat = Math.cos(view.pitch);
    view.x += Math.sin(view.yaw) * flat * forward + Math.cos(view.yaw) * right;
    view.z += -Math.cos(view.yaw) * flat * forward + Math.sin(view.yaw) * right;
    view.y += Math.sin(view.pitch) * forward + up;
  };

  on(canvas, 'pointerdown', (e) => {
    if (drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture?.(e.pointerId);
    canvas.focus?.({ preventScroll: true });
  });
  on(canvas, 'pointermove', (e) => {
    if (e.pointerId !== drag?.id) return;
    // The world follows the finger, about half a turn across the view.
    const k = Math.PI / 2 / Math.max(300, canvas.clientWidth);
    const by = e.pointerType === 'touch' ? 2 * k : 1.6 * k;
    view.yaw -= (e.clientX - drag.x) * by;
    pitch((e.clientY - drag.y) * by);
    Object.assign(drag, { x: e.clientX, y: e.clientY });
    onChange();
  });
  for (const type of ['pointerup', 'pointercancel']) on(canvas, type, (e) => { if (e.pointerId === drag?.id) drag = null; });
  on(canvas, 'wheel', (e) => {
    e.preventDefault();
    if (!flies()) return;
    go(-e.deltaY * (e.deltaMode === 1 ? 1.2 : 0.04), 0, 0);
    onChange();
  }, { passive: false });

  const typing = (e) => e.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]');
  on(document, 'keydown', (e) => {
    const what = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!what || e.ctrlKey || e.metaKey || e.altKey || typing(e) || !active() || isMapBig()) return;
    e.preventDefault();
    down.add(what);
    fast = e.shiftKey;
  });
  on(document, 'keyup', (e) => {
    fast = e.shiftKey;
    down.delete(KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key]);
  });
  on(window, 'blur', () => down.clear());
  // The buttons work while they're held.
  for (const b of $('#map-3d-pad').querySelectorAll('[data-fly]')) {
    on(b, 'pointerdown', (e) => {
      b.setPointerCapture?.(e.pointerId);
      down.add(b.dataset.fly);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(b, type, () => down.delete(b.dataset.fly));
    on(b, 'contextmenu', (e) => e.preventDefault());
  }

  return {
    /** Move by what's held down. True if anything moved. */
    step(seconds) {
      if (!down.size) return false;
      const held = (a, b) => (down.has(a) ? 1 : 0) - (down.has(b) ? 1 : 0);
      view.yaw += held('turnRight', 'turnLeft') * TURN * seconds;
      if (flies()) {
        const far = FLY * (fast ? 3 : 1) * seconds;
        go(held('forward', 'back') * far, held('right', 'left') * far, held('up', 'down') * far);
      } else pitch(held('forward', 'back') * TURN * 0.6 * seconds);
      return true;
    },
    stop: () => undo.splice(0).forEach((f) => f()),
  };
}
