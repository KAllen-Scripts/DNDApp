/**
 * The big dice moments (dice/moments.js) and their sounds (dice/sounds.js):
 * each natural 20 and 1 has epic and silly ones, the setting picks between
 * them, and every sound plays on a stand-in for Web Audio that refuses what a
 * browser would (a ramp to zero, a curve over other changes).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOMENTS, RANDOM, pickMoment, validChoice } from '../public/dice/moments.js';
import { SOUNDS, play } from '../public/dice/sounds.js';

test('dice-moments: natural 20s and 1s each have epic and silly moments, all with a banner and a sound that exists', () => {
  for (const kind of ['crit', 'fumble']) {
    for (const tone of ['epic', 'silly', 'anime']) assert.ok(MOMENTS.filter((m) => m.kind === kind && m.tone === tone).length >= 3, `${kind} ${tone}`);
  }
  assert.equal(new Set(MOMENTS.map((m) => m.id)).size, MOMENTS.length, 'ids are unique');
  for (const m of MOMENTS) {
    assert.ok(m.banner && m.name, m.id);
    assert.equal(typeof m.show, 'function', m.id);
    assert.ok(m.sound in SOUNDS, `${m.id}'s sound ${m.sound}`);
  }
});

test('dice-moments: the setting picks epic, silly or both, never the same one twice in a row', () => {
  for (const flavour of Object.keys(RANDOM)) {
    for (const kind of ['crit', 'fumble']) {
      let before = null;
      const seen = new Set();
      for (let i = 0; i < 200; i++) {
        const m = pickMoment(kind, flavour);
        assert.equal(m.kind, kind);
        if (flavour !== 'mixed') assert.equal(m.tone, flavour);
        assert.notEqual(m.id, before);
        before = m.id;
        seen.add(m.tone);
      }
      if (flavour === 'mixed') assert.deepEqual([...seen].sort(), ['anime', 'epic', 'silly']);
    }
  }
  assert.equal(pickMoment('crit', 'nonsense').kind, 'crit', 'an unknown setting means both');
});

test('dice-moments: one picked by name always shows, and only for its own kind', () => {
  for (const m of MOMENTS) {
    for (let i = 0; i < 3; i++) assert.equal(pickMoment(m.kind, m.id).id, m.id);
    const other = m.kind === 'crit' ? 'fumble' : 'crit';
    assert.equal(pickMoment(other, m.id).kind, other, `${m.id} isn't a ${other}`);
    assert.ok(validChoice(m.kind, m.id) && !validChoice(other, m.id));
  }
});

/** Just enough of Web Audio to run the sounds, failing where a browser would throw. */
function fakeAudio() {
  const made = { notes: 0 };
  const param = (value = 0) => {
    const events = [];
    return {
      value,
      setValueAtTime(v, t) { events.push(t); },
      linearRampToValueAtTime(v, t) { events.push(t); },
      exponentialRampToValueAtTime(v, t) {
        assert.ok(v > 0, 'an exponential ramp to zero throws in a browser');
        events.push(t);
      },
      cancelScheduledValues(t) { for (let i = events.length - 1; i >= 0; i--) if (events[i] >= t) events.splice(i, 1); },
      setValueCurveAtTime(curve, t, length) {
        assert.ok(!events.some((e) => e >= t && e <= t + length), 'a value curve over other changes throws in a browser');
        events.push(t, t + length);
      },
    };
  };
  const node = (extra) => ({ connect: (next) => next, ...extra });
  class FakeAudioContext {
    currentTime = 0;
    sampleRate = 8000;
    destination = node();
    state = 'running';
    createOscillator() { made.notes++; return node({ type: 'sine', detune: param(), frequency: param(440), start() {}, stop() {} }); }
    createGain() { return node({ gain: param(1) }); }
    createBiquadFilter() { return node({ type: 'lowpass', Q: param(1), frequency: param(350) }); }
    createDynamicsCompressor() { return node({ threshold: param(), ratio: param() }); }
    createBufferSource() { return node({ buffer: null, loop: false, start() {}, stop() {} }); }
    createBuffer(channels, length) { const data = new Float32Array(length); return { getChannelData: () => data }; }
  }
  return { FakeAudioContext, made };
}

test('dice-moments: every sound plays without an error a browser would raise', () => {
  const { FakeAudioContext, made } = fakeAudio();
  const before = globalThis.AudioContext;
  globalThis.AudioContext = FakeAudioContext;
  try {
    const a = new FakeAudioContext();
    for (const [name, sound] of Object.entries(SOUNDS)) {
      const notes = made.notes;
      assert.doesNotThrow(() => sound(a, 0.02, a.destination), name);
      assert.ok(made.notes > notes || name === 'thunder' || name === 'splat' || name === 'shatter', `${name} makes a sound`);
    }
    play('chime'); // through the shared context
    play('no such sound'); // does nothing
  } finally {
    globalThis.AudioContext = before;
  }
});
