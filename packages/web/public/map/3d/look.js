/**
 * The 3D view's controls, for a mouse and keyboard. Click the view and the mouse looks round (Esc lets it
 * go); without that, drag. W A S D or the arrows walk, or fly for the DM (with R and F for height, the
 * wheel, or the buttons on screen); Shift is faster and Space jumps or, held, climbs. What the keys come to is `held()`; view.js moves you.
 */
import { $ } from '../../page/dom.js';
import { isMapBig } from './minimap.js';

const TURN = 1.8; // radians a second, by key
const FLY = 25; // feet a second
const STEEPEST = 1.45;
const MOUSE = 0.0022; // radians a pixel, with the mouse held by the view
const CLICK_PX = 4; // moved less than this, a press is a click
const HOLD = { w: 'forward', s: 'back', a: 'left', d: 'right', r: 'up', f: 'down', ' ': 'climb', ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'turnLeft', ArrowRight: 'turnRight' };
const PRESS = { e: 'use', p: 'ping', m: 'map' };

/**
 * `view`: { yaw (clockwise from up the map), pitch, x, y, z (feet) }, changed in place. `active()`: do keys
 * count now? `onPress(what)`: use, ping or map. `onMouse(on)`: the view took hold of the mouse, or let go.
 */
export function createLook(canvas, view, { active, onChange, onPress, onMouse }) {
  const down = new Set();
  const undo = [];
  const on = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    undo.push(() => target.removeEventListener(type, fn, opts));
  };
  let drag = null;
  let fast = false;
  let jump = false; // Space was pressed since the last frame, however briefly
  const locked = () => document.pointerLockElement === canvas;
  const turn = (yaw, pitch) => {
    view.yaw += yaw;
    view.pitch = Math.max(-STEEPEST, Math.min(STEEPEST, view.pitch + pitch));
    onChange();
  };

  on(canvas, 'pointerdown', (e) => {
    canvas.focus?.({ preventScroll: true });
    if (locked()) {
      if (e.button === 0) onPress('use');
      return;
    }
    if (drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, far: 0 };
    canvas.setPointerCapture?.(e.pointerId);
  });
  on(canvas, 'pointermove', (e) => {
    if (e.pointerId !== drag?.id) return;
    // The view goes the way the mouse goes, as it does with the mouse held; a finger pulls the world along.
    const k = (Math.PI / 2 / Math.max(300, canvas.clientWidth)) * (e.pointerType === 'touch' ? -2 : 1.6);
    const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
    Object.assign(drag, { x: e.clientX, y: e.clientY, far: drag.far + Math.abs(dx) + Math.abs(dy) });
    turn(dx * k, -dy * k);
  });
  on(canvas, 'pointerup', (e) => {
    if (e.pointerId !== drag?.id) return;
    const click = drag.far < CLICK_PX && e.pointerType === 'mouse' && e.button === 0;
    drag = null;
    // Refused just after Esc let it go: the next click does it.
    if (click) canvas.requestPointerLock?.()?.catch?.(() => {});
  });
  on(canvas, 'pointercancel', (e) => { if (e.pointerId === drag?.id) drag = null; });
  on(document, 'mousemove', (e) => { if (locked()) turn(e.movementX * MOUSE, -e.movementY * MOUSE); });
  on(document, 'pointerlockchange', () => {
    down.clear();
    drag = null;
    onMouse(locked());
  });
  on(canvas, 'wheel', (e) => {
    e.preventDefault();
    view.wheel = (view.wheel ?? 0) - e.deltaY * (e.deltaMode === 1 ? 1.2 : 0.04);
    onChange();
  }, { passive: false });

  const typing = (e) => e.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]');
  on(document, 'keydown', (e) => {
    fast = e.shiftKey; // by itself too: Shift often goes down after W, and no other key follows it
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e) || !active()) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (key === ' ' && e.target.closest?.('button, a, summary')) return; // that presses it
    const press = PRESS[key];
    if (isMapBig() ? key !== 'm' : !HOLD[key] && !press) return;
    e.preventDefault();
    e.stopPropagation(); // M also peeks at the markers on the 2D map
    if (press) {
      if (!e.repeat) onPress(press);
      return;
    }
    down.add(HOLD[key]);
    if (key === ' ' && !e.repeat) jump = true;
  }, { capture: true });
  on(document, 'keyup', (e) => {
    fast = e.shiftKey;
    down.delete(HOLD[e.key.length === 1 ? e.key.toLowerCase() : e.key]);
  });
  on(window, 'blur', () => {
    down.clear();
    fast = false;
  });
  // The buttons work while they're held.
  for (const b of $('#map-3d-pad').querySelectorAll('[data-fly]')) {
    on(b, 'pointerdown', (e) => {
      b.setPointerCapture?.(e.pointerId);
      down.add(b.dataset.fly);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(b, type, () => down.delete(b.dataset.fly));
    on(b, 'contextmenu', (e) => e.preventDefault());
  }

  const both = (a, b) => (down.has(a) ? 1 : 0) - (down.has(b) ? 1 : 0);
  return {
    /** What's held down now, after turning by the keys. */
    held(seconds) {
      const spin = both('turnRight', 'turnLeft');
      if (spin) turn(spin * TURN * seconds, 0);
      const jumped = jump;
      jump = false;
      return { forward: both('forward', 'back'), right: both('right', 'left'), up: both('up', 'down'), climb: down.has('climb'), jump: jumped, fast };
    },
    /** The DM's flying, by what's held. True if anything moved. */
    fly({ forward, right, up, fast: quick }, seconds) {
      const far = FLY * (quick ? 3 : 1) * seconds;
      const ahead = forward * far + (view.wheel ?? 0);
      view.wheel = 0;
      if (!ahead && !right && !up) return false;
      const flat = Math.cos(view.pitch);
      view.x += Math.sin(view.yaw) * flat * ahead + Math.cos(view.yaw) * right * far;
      view.z += -Math.cos(view.yaw) * flat * ahead + Math.sin(view.yaw) * right * far;
      view.y += Math.sin(view.pitch) * ahead + up * far;
      return true;
    },
    /** Let go of the mouse (a dialog opens, the 2D map is big). */
    release() { if (locked()) document.exitPointerLock?.(); },
    stop() {
      this.release();
      undo.splice(0).forEach((f) => f());
    },
  };
}
