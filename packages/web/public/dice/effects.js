/**
 * Special effects for the dice: particles that trail the dice while they roll
 * (embers, snow, sparks...), bursts, showers, light beams and lightning for
 * the big moments (dice/moments.js picks which), a banner, a shake, stickers
 * and cracks over the page. Drawn on one canvas over the page (#dice-fx) and
 * the layer above it; nothing is loaded from anywhere. Sounds are in
 * dice/sounds.js. Nothing here runs with reduced motion.
 */

import { h, svg } from '../page/dom.js';

const TAU = Math.PI * 2;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

/**
 * Trails: what each dice style gives off while rolling. colors, shape
 * (dot, spark, flake, star, smoke, bubble, petal), size, how long they last
 * (frames), and how they move (rise: up is negative; spread: sideways speed).
 */
export const TRAILS = {
  embers: { colors: ['#ffd36b', '#ff9a2e', '#ff5a1f', '#ffefb0'], shape: 'dot', size: [1.5, 3.5], life: [30, 60], rise: -1.2, spread: 1.2, glow: true },
  snow: { colors: ['#ffffff', '#d8f3ff', '#a9e4ff'], shape: 'flake', size: [3, 6], life: [50, 80], rise: 0.4, spread: 0.8, glow: true },
  sparks: { colors: ['#fff6a8', '#ffd500', '#9be7ff', '#ffffff'], shape: 'spark', size: [6, 14], life: [10, 22], rise: 0, spread: 5, glow: true },
  motes: { colors: ['#ffe9a3', '#fff6d6', '#ffd36b'], shape: 'dot', size: [1.2, 2.6], life: [40, 70], rise: -0.6, spread: 0.6, glow: true },
  stars: { colors: ['#ffffff', '#cfe3ff', '#ffe9ff', '#bba8ff'], shape: 'star', size: [3, 7], life: [30, 60], rise: 0, spread: 0.5, glow: true },
  smoke: { colors: ['#2b3a2b', '#1c241c', '#3d5a3d', '#0f140f'], shape: 'smoke', size: [6, 12], life: [40, 70], rise: -0.5, spread: 0.6, glow: false },
  bubbles: { colors: ['#b5ff6b', '#7dff8f', '#d8ffb0'], shape: 'bubble', size: [2, 5], life: [35, 60], rise: -0.9, spread: 0.6, glow: false },
  glitter: { colors: ['#ff8ad8', '#8ad7ff', '#c6a8ff', '#fff3a8', '#ffffff'], shape: 'star', size: [2, 4.5], life: [20, 45], rise: 0.2, spread: 1.2, glow: true },
  petals: { colors: ['#ffc6e8', '#ffd9c6', '#e5d4ff', '#fff0f6'], shape: 'petal', size: [3, 6], life: [50, 80], rise: 0.6, spread: 1, glow: false },
};

// Particle pictures: each shape drawn once per colour at UNIT size, with its glow.
const UNIT = 16;
const SPARK = 48; // a spark's streak, drawn this long
const SPRITE_PAD = 32; // room for the glow
const EMOJI = 64; // an emoji's picture, this many pixels across
const sprites = new Map();

