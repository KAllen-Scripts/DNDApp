/**
 * Sounds for the big dice moments, all made in the page with Web Audio
 * (oscillators, filtered noise): nothing is downloaded, so nothing has a
 * licence to worry about. Each sound is a function of (audio, start, out)
 * where out is the node to connect to. play(name) runs one.
 */

const rand = (a, b) => a + Math.random() * (b - a);

let audio = null;
let master = null;
let noiseBuffer = null;

/** The shared audio context and a gentle limiter in front of the speakers (made on first use). */
function context() {
  audio ??= new AudioContext();
  if (!master) {
    const limiter = audio.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 8;
    master = audio.createGain();
    master.gain.value = 0.8;
    master.connect(limiter).connect(audio.destination);
  }
  if (audio.state === 'suspended') audio.resume?.().catch(() => {});
  return audio;
}

/** Two seconds of white noise, made once. */
function noise(a) {
  if (!noiseBuffer) {
    noiseBuffer = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

/** A volume shape: quick rise to `volume`, hold, then fade out by `at + length`. */
function envelope(a, out, at, length, volume, attack = 0.01) {
  const gain = a.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + attack);
  gain.gain.setValueAtTime(volume, at + Math.max(attack, length * 0.6));
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  gain.connect(out);
  return gain;
}

/**
 * One note. freq can glide to `to`; vibrato wobbles it ([rate Hz, depth Hz]);
 * filter is [type, freq, q] (freq may be [from, to] to sweep).
 */
function tone(a, out, { freq, to = null, type = 'sine', at, length, volume = 0.1, attack = 0.01, vibrato = null, filter = null, detune = 0 }) {
  const osc = a.createOscillator();
  osc.type = type;
  osc.detune.value = detune;
  osc.frequency.setValueAtTime(freq, at);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, at + length);
  if (vibrato) {
    const lfo = a.createOscillator();
    const depth = a.createGain();
    lfo.frequency.value = vibrato[0];
    depth.gain.value = vibrato[1];
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(at);
    lfo.stop(at + length + 0.05);
  }
  let node = osc;
  if (filter) node = node.connect(makeFilter(a, filter, at, length));
  node.connect(envelope(a, out, at, length, volume, attack));
  osc.start(at);
  osc.stop(at + length + 0.05);
  return osc;
}

function makeFilter(a, [type, freq, q = 1], at, length) {
  const f = a.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  const [from, to] = [].concat(freq);
  f.frequency.setValueAtTime(from, at);
  if (to) f.frequency.exponentialRampToValueAtTime(to, at + length);
  return f;
}

/** A burst of filtered noise (whooshes, thunder, splats, crashes). */
function hiss(a, out, { at, length, volume = 0.2, filter = ['lowpass', 1000], attack = 0.005 }) {
  const src = a.createBufferSource();
  src.buffer = noise(a);
  src.loop = true;
  src.connect(makeFilter(a, filter, at, length)).connect(envelope(a, out, at, length, volume, attack));
  src.start(at, rand(0, 1));
  src.stop(at + length + 0.05);
}

const note = (n) => 440 * 2 ** ((n - 69) / 12); // MIDI number to Hz

