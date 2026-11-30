/**
 * The big moments for a natural 20 and a natural 1: a pool of each, some
 * epic and some silly (the owner's request, 2026-11-30: "genuinely good ones,
 * and silly/funny/immature ones"). dice.js picks one with pickMoment, by the
 * player's "Nat 20" and "Nat 1" settings (one moment by name, or random:
 * any, epic or silly, never the same one twice in a row), then calls its
 * show() and plays its sound.
 *
 * show({ fx, layer, x, y }) draws it: fx is dice/effects.js createFx, layer
 * the element over the page (#dice-fx-layer), (x, y) the die on screen.
 * A moment's banner is its big word; sub the smaller line under it.
 */

import { banner, shake, sticker, cracks } from './effects.js';

const CONFETTI = ['#ffd84a', '#ff5ea8', '#5ec8ff', '#7dff9b', '#ffffff', '#c58bff'];
const GOLD = ['#ffd84a', '#fff3b0', '#ffb72e', '#ffffff'];
const emoji = (fx, x, y, list, { n = 24, speed = 12, size = [16, 26], life = [70, 110], gravity = 0.25 } = {}) => fx.burst(x, y, { colors: list, shape: 'emoji', n, speed, size, life, gravity, glow: false });
const rain = (fx, list, opts = {}) => fx.shower({ colors: list, shape: 'emoji', n: 40, size: [14, 24], speed: [3, 7], gravity: 0.06, ...opts });
const tint = (fx, color, alpha = 0.5, life = 50) => fx.flash({ kind: 'glow', x: innerWidth / 2, y: innerHeight / 2, radius: Math.max(innerWidth, innerHeight), color, life, mode: 'source-over', alpha });