/** An emoji drawn once at EMOJI size (a particle of shape "emoji" carries it as its colour). */
function emojiSprite(text) {
  const key = `emoji ${text}`;
  let c = sprites.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = EMOJI + 16;
  const g = c.getContext('2d');
  if (g) {
    g.font = `${EMOJI * 0.85}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, c.width / 2, c.height / 2 + EMOJI * 0.05);
  }
  sprites.set(key, c);
  return c;
}

function sprite(shape, color, glow) {
  if (shape === 'emoji') return emojiSprite(color);
  const key = `${shape} ${color} ${glow}`;
  let c = sprites.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  const size = UNIT;
  const pad = glow ? SPRITE_PAD : 2;
  c.width = shape === 'spark' ? SPARK + pad * 2 : size * 2 + pad * 2;
  c.height = shape === 'spark' ? 2 * pad + 4 : size * 2 + pad * 2;
  const g = c.getContext('2d');
  if (!g) return c; // no canvas (tests): nothing to draw
  g.fillStyle = g.strokeStyle = color;
  if (glow) {
    g.shadowColor = color;
    g.shadowBlur = shape === 'spark' ? 4 : size * 1.5;
  }
  if (shape === 'spark') {
    g.translate(c.width - pad, c.height / 2);
    g.lineWidth = 1.6;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(-SPARK, 0);
    g.lineTo(0, 0);
    g.stroke();
  } else {
    g.translate(c.width / 2, c.height / 2);
    drawShape(g, shape, size);
  }
  sprites.set(key, c);
  return c;
}

function drawShape(g, shape, size) {
  switch (shape) {
    case 'flake':
      g.lineWidth = 4; // thin once shrunk to a particle
      g.beginPath();
      for (let i = 0; i < 3; i++) {
        g.rotate(Math.PI / 3);
        g.moveTo(-size, 0);
        g.lineTo(size, 0);
      }
      g.stroke();
      break;
    case 'star':
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const r = i % 2 ? size * 0.28 : size;
        g.lineTo(Math.cos((i * TAU) / 8) * r, Math.sin((i * TAU) / 8) * r);
      }
      g.closePath();
      g.fill();
      break;
    case 'bubble':
      g.lineWidth = 4; // thin once shrunk to a particle
      g.beginPath();
      g.arc(0, 0, size - 1, 0, TAU);
      g.stroke();
      break;
    case 'petal':
      g.beginPath();
      g.ellipse(0, 0, size, size * 0.45, 0, 0, TAU);
      g.fill();
      break;
    default: // dot and smoke
      g.beginPath();
      g.arc(0, 0, size, 0, TAU);
      g.fill();
  }
}

/** One shared canvas and animation loop. */
export function createFx(canvas) {
  const ctx = canvas.getContext('2d');
  let particles = [];
  let flashes = []; // expanding rings and glows
  let running = false;
  let dpr = 1;

  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
  };
  resize();
  window.addEventListener('resize', resize);

  function add(p) {
    particles.push(p);
    if (particles.length > 900) particles.splice(0, particles.length - 900);
    start();
  }

  function start() {
    if (running) return;
    running = true;
    requestAnimationFrame(frame);
  }

  function frame() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const f of flashes) drawFlash(f);
    flashes = flashes.filter((f) => ++f.age < f.life);
    for (const p of particles) {
      p.age++;
      p.vy += p.gravity;
      p.vx *= p.drag;
      p.vy *= p.drag;
      p.x += p.vx;
      p.y += p.vy;
      p.spin += p.vspin;
      drawParticle(p);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    particles = particles.filter((p) => p.age < p.life);
    if (particles.length || flashes.length) requestAnimationFrame(frame);
    else {
      running = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  /**
   * Each particle is drawn from a small picture made once per shape and colour
   * (glow included). Blurring every particle as it's drawn (canvas shadowBlur)
   * cost hundreds of milliseconds a frame with a few hundred particles; copying
   * a picture costs almost nothing.
   */
  function drawParticle(p) {
    const t = p.age / p.life;
    const alpha = p.shape === 'smoke' ? 0.35 * (1 - t) : p.shape === 'emoji' ? (t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3) : t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
    if (alpha <= 0) return;
    const size = p.shape === 'smoke' ? p.size * (1 + t * 2) : p.size * (p.shape === 'spark' || p.shape === 'emoji' ? 1 : 1 - t * 0.4);
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = p.glow ? 'lighter' : 'source-over';
    if (p.shape === 'confetti') {
      ctx.setTransform(dpr, 0, 0, dpr, dpr * p.x, dpr * p.y);
      ctx.rotate(p.spin);
      ctx.scale(1, Math.cos(p.age * 0.2 + p.size));
      ctx.fillStyle = p.color;
      ctx.fillRect(-size / 2, -size / 4, size, size / 2);
      return;
    }
    const img = sprite(p.shape, p.color, p.glow);
    ctx.setTransform(dpr, 0, 0, dpr, dpr * p.x, dpr * p.y);
    if (p.shape === 'spark') {
      // A streak behind the spark, as long as it's fast.
      const len = Math.hypot(p.vx, p.vy) * 2 + size * 0.4;
      ctx.rotate(Math.atan2(p.vy, p.vx));
      ctx.scale(len / SPARK, 1);
      ctx.drawImage(img, -img.width + SPRITE_PAD, -img.height / 2);
      return;
    }
    if (p.shape !== 'dot' && p.shape !== 'smoke' && p.shape !== 'bubble') ctx.rotate(p.spin);
    const k = size / (p.shape === 'emoji' ? EMOJI / 2 : UNIT);
    ctx.scale(k, k);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
  }

  function drawFlash(f) {
    const t = f.age / f.life;
    ctx.save();
    ctx.globalCompositeOperation = f.mode;
    if (f.kind === 'beam') {
      // A shaft of light from the top of the window down past (x, y).
      ctx.globalAlpha = Math.sin(Math.PI * t) * f.alpha;
      const g = ctx.createLinearGradient(0, 0, 0, f.y + 120);
      g.addColorStop(0, f.color);
      g.addColorStop(1, 'transparent');
      ctx.fillStyle = g;
      const w = f.width * (0.6 + 0.4 * Math.sin(Math.PI * t));
      ctx.beginPath();
      ctx.moveTo(f.x - w * 0.35, 0);
      ctx.lineTo(f.x + w * 0.35, 0);
      ctx.lineTo(f.x + w, f.y + 120);
      ctx.lineTo(f.x - w, f.y + 120);
      ctx.fill();
    } else if (f.kind === 'bolt') {
      // Lightning: a jagged line (made when it starts), flickering.
      ctx.globalAlpha = (1 - t) * (f.age % 4 < 2 ? 1 : 0.55);
      ctx.strokeStyle = f.color;
      ctx.shadowColor = f.glow ?? f.color;
      ctx.shadowBlur = 24;
      ctx.lineJoin = 'round';
      for (const [path, width] of f.paths) {
        ctx.lineWidth = width;
        ctx.beginPath();
        path.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        ctx.stroke();
      }
    } else if (f.kind === 'ring') {
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = f.color;
      ctx.lineWidth = f.width * (1 - t) + 1;
      ctx.shadowColor = f.color;
      ctx.shadowBlur = 20;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.radius * (f.implode ? 1 - t * 0.9 : 0.15 + t), 0, TAU);
      ctx.stroke();
    } else {
      // A soft glow (or, with "screen", a tint over the whole window).
      const r = f.radius * (0.6 + t * 0.6);
      const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
      g.addColorStop(0, f.color);
      g.addColorStop(1, 'transparent');
      ctx.globalAlpha = (1 - t) * f.alpha;
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, innerWidth, innerHeight);
    }
    ctx.restore();
  }

  /** A few trail particles at (x, y), for a die that's moving at (vx, vy) on screen. colors replaces the trail's own. */
  function trail(x, y, style, n = 1, vx = 0, vy = 0, colors = null) {
    const s = TRAILS[style];
    if (!s) return;
    for (let i = 0; i < n; i++) {
      add({
        x: x + rand(-8, 8), y: y + rand(-8, 8),
        vx: rand(-s.spread, s.spread) - vx * 0.08, vy: rand(-s.spread, s.spread) * 0.5 + s.rise - vy * 0.08,
        gravity: s.shape === 'spark' ? 0.15 : 0, drag: s.shape === 'spark' ? 0.9 : 0.98,
        size: rand(...s.size), life: rand(...s.life), age: 0, spin: rand(0, TAU), vspin: rand(-0.08, 0.08),
        color: pick(colors ?? s.colors), shape: s.shape, glow: s.glow,
      });
    }
  }

  /** Particles flying out from (x, y). */
  function burst(x, y, { colors, shape = 'dot', n = 60, speed = 9, size = [2, 4], life = [40, 80], gravity = 0.12, glow = true }) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU);
      const v = rand(speed * 0.3, speed);
      add({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.25, gravity, drag: 0.965,
        size: rand(...size), life: rand(...life), age: 0, spin: rand(0, TAU), vspin: rand(-0.25, 0.25),
        color: pick(colors), shape, glow,
      });
    }
  }

  /**
   * Particles falling from the top of the window (or, with from "bottom",
   * rising from below it) across its width, or across `spread` pixels around x.
   */
  function shower({ colors, shape = 'dot', n = 60, from = 'top', x = null, spread = null, speed = [2, 5], size = [3, 6], life = [90, 160], gravity = 0.05, glow = false, drift = 1, spin = 0.08 }) {
    const up = from === 'bottom';
    for (let i = 0; i < n; i++) {
      add({
        x: x == null ? rand(0, innerWidth) : x + rand(-(spread ?? 200), spread ?? 200),
        y: up ? innerHeight + rand(10, 260) : rand(-300, -20),
        vx: rand(-drift, drift), vy: (up ? -1 : 1) * rand(...speed), gravity: up ? -Math.abs(gravity) : gravity, drag: 0.99,
        size: rand(...size), life: rand(...life), age: 0, spin: rand(0, TAU), vspin: rand(-spin, spin),
        color: pick(colors), shape, glow,
      });
    }
  }

  /** Lightning from the top of the window to (x, y), with a branch or two. */
  function bolt(x, y, { color = '#ffffff', glow = '#9fd0ff', life = 18 } = {}) {
    const jag = (x0, y0, x1, y1, steps, wiggle) => Array.from({ length: steps + 1 }, (_, i) => {
      const k = i / steps;
      return [x0 + (x1 - x0) * k + (i && i < steps ? rand(-wiggle, wiggle) : 0), y0 + (y1 - y0) * k];
    });
    const main = jag(x + rand(-160, 160), 0, x, y, 14, 40);
    const paths = [[main, 4]];
    for (let b = 0; b < 2; b++) {
      const [bx, by] = main[4 + b * 4];
      paths.push([jag(bx, by, bx + rand(-180, 180), by + rand(80, 200), 6, 25), 2]);
    }
    flash({ kind: 'bolt', x, y, paths, color, glow, life });
  }

  const flash = (f) => {
    flashes.push({ age: 0, mode: 'lighter', alpha: 1, width: 8, ...f });
    start();
  };

  return {
    trail,
    burst,
    flash,
    shower,
    bolt,
    /** Every die on its highest face. */
    max(x, y) {
      flash({ kind: 'ring', x, y, radius: 160, color: '#9be7ff', life: 35 });
      burst(x, y, { colors: ['#ffffff', '#9be7ff', '#ffd84a'], shape: 'star', n: 40, speed: 8, size: [2, 5] });
    },
  };
}

/**
 * A big word over the page for a moment ("Natural 20!"), with an optional
 * smaller line under it. look adds a class for its lettering (silly, holy...).
 */
export function banner(layer, text, kind, { sub = '', look = '' } = {}) {
  const el = h('div', { class: ['fx-banner', kind, look].filter(Boolean).join(' ') },
    h('span', { class: 'fx-banner-main' }, text),
    sub && h('span', { class: 'fx-banner-sub' }, sub));
  layer.append(el);
  el.addEventListener('animationend', (e) => e.target === el && el.remove());
}

/**
 * A big emoji over the page at (x, y) for a moment. move is how it arrives:
 * drop (falls from above and lands), slam (swings down like a hammer), pop.
 */
export function sticker(layer, emoji, x, y, move = 'pop') {
  const el = h('div', { class: `fx-sticker fx-${move}`, style: `left: ${x}px; top: ${y}px` }, emoji);
  layer.append(el);
  el.addEventListener('animationend', () => el.remove());
  setTimeout(() => el.remove(), 4000); // in case the animation never runs
}

/** Cracks spreading out over the window from (x, y), like broken glass. */
export function cracks(layer, x, y) {
  const rand = (a, b) => a + Math.random() * (b - a);
  const lines = [];
  const reach = Math.hypot(innerWidth, innerHeight) * 0.45;
  for (let i = 0; i < 11; i++) {
    let a = (i / 11) * TAU + rand(-0.2, 0.2);
    let [px, py] = [x, y];
    const points = [[px, py]];
    for (let step = 0, len = rand(reach * 0.4, reach); step < 7; step++) {
      a += rand(-0.35, 0.35);
      px += (Math.cos(a) * len) / 7;
      py += (Math.sin(a) * len) / 7;
      points.push([px, py]);
    }
    lines.push(points.map(([lx, ly]) => `${lx.toFixed(1)},${ly.toFixed(1)}`).join(' '));
  }
  // A ring of short cracks joining the spokes near the middle.
  const ring = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 11) * TAU;
    const r = rand(40, 75);
    return `${(x + Math.cos(a) * r).toFixed(1)},${(y + Math.sin(a) * r).toFixed(1)}`;
  }).join(' ');
  const el = svg('svg', { class: 'fx-cracks', width: innerWidth, height: innerHeight, viewBox: `0 0 ${innerWidth} ${innerHeight}` },
    ...lines.map((points) => svg('polyline', { points })),
    svg('polyline', { points: ring }));
  layer.append(el);
  el.addEventListener('animationend', () => el.remove());
  setTimeout(() => el.remove(), 4000);
}

/** Shake what's on the page (not the dice or the result). */
export function shake() {
  for (const panel of document.querySelectorAll('#app-view > .panel:not([hidden]), #app-view > .topbar')) {
    panel.classList.remove('fx-shake');
    void panel.offsetWidth; // restart the animation
    panel.classList.add('fx-shake');
    panel.addEventListener('animationend', () => panel.classList.remove('fx-shake'), { once: true });
  }
}