export const SOUNDS = {
  // ----- nat 20, epic -----
  /** A rising chime (the original). */
  chime(a, t, out) {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => tone(a, out, { freq, type: 'triangle', at: t + i * 0.09, length: 0.7, volume: 0.09 }));
  },
  /** Two bright notes, for maxed damage. */
  twinkle(a, t, out) {
    [880, 1318.5].forEach((freq, i) => tone(a, out, { freq, type: 'triangle', at: t + i * 0.09, length: 0.7, volume: 0.09 }));
  },
  /** Ta-ta-ta-taaa on brass. */
  fanfare(a, t, out) {
    const brass = (n, at, length) => [0, 7, 12].forEach((step, i) => tone(a, out, { freq: note(n + step), type: 'sawtooth', at, length, volume: i ? 0.035 : 0.06, attack: 0.03, filter: ['lowpass', [700, 2600], 1], vibrato: length > 0.5 ? [5, 3] : null }));
    brass(60, t, 0.14);
    brass(60, t + 0.16, 0.14);
    brass(60, t + 0.32, 0.14);
    brass(67, t + 0.5, 1.3);
    brass(72, t + 0.5, 1.3);
  },
  /** A heavenly "aah": a wide chord, soft and slow. */
  choir(a, t, out) {
    for (const n of [57, 61, 64, 69, 73]) for (const d of [-9, 0, 9]) tone(a, out, { freq: note(n), type: 'sawtooth', detune: d, at: t, length: 2.4, volume: 0.012, attack: 0.5, filter: ['bandpass', 900, 1.2], vibrato: [4.5, 2] });
    tone(a, out, { freq: note(81), type: 'sine', at: t + 0.3, length: 2, volume: 0.03, attack: 0.4 });
  },
  /** A crack and a long rumble. */
  thunder(a, t, out) {
    hiss(a, out, { at: t, length: 0.25, volume: 0.5, filter: ['highpass', 1500] });
    hiss(a, out, { at: t + 0.05, length: 2.2, volume: 0.6, filter: ['lowpass', [400, 60], 0.8], attack: 0.08 });
  },
  /** A rushing whoosh of fire and a low roar. */
  roar(a, t, out) {
    hiss(a, out, { at: t, length: 1.4, volume: 0.35, filter: ['bandpass', [300, 1800], 1.5], attack: 0.3 });
    tone(a, out, { freq: 70, to: 45, type: 'sawtooth', at: t + 0.1, length: 1.4, volume: 0.1, attack: 0.2, filter: ['lowpass', 500], vibrato: [11, 6] });
  },

  // ----- nat 20, silly -----
  /** Three air-horn blasts. */
  airhorn(a, t, out) {
    [[0, 0.18], [0.24, 0.18], [0.48, 0.75]].forEach(([at, length]) => {
      for (const [freq, d] of [[466, 0], [466, 14], [700, -8], [933, 6]]) tone(a, out, { freq, type: 'sawtooth', detune: d, at: t + at, length, volume: 0.035, attack: 0.02, filter: ['lowpass', 3200] });
    });
  },
  /** A kazoo playing a victory tune. */
  kazoo(a, t, out) {
    [[67, 0.15], [67, 0.15], [67, 0.15], [72, 0.5], [71, 0.15], [72, 0.7]].reduce((at, [n, length]) => {
      tone(a, out, { freq: note(n), type: 'sawtooth', at, length, volume: 0.08, attack: 0.02, vibrato: [7, 6], filter: ['bandpass', 1300, 2.5] });
      return at + length + 0.04;
    }, t);
  },
  /** A riser, then the bass drops. */
  drop(a, t, out) {
    hiss(a, out, { at: t, length: 0.6, volume: 0.15, filter: ['highpass', [400, 6000]], attack: 0.5 });
    tone(a, out, { freq: 160, to: 38, type: 'sine', at: t + 0.6, length: 1.2, volume: 0.5, attack: 0.005 });
    tone(a, out, { freq: 80, to: 30, type: 'square', at: t + 0.6, length: 0.9, volume: 0.06, filter: ['lowpass', 300] });
  },
  /** Coins pouring out of a slot machine. */
  coins(a, t, out) {
    for (let i = 0; i < 14; i++) {
      const at = t + i * 0.07 + rand(0, 0.03);
      tone(a, out, { freq: note(i % 2 ? 88 : 83), type: 'square', at, length: 0.12, volume: 0.03 });
      tone(a, out, { freq: note(i % 2 ? 95 : 90), type: 'sine', at: at + 0.04, length: 0.25, volume: 0.03 });
    }
  },
  /** A wolf whistle: up, then up and down. */
  whistle(a, t, out) {
    tone(a, out, { freq: 900, to: 2400, type: 'sine', at: t, length: 0.3, volume: 0.14, attack: 0.03 });
    const osc = tone(a, out, { freq: 700, type: 'sine', at: t + 0.4, length: 0.7, volume: 0.14, attack: 0.03 });
    osc.frequency.linearRampToValueAtTime(2300, t + 0.65);
    osc.frequency.exponentialRampToValueAtTime(500, t + 1.1);
  },

  // ----- nat 1, epic -----
  /** A low thud (the original). */
  thud(a, t, out) {
    [110, 82.4].forEach((freq, i) => tone(a, out, { freq, type: 'sawtooth', at: t + i * 0.12, length: 0.5, volume: 0.12, attack: 0.02 }));
  },
  /** Glass shattering. */
  shatter(a, t, out) {
    hiss(a, out, { at: t, length: 0.5, volume: 0.4, filter: ['highpass', 3000] });
    for (let i = 0; i < 22; i++) tone(a, out, { freq: rand(2500, 7000), type: 'sine', at: t + rand(0, 0.6), length: rand(0.05, 0.25), volume: 0.03 });
  },
  /** A single deep bell. */
  bell(a, t, out) {
    [[1, 0.12, 4], [2, 0.06, 3], [2.4, 0.05, 2.5], [3, 0.04, 2], [4.2, 0.03, 1.5], [5.4, 0.02, 1]].forEach(([k, volume, length]) => tone(a, out, { freq: 98 * k, type: 'sine', at: t, length, volume, attack: 0.005 }));
    hiss(a, out, { at: t, length: 0.08, volume: 0.1, filter: ['bandpass', 2000, 2] });
  },
  /** A dissonant drone and a rising whisper. */
  curse(a, t, out) {
    for (const freq of [55, 77.8, 82.4]) tone(a, out, { freq, type: 'sawtooth', at: t, length: 2.2, volume: 0.05, attack: 0.4, filter: ['lowpass', [300, 900]], vibrato: [0.7, 2] });
    hiss(a, out, { at: t, length: 1.8, volume: 0.12, filter: ['bandpass', [600, 3000], 4], attack: 1 });
  },

  // ----- nat 1, silly -----
  /** Wah, wah, wah, waaaah. */
  trombone(a, t, out) {
    [[58, 0.38], [57, 0.38], [56, 0.38], [55, 1.3]].reduce((at, [n, length], i) => {
      tone(a, out, { freq: note(n), type: 'sawtooth', at, length, volume: 0.09, attack: 0.04, filter: ['lowpass', [500, 1500], 2], vibrato: i === 3 ? [6, 4] : null });
      return at + length + 0.06;
    }, t);
  },
  /** A long, wobbly fart. */
  fart(a, t, out) {
    const length = rand(0.7, 1.1);
    const osc = tone(a, out, { freq: 95, type: 'sawtooth', at: t, length, volume: 0.35, attack: 0.03, filter: ['lowpass', 380, 3] });
    const wobble = new Float32Array(24).map((_, i) => rand(55, 120) * (1 - i / 48));
    osc.frequency.cancelScheduledValues(t);
    osc.frequency.setValueCurveAtTime(wobble, t, length);
    // The flutter: a fast throb on the volume.
    const lfo = a.createOscillator();
    const throb = a.createGain();
    const depth = a.createGain();
    lfo.frequency.value = rand(18, 28);
    depth.gain.value = 0.5;
    throb.gain.value = 0.5;
    lfo.connect(depth).connect(throb.gain);
    lfo.start(t);
    lfo.stop(t + length + 0.05);
    throb.connect(out);
    hiss(a, throb, { at: t, length, volume: 0.25, filter: ['bandpass', 160, 2] });
    tone(a, out, { freq: 300, to: 520, type: 'square', at: t + length, length: 0.12, volume: 0.04, filter: ['lowpass', 900] }); // the squeak at the end
  },
  /** A clown's bike horn, twice. */
  honk(a, t, out) {
    for (const at of [t, t + 0.3]) for (const d of [0, 25]) tone(a, out, { freq: 420, to: 360, type: 'square', detune: d, at, length: 0.22, volume: 0.06, filter: ['bandpass', 1100, 1.5] });
  },
  /** Bonk. */
  bonk(a, t, out) {
    tone(a, out, { freq: 700, to: 120, type: 'sine', at: t, length: 0.18, volume: 0.45, attack: 0.002 });
    hiss(a, out, { at: t, length: 0.05, volume: 0.3, filter: ['bandpass', 1800, 3] });
    tone(a, out, { freq: 250, to: 500, type: 'triangle', at: t + 0.2, length: 0.45, volume: 0.08, vibrato: [14, 40] }); // boing
  },
  /** Crickets in an awkward silence. */
  crickets(a, t, out) {
    for (let chirp = 0; chirp < 6; chirp++) {
      const at = t + 0.2 + chirp * 0.42 + (chirp % 2) * 0.1;
      for (let p = 0; p < 3; p++) tone(a, out, { freq: 4400 + (chirp % 2) * 300, type: 'sine', at: at + p * 0.045, length: 0.03, volume: 0.025, attack: 0.004 });
    }
  },
  /** A wet splat. */
  splat(a, t, out) {
    hiss(a, out, { at: t, length: 0.3, volume: 0.5, filter: ['lowpass', [1800, 200], 2] });
    tone(a, out, { freq: 220, to: 50, type: 'sine', at: t, length: 0.25, volume: 0.3 });
  },
  /** A sinking "bwomp bwomp". */
  bwomp(a, t, out) {
    for (const [at, from, to] of [[0, 300, 200], [0.35, 220, 90]]) tone(a, out, { freq: from, to, type: 'square', at: t + at, length: 0.32, volume: 0.06, filter: ['lowpass', 1200] });
  },

  // ----- anime cringe -----
  /** A magical-girl sparkle: a glissando up and a shower of bells. */
  sparkle(a, t, out) {
    tone(a, out, { freq: 600, to: 2400, type: 'sine', at: t, length: 0.4, volume: 0.07, attack: 0.02 });
    [76, 79, 83, 86, 88, 91, 95].forEach((n, i) => tone(a, out, { freq: note(n), type: 'triangle', at: t + 0.3 + i * 0.06, length: 0.6, volume: 0.05 }));
  },
  /** Powering up: a long rising scream of a note, then a boom. */
  charge(a, t, out) {
    tone(a, out, { freq: 90, to: 900, type: 'sawtooth', at: t, length: 0.75, volume: 0.06, attack: 0.1, filter: ['lowpass', [400, 4000]], vibrato: [9, 12] });
    hiss(a, out, { at: t, length: 0.75, volume: 0.12, filter: ['bandpass', [300, 4000], 2], attack: 0.6 });
    tone(a, out, { freq: 110, to: 35, type: 'sine', at: t + 0.75, length: 1, volume: 0.5, attack: 0.005 });
    hiss(a, out, { at: t + 0.75, length: 1.2, volume: 0.4, filter: ['lowpass', [2000, 100]] });
  },
  /** A tiny "nya": a high blip that bends up and down. */
  nya(a, t, out) {
    for (const at of [0, 0.32]) {
      const osc = tone(a, out, { freq: 700, type: 'triangle', at: t + at, length: 0.26, volume: 0.1, attack: 0.02, filter: ['bandpass', 1500, 1.5] });
      osc.frequency.linearRampToValueAtTime(1100, t + at + 0.08);
      osc.frequency.exponentialRampToValueAtTime(800, t + at + 0.26);
    }
  },
  /** A wet, wobbly squelch. */
  squelch(a, t, out) {
    for (const at of [0, 0.45, 0.8]) {
      tone(a, out, { freq: rand(140, 200), to: rand(50, 70), type: 'sawtooth', at: t + at, length: 0.35, volume: 0.18, filter: ['lowpass', [900, 200], 6], vibrato: [16, 20] });
      hiss(a, out, { at: t + at, length: 0.2, volume: 0.15, filter: ['bandpass', [1200, 300], 3] });
    }
  },
  /** A comic spurt. */
  spurt(a, t, out) {
    hiss(a, out, { at: t + 0.3, length: 0.35, volume: 0.35, filter: ['bandpass', [3000, 800], 1.5] });
    tone(a, out, { freq: 1200, to: 300, type: 'square', at: t + 0.3, length: 0.25, volume: 0.04, filter: ['lowpass', 2000] });
  },
  /** A dramatic sting: dun, dun, DUUUN. */
  sting(a, t, out) {
    [[0, 0.22], [0.26, 0.22], [0.52, 1.4]].forEach(([at, length], i) => {
      for (const n of i < 2 ? [38, 50] : [37, 49, 52]) tone(a, out, { freq: note(n), type: 'sawtooth', at: t + at, length, volume: 0.06, attack: 0.01, filter: ['lowpass', 1400], vibrato: i === 2 ? [5, 2] : null });
    });
    hiss(a, out, { at: t + 0.52, length: 1, volume: 0.15, filter: ['lowpass', 300] });
  },
  /** A slap. */
  slap(a, t, out) {
    hiss(a, out, { at: t + 0.25, length: 0.12, volume: 0.6, filter: ['highpass', 1200], attack: 0.001 });
    tone(a, out, { freq: 300, to: 120, type: 'sine', at: t + 0.25, length: 0.1, volume: 0.25, attack: 0.001 });
  },
};