export const MOMENTS = [
  // ---------- natural 20, epic ----------
  {
    id: 'golden', name: 'Golden burst', kind: 'crit', tone: 'epic', banner: 'Natural 20!', sound: 'chime',
    show({ fx, x, y }) {
      fx.flash({ kind: 'glow', x, y, radius: 260, color: 'rgba(255, 214, 90, 0.9)', life: 45 });
      fx.flash({ kind: 'ring', x, y, radius: 220, color: '#ffd84a', life: 40 });
      setTimeout(() => fx.flash({ kind: 'ring', x, y, radius: 320, color: '#fff3b0', life: 45, width: 4 }), 120);
      fx.burst(x, y, { colors: GOLD, shape: 'star', n: 70, speed: 11, size: [3, 7] });
      fx.burst(x, y, { colors: CONFETTI, shape: 'confetti', n: 90, speed: 13, size: [6, 11], life: [70, 120], gravity: 0.22, glow: false });
    },
  },
  {
    id: 'dragonfire', name: 'Dragonfire', kind: 'crit', tone: 'epic', banner: 'Dragonfire!', sub: 'Natural 20', look: 'fire', sound: 'roar',
    show({ fx, x, y }) {
      tint(fx, 'rgba(255, 110, 20, 0.5)', 0.55, 60);
      fx.flash({ kind: 'glow', x, y, radius: 320, color: 'rgba(255, 150, 40, 0.9)', life: 55 });
      fx.shower({ colors: ['#ffd36b', '#ff9a2e', '#ff5a1f', '#ffefb0'], from: 'bottom', n: 160, speed: [4, 9], size: [2, 5], life: [60, 110], gravity: 0.03, glow: true });
      fx.burst(x, y, { colors: ['#ff5a1f', '#ffd36b', '#fff3b0'], shape: 'spark', n: 50, speed: 14, size: [8, 16], life: [16, 30], gravity: 0.1 });
      fx.burst(x, y, { colors: ['#3a1a0a', '#2a1208'], shape: 'smoke', n: 14, speed: 3, size: [10, 18], life: [50, 90], gravity: -0.05, glow: false });
    },
  },
  {
    id: 'heavens', name: 'The gods smile', kind: 'crit', tone: 'epic', banner: 'The gods smile', sub: 'Natural 20', look: 'holy', sound: 'choir',
    show({ fx, x, y }) {
      fx.flash({ kind: 'beam', x, y, width: 110, color: 'rgba(255, 248, 210, 0.85)', life: 110, alpha: 0.9 });
      for (const dx of [-260, -130, 140, 270]) fx.flash({ kind: 'beam', x: x + dx, y, width: 45, color: 'rgba(255, 240, 190, 0.6)', life: 90 + Math.abs(dx) / 8, alpha: 0.6 });
      fx.flash({ kind: 'glow', x, y, radius: 220, color: 'rgba(255, 250, 220, 0.9)', life: 80 });
      fx.shower({ colors: ['#fff6d6', '#ffe9a3', '#ffffff'], x, spread: 320, n: 70, speed: [0.8, 2], size: [1.5, 3], life: [100, 160], gravity: 0.005, glow: true, drift: 0.4 });
      fx.shower({ colors: ['#ffffff', '#fff3e0'], shape: 'petal', x, spread: 260, n: 20, speed: [0.8, 1.6], size: [5, 8], life: [120, 180], gravity: 0.005, drift: 0.8 });
    },
  },
  {
    id: 'lightning', name: 'Lightning', kind: 'crit', tone: 'epic', banner: 'Critical!', sub: 'Natural 20', look: 'storm', sound: 'thunder',
    show({ fx, x, y }) {
      tint(fx, 'rgba(230, 240, 255, 0.95)', 0.85, 14);
      fx.bolt(x, y);
      setTimeout(() => fx.bolt(x + 30, y, { life: 12 }), 140);
      fx.flash({ kind: 'ring', x, y, radius: 260, color: '#9fd0ff', life: 35 });
      fx.burst(x, y, { colors: ['#ffffff', '#9fd0ff', '#d8ecff'], shape: 'spark', n: 70, speed: 15, size: [8, 16], life: [12, 26], gravity: 0.2 });
      shake();
    },
  },
  {
    id: 'legendary', name: 'Legendary', kind: 'crit', tone: 'epic', banner: 'Legendary', sub: 'Natural 20', look: 'legend', sound: 'fanfare',
    show({ fx, x, y }) {
      fx.flash({ kind: 'ring', x, y, radius: 300, color: '#c58bff', life: 30, implode: true });
      setTimeout(() => {
        fx.flash({ kind: 'glow', x, y, radius: 340, color: 'rgba(200, 140, 255, 0.85)', life: 60 });
        for (const [r, d] of [[200, 0], [320, 100], [440, 200]]) setTimeout(() => fx.flash({ kind: 'ring', x, y, radius: r, color: d ? '#ffd84a' : '#e7c6ff', life: 45, width: 6 }), d);
        fx.burst(x, y, { colors: ['#c58bff', '#ffd84a', '#ffffff', '#e7c6ff'], shape: 'star', n: 110, speed: 15, size: [3, 8], life: [50, 100] });
      }, 480);
    },
  },

  // ---------- natural 20, silly ----------
  {
    id: 'airhorn', name: 'Air horn', kind: 'crit', tone: 'silly', banner: 'Absolutely cracked', sub: 'nat 20 lmao', look: 'silly', sound: 'airhorn',
    show({ fx, x, y }) {
      emoji(fx, x, y, ['🔥', '💯', '🔥', '😤', '📢'], { n: 34, speed: 15 });
      fx.burst(x, y, { colors: CONFETTI, shape: 'confetti', n: 60, speed: 13, size: [6, 11], life: [70, 120], gravity: 0.22, glow: false });
      shake();
      setTimeout(shake, 480);
    },
  },
  {
    id: 'party', name: 'Party in the dungeon', kind: 'crit', tone: 'silly', banner: 'Party in the dungeon', look: 'silly', sound: 'kazoo',
    show({ fx, x, y }) {
      rain(fx, ['🎉', '🥳', '🎊', '🍻', '🪅'], { n: 45 });
      fx.shower({ colors: CONFETTI, shape: 'confetti', n: 120, speed: [2, 5], size: [6, 11], life: [120, 180], gravity: 0.04 });
      emoji(fx, x, y, ['🥳', '🎉'], { n: 10 });
    },
  },
  {
    id: 'shades', name: 'Too cool for the DM', kind: 'crit', tone: 'silly', banner: 'Too cool for the DM', look: 'silly', sound: 'drop',
    show({ fx, layer, x, y }) {
      sticker(layer, '🕶️', x, y, 'drop');
      setTimeout(() => {
        fx.flash({ kind: 'ring', x, y, radius: 260, color: '#ffffff', life: 30 });
        emoji(fx, x, y, ['😎', '🆒', '✨'], { n: 18, speed: 10 });
        shake();
      }, 600);
    },
  },
  {
    id: 'jackpot', name: 'Jackpot', kind: 'crit', tone: 'silly', banner: 'JACKPOT', sub: 'ding ding ding', look: 'silly', sound: 'coins',
    show({ fx, x, y }) {
      emoji(fx, x, y, ['🪙', '💰', '💎', '🪙'], { n: 40, speed: 16, gravity: 0.35 });
      rain(fx, ['🪙', '💰', '💵'], { n: 50, speed: [4, 8] });
      fx.burst(x, y, { colors: GOLD, shape: 'star', n: 40, speed: 10, size: [3, 6] });
    },
  },
  {
    id: 'energy', name: 'Big D20 energy', kind: 'crit', tone: 'silly', banner: 'Big D20 energy', look: 'silly', sound: 'whistle',
    show({ fx, x, y }) {
      emoji(fx, x, y, ['🍆', '💪', '🍑', '💦', '😏'], { n: 30, speed: 14 });
      fx.flash({ kind: 'glow', x, y, radius: 300, color: 'rgba(255, 94, 168, 0.7)', life: 50 });
    },
  },

  // ---------- natural 1, epic ----------
  {
    id: 'doom', name: 'Red doom', kind: 'fumble', tone: 'epic', banner: 'Natural 1', sound: 'thud',
    show({ fx, x, y }) {
      tint(fx, 'rgba(160, 0, 0, 0.55)', 0.6, 40);
      fx.flash({ kind: 'ring', x, y, radius: 240, color: '#ff3b3b', life: 35, implode: true, mode: 'source-over' });
      fx.burst(x, y, { colors: ['#2a2a2a', '#3b2323', '#1a1a1a', '#4a3a3a'], shape: 'smoke', n: 26, speed: 3, size: [8, 16], life: [50, 90], gravity: -0.04, glow: false });
      fx.burst(x, y, { colors: ['#ff4a3b', '#a31212'], shape: 'spark', n: 24, speed: 8, size: [6, 12], life: [14, 26], gravity: 0.3 });
      shake();
    },
  },
  {
    id: 'shatter', name: 'Shattered glass', kind: 'fumble', tone: 'epic', banner: 'Shattered', sub: 'Natural 1', sound: 'shatter',
    show({ fx, layer, x, y }) {
      cracks(layer, x, y);
      tint(fx, 'rgba(20, 30, 50, 0.5)', 0.5, 50);
      fx.burst(x, y, { colors: ['#ffffff', '#cfe6ff', '#9fc3e8'], shape: 'spark', n: 60, speed: 13, size: [6, 14], life: [18, 34], gravity: 0.4 });
      shake();
    },
  },
  {
    id: 'knell', name: 'Fate turns away', kind: 'fumble', tone: 'epic', banner: 'Fate turns away', sub: 'Natural 1', look: 'grim', sound: 'bell',
    show({ fx, x, y }) {
      tint(fx, 'rgba(0, 0, 0, 0.8)', 0.7, 110);
      fx.flash({ kind: 'ring', x, y, radius: 380, color: '#8a8a8a', life: 80, width: 3, mode: 'source-over' });
      fx.burst(x, y, { colors: ['#1a1a1a', '#262626', '#0d0d0d'], shape: 'smoke', n: 30, speed: 2.5, size: [10, 18], life: [70, 110], gravity: -0.03, glow: false });
    },
  },
  {
    id: 'cursed', name: 'Cursed', kind: 'fumble', tone: 'epic', banner: 'Cursed', sub: 'Natural 1', look: 'cursed', sound: 'curse',
    show({ fx, x, y }) {
      tint(fx, 'rgba(40, 0, 60, 0.6)', 0.6, 90);
      fx.flash({ kind: 'ring', x, y, radius: 260, color: '#7dff8f', life: 50, implode: true });
      fx.burst(x, y, { colors: ['#2b3a2b', '#3d5a3d', '#2a1a3a'], shape: 'smoke', n: 30, speed: 3, size: [8, 16], life: [60, 100], gravity: -0.05, glow: false });
      fx.burst(x, y, { colors: ['☠️'], shape: 'emoji', n: 6, speed: 4, size: [16, 24], life: [80, 120], gravity: -0.06, glow: false });
      fx.burst(x, y, { colors: ['#b5ff6b', '#c58bff'], shape: 'dot', n: 40, speed: 5, size: [1.5, 3], life: [50, 90], gravity: -0.05 });
    },
  },

  // ---------- natural 1, silly ----------
  {
    id: 'trombone', name: 'Sad trombone', kind: 'fumble', tone: 'silly', banner: 'wah wah wah', sub: 'nat 1', look: 'silly', sound: 'trombone',
    show({ fx, layer, x, y }) {
      sticker(layer, '😭', x, y, 'pop');
      fx.burst(x, y, { colors: ['💧'], shape: 'emoji', n: 20, speed: 6, size: [8, 12], life: [60, 90], gravity: 0.3, glow: false });
    },
  },
  {
    id: 'fart', name: 'Fart', kind: 'fumble', tone: 'silly', banner: 'PFFFRRRT', sub: 'something smells like a nat 1', look: 'silly', sound: 'fart',
    show({ fx, x, y }) {
      tint(fx, 'rgba(120, 160, 20, 0.5)', 0.55, 120);
      fx.burst(x, y, { colors: ['💨'], shape: 'emoji', n: 14, speed: 7, size: [18, 30], life: [80, 120], gravity: -0.02, glow: false });
      fx.burst(x, y, { colors: ['#9bbf3a', '#7a9a2a', '#b5d36b'], shape: 'smoke', n: 30, speed: 4, size: [10, 18], life: [80, 130], gravity: -0.02, glow: false });
      emoji(fx, x, y, ['🤢', '🤮', '😷'], { n: 6, speed: 9 });
      shake();
    },
  },
  {
    id: 'honk', name: 'Clown honk', kind: 'fumble', tone: 'silly', banner: 'HONK HONK', sub: 'certified clown roll', look: 'silly', sound: 'honk',
    show({ fx, layer, x, y }) {
      sticker(layer, '🤡', x, y, 'pop');
      emoji(fx, x, y, ['🤡', '🎈', '🎪', '🔴'], { n: 22, speed: 12 });
    },
  },
  {
    id: 'bonk', name: 'Bonk', kind: 'fumble', tone: 'silly', banner: 'BONK', sub: 'go to dice jail', look: 'silly', sound: 'bonk',
    show({ fx, layer, x, y }) {
      sticker(layer, '🔨', x, y, 'slam');
      setTimeout(() => {
        emoji(fx, x, y, ['💫', '⭐', '💫'], { n: 12, speed: 6, gravity: 0.05 });
        shake();
      }, 260);
    },
  },
  {
    id: 'crickets', name: 'Crickets', kind: 'fumble', tone: 'silly', banner: '…', sub: '*crickets*', look: 'awkward', sound: 'crickets',
    show({ fx }) {
      tint(fx, 'rgba(0, 0, 0, 0.5)', 0.4, 150);
      fx.shower({ colors: ['🦗', '🌵', '🦗'], shape: 'emoji', from: 'bottom', n: 6, speed: [0.6, 1.2], size: [14, 20], life: [180, 240], gravity: 0, drift: 2, spin: 0.02 });
    },
  },
  {
    id: 'poop', name: 'Oh crap', kind: 'fumble', tone: 'silly', banner: 'Oh crap', sub: 'nat 1', look: 'silly', sound: 'splat',
    show({ fx, layer, x, y }) {
      sticker(layer, '💩', x, y, 'drop');
      setTimeout(() => {
        rain(fx, ['💩', '🪰'], { n: 30 });
        fx.burst(x, y, { colors: ['#6b4a2a', '#4a3020'], shape: 'dot', n: 30, speed: 7, size: [3, 6], life: [30, 50], gravity: 0.35, glow: false });
      }, 550);
    },
  },
  {
    id: 'skill', name: 'Skill issue', kind: 'fumble', tone: 'silly', banner: 'Skill issue', look: 'silly', sound: 'bwomp',
    show({ fx, x, y }) {
      emoji(fx, x, y, ['💀', '☠️', '🪦', '📉'], { n: 26, speed: 12 });
      tint(fx, 'rgba(90, 90, 90, 0.6)', 0.5, 50);
    },
  },

  // ---------- anime cringe (the owner, 2026-11-30: "self aware cringe humour"; innuendo, never explicit) ----------
  {
    id: 'senpai', name: 'Senpai noticed you', kind: 'crit', tone: 'anime', banner: 'Senpai noticed you!', sub: 'kyaa~ ✨ nat 20', look: 'anime', sound: 'sparkle',
    show({ fx, x, y }) {
      tint(fx, 'rgba(255, 140, 200, 0.45)', 0.5, 80);
      emoji(fx, x, y, ['💖', '💕', '✨', '🌸', '💗'], { n: 34, speed: 11, gravity: 0.12 });
      fx.shower({ colors: ['#ffc6e8', '#ffb0d8', '#fff0f6'], shape: 'petal', n: 70, speed: [1, 2.5], size: [4, 7], life: [140, 200], gravity: 0.01, drift: 1.5 });
      fx.burst(x, y, { colors: ['#ffffff', '#ffd6ec', '#ff8ad8'], shape: 'star', n: 40, speed: 9, size: [3, 6] });
    },
  },
  {
    id: 'powerup', name: 'Not even my final form', kind: 'crit', tone: 'anime', banner: "This isn't even my final form", sub: 'power level: nat 20', look: 'anime power', sound: 'charge',
    show({ fx, x, y }) {
      for (let i = 0; i < 5; i++) setTimeout(() => fx.flash({ kind: 'ring', x, y, radius: 120 + i * 60, color: i % 2 ? '#7fd8ff' : '#ffe14a', life: 30, implode: true }), i * 140);
      setTimeout(() => {
        tint(fx, 'rgba(255, 240, 150, 0.9)', 0.8, 20);
        fx.flash({ kind: 'glow', x, y, radius: 380, color: 'rgba(255, 230, 90, 0.95)', life: 60 });
        fx.burst(x, y, { colors: ['#ffe14a', '#fff6b0', '#7fd8ff', '#ffffff'], shape: 'spark', n: 90, speed: 18, size: [10, 20], life: [16, 34], gravity: 0 });
        fx.shower({ colors: ['#ffe14a', '#fff6b0'], from: 'bottom', x, spread: 120, n: 60, speed: [6, 12], size: [2, 4], life: [40, 70], gravity: 0.02, glow: true, drift: 0.3 });
        shake();
      }, 750);
    },
  },
  {
    id: 'uwu', name: 'UwU', kind: 'crit', tone: 'anime', banner: 'UwU', sub: 'nat 20 desu~', look: 'anime', sound: 'nya',
    show({ fx, layer, x, y }) {
      sticker(layer, '😳', x, y, 'pop');
      emoji(fx, x, y, ['💕', '🐱', '🎀', '✨'], { n: 24, speed: 10 });
      fx.flash({ kind: 'glow', x, y, radius: 280, color: 'rgba(255, 150, 210, 0.7)', life: 60 });
    },
  },
  {
    id: 'tentacles', name: 'Not the tentacles', kind: 'fumble', tone: 'anime', banner: 'Oh no… not the tentacles', sub: 'nat 1 (｡•́︿•̀｡)', look: 'anime', sound: 'squelch',
    show({ fx }) {
      tint(fx, 'rgba(70, 0, 90, 0.6)', 0.6, 130);
      fx.shower({ colors: ['🐙', '🦑', '🐙'], shape: 'emoji', from: 'bottom', n: 16, speed: [2, 4], size: [22, 34], life: [110, 160], gravity: 0.01, drift: 0.6, spin: 0.03 });
      fx.shower({ colors: ['#b56bff', '#7d2a9a', '#e0a8ff'], shape: 'bubble', from: 'bottom', n: 40, speed: [1.5, 3.5], size: [3, 7], life: [90, 140], gravity: 0.01 });
    },
  },
  {
    id: 'nosebleed', name: 'Nosebleed', kind: 'fumble', tone: 'anime', banner: 'Critical nosebleed', sub: 'too lewd to hit', look: 'anime', sound: 'spurt',
    show({ fx, layer, x, y }) {
      sticker(layer, '😳', x, y, 'pop');
      setTimeout(() => {
        fx.burst(x, y + 10, { colors: ['🩸'], shape: 'emoji', n: 14, speed: 9, size: [8, 14], life: [50, 80], gravity: 0.4, glow: false });
        fx.burst(x, y + 10, { colors: ['#c4002a', '#ff2a4a'], shape: 'dot', n: 40, speed: 10, size: [2, 4], life: [30, 60], gravity: 0.4, glow: false });
      }, 300);
    },
  },
  {
    id: 'nani', name: 'NANI?!', kind: 'fumble', tone: 'anime', banner: 'NANI?!', sub: 'nat 1', look: 'anime shock', sound: 'sting',
    show({ fx, layer, x, y }) {
      tint(fx, 'rgba(0, 0, 0, 0.75)', 0.7, 70);
      for (let i = 0; i < 3; i++) setTimeout(() => fx.flash({ kind: 'ring', x, y, radius: 420 - i * 110, color: '#ff2a2a', life: 22, implode: true, mode: 'source-over' }), i * 260);
      setTimeout(() => sticker(layer, '😱', x, y, 'pop'), 520);
      setTimeout(shake, 520);
    },
  },
  {
    id: 'baka', name: 'B-baka!', kind: 'fumble', tone: 'anime', banner: 'B-baka!', sub: "it's not like I wanted a nat 1 or anything", look: 'anime', sound: 'slap',
    show({ fx, layer, x, y }) {
      sticker(layer, '🤚', x, y, 'slam');
      setTimeout(() => {
        emoji(fx, x, y, ['💢', '😤', '💢', '🙄'], { n: 18, speed: 10 });
        tint(fx, 'rgba(255, 60, 120, 0.4)', 0.5, 30);
        shake();
      }, 260);
    },
  },
];

/** The random choices for each setting, as shown in the tray; the other choices are the moments themselves (by id). */
export const RANDOM = { mixed: 'Random: anything', epic: 'Random: epic', silly: 'Random: silly', anime: 'Random: anime cringe' };

/** Each tone's heading in the tray's lists, in order. */
export const TONES = { epic: 'Epic', silly: 'Silly', anime: 'Anime cringe' };

const last = { crit: null, fumble: null };

/**
 * The moment for a natural 20 (kind "crit") or 1 ("fumble"). choice is the
 * player's setting: a moment's id (always that one), or one of RANDOM (one
 * of that flavour, not the one shown last time). Anything else means mixed.
 */
export function pickMoment(kind, choice = 'mixed') {
  const chosen = MOMENTS.find((m) => m.id === choice && m.kind === kind);
  if (chosen) return chosen;
  const all = MOMENTS.filter((m) => m.kind === kind && (choice in TONES ? m.tone === choice : true));
  const fresh = all.length > 1 ? all.filter((m) => m.id !== last[kind]) : all;
  const moment = fresh[Math.floor(Math.random() * fresh.length)];
  last[kind] = moment?.id ?? null;
  return moment;
}

/** Is this a choice the setting for kind can hold? */
export const validChoice = (kind, choice) => choice in RANDOM || MOMENTS.some((m) => m.id === choice && m.kind === kind);

/** Show a moment at (x, y): its effects and its banner. */
export function showMoment(moment, { fx, layer, x, y }) {
  moment.show({ fx, layer, x, y });
  banner(layer, moment.banner, moment.kind, { sub: moment.sub, look: moment.look });
}