/** Play a named sound now (or `delay` seconds from now). No audio here: nothing. */
export function play(name, delay = 0) {
  try {
    const a = context();
    SOUNDS[name]?.(a, a.currentTime + 0.02 + delay, master);
  } catch { /* no audio: fine */ }
}

// ---------- voice lines ----------
// Each moment's character: a spoken line in dice/voices/<moment id>.mp3, made
// with the Kokoro text-to-speech model (Apache-2.0) and given its character
// (pitch, echo, crunch) with ffmpeg; the script that makes them and every
// line's words are in docs/spec/dice.md. A line's own silence at the start
// times it against the moment's sound effect.
const voices = new Map(); // id -> Promise of an AudioBuffer (or null where it couldn't load)

/** Fetch and decode a moment's voice line (once). */
export function loadVoice(id) {
  if (!voices.has(id)) {
    voices.set(id, (async () => {
      try {
        const res = await fetch(`/dice/voices/${id}.mp3`);
        if (!res.ok) return null;
        return await context().decodeAudioData(await res.arrayBuffer());
      } catch {
        return null;
      }
    })());
  }
  return voices.get(id);
}

/** Say a moment's line, with the sound effect started at the same moment. Fine without one. */
export async function sayVoice(id) {
  try {
    const buffer = await loadVoice(id);
    if (!buffer) return;
    const a = context();
    const src = a.createBufferSource();
    const gain = a.createGain();
    src.buffer = buffer;
    gain.gain.value = 1.1;
    src.connect(gain).connect(master);
    src.start(a.currentTime + 0.02);
  } catch { /* no audio: fine */ }
}
