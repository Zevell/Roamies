// Spoken replies' playback (showcase/roamies/voice-out.js): late chunks grow the cushion on every platform, the
// context uses the device rate, and chunks are resampled/joined into one continuous stream without per-chunk fades.
// The mic also waits 1.5 s after the last chunk, so late chunks cannot open it mid-sentence.
// Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const noop = () => {};
const src = fs.readFileSync(new URL('../../../roamies/voice-out.js', import.meta.url), 'utf8');
const chunk = Buffer.alloc(4410 * 2).toString('base64'); // 0.1 s at 44.1 kHz
// A player with its own clock; starts: when each chunk was scheduled to play.
function player(linux, sampleRate = 44100) {
  const clock = { t: 0 }, wall = { t: 1e6 }, starts = [], ctxOpts = [], gains = [], buffers = [];
  class AudioContext {
    constructor(opts = {}) { ctxOpts.push(opts); this.state = 'running'; this.destination = {}; this.sampleRate = sampleRate; }
    get currentTime() { return clock.t; }
    resume() {}
    createGain() {
      const g = { gain: { value: 1, events: [], cancelScheduledValues: noop, setValueAtTime(v, t) { this.events.push(['set', v, t]); }, linearRampToValueAtTime(v, t) { this.events.push(['ramp', v, t]); } }, connect: noop };
      gains.push(g); return g;
    }
    createAnalyser() { return { connect: noop, getFloatTimeDomainData: noop }; }
    createBuffer(_c, n, rate) {
      const b = { duration: n / rate, rate, data: new Float32Array(n), getChannelData() { return b.data; } };
      buffers.push(b); return b;
    }
    createBufferSource() { return { connect: noop, disconnect: noop, stop: noop, start(at) { starts.push({ at, d: this.buffer.duration, source: this, buffer: this.buffer }); } }; }
  }
  const window = { Roamie: {}, ...(linux ? { ROAMIE_LINUX: 'x11' } : {}) };
  // The wall clock is the test's own, so the wait before finished() can be stepped through.
  vm.runInNewContext(src, { window, AudioContext, Float32Array, Math, Set, Date: { now: () => wall.t }, atob: (s) => Buffer.from(s, 'base64').toString('latin1') });
  const out = window.Roamie.voiceOut;
  const at = (t, id) => { clock.t = t; out.handle({ id, rate: 44100, pcm: chunk }); return starts.at(-1).at - t; };
  // Silence between chunks, from the nth one on.
  const gaps = (from) => { let g = 0; for (let i = from + 1; i < starts.length; i++) g += Math.max(0, starts[i].at - (starts[i - 1].at + starts[i - 1].d)); return g; };
  return { out, at, gaps, starts, clock, wall, ctxOpts, gains, buffers };
}
// Chunks that start exactly where the one before them ends: nothing silent between them.
const joined = (p) => p.starts.reduce((n, s, i) => n + (i && Math.abs(s.at - (p.starts[i - 1].at + p.starts[i - 1].d)) < 1e-9 ? 1 : 0), 0);
// A stream in bursts: chunks come in clumps that arrive together, a pause between clumps, every second pause late.
// Arrivals only move forward, as an audio clock does.
const bursty = (p, id, t0) => { let t = t0; for (let i = 0; i < 40; i++) { p.at(t, id); t += i % 8 === 7 ? (i % 16 === 7 ? 0.8 : 1) : 0.001; } };

{ // On time, back to back: no gaps, and the cushion stays small.
  const p = player(true);
  for (let i = 0; i < 10; i++) p.at(i * 0.1, 'a');
  assert.ok(p.gaps(0) < 1e-9); assert.equal(p.out.lead(), 0.12);
}
{ // In bursts: the cushion grows to cover the late clumps, and the stream still joins up.
  const p = player(true);
  bursty(p, 'b', 0);
  assert.ok(p.gaps(0) < 0.8, `bursty stream: ${p.gaps(0).toFixed(2)} s of gaps in a 4.5 s stream`);
  assert.ok(p.out.lead() > 0.12 && p.out.lead() <= 1);
  assert.ok(joined(p) > 30, `only ${joined(p)} of 39 chunks join up`);
  // A new reply's first chunk still starts on the usual cushion; a long pause (a tool running) doesn't grow it.
  const grown = p.out.lead();
  assert.ok(Math.abs(p.at(20, 'c') - 0.12) < 1e-9, 'first chunk on the usual cushion');
  assert.ok(Math.abs(p.at(23, 'c') - 0.12) < 1e-9, 'after a long pause too');
  assert.equal(p.out.lead(), grown);
  // Replies with nothing late ease it back down.
  for (const [i, id] of ['d', 'e', 'f'].entries()) p.at(30 + i * 5, id);
  assert.ok(p.out.lead() < grown);
}
{ // Elsewhere (Windows/macOS): the same bursts also grow the cushion, and still join up.
  const p = player(false);
  bursty(p, 'b', 0);
  assert.ok(p.gaps(0) < 0.8, `bursty stream: ${p.gaps(0).toFixed(2)} s of gaps in a 4.5 s stream`);
  assert.ok(p.out.lead() > 0.12 && p.out.lead() <= 1);
  assert.ok(joined(p) > 30, `only ${joined(p)} of 39 chunks join up`);
}
{ // The mic waits: finished() stays false until 1.5 s after the last chunk arrived, so a chunk that turns up after
  // the stream's end marker cannot make auto-listen open mid-sentence.
  const p = player(false);
  p.at(0, 'a');
  p.out.handle({ id: 'a', end: true, chars: 40 });
  p.clock.t += 5; // the audio has played out
  assert.ok(!p.out.finished('a'), 'a late chunk may still be on the way');
  p.wall.t += 1500;
  assert.ok(!p.out.finished('a'), 'the wait is 1.5 s, not less');
  p.wall.t += 1;
  assert.ok(p.out.finished('a'));
}
{ // The context uses the device's own rate (not a forced 44.1 kHz) and asks for a larger playback buffer.
  const p = player(false);
  p.at(0, 'a');
  assert.equal(p.ctxOpts.length, 1);
  assert.equal(p.ctxOpts[0].sampleRate, undefined, 'device rate, not forced 44.1 kHz');
  assert.equal(p.ctxOpts[0].latencyHint, 'playback');
}
{ // Adjacent chunks stay back to back, and only the first one fades in: no gain dip at chunk joins.
  const p = player(false);
  for (let i = 0; i < 4; i++) p.at(i * 0.1, 'a');
  for (let i = 1; i < p.starts.length; i++) {
    const prev = p.starts[i - 1], cur = p.starts[i];
    assert.ok(Math.abs((prev.at + prev.d) - cur.at) < 1e-9, 'chunk starts as the last one ends');
  }
  const sourceGains = p.gains.slice(2); // gains[0] and [1] are the shared output and volume gains
  assert.equal(sourceGains.length, 4);
  assert.deepEqual(sourceGains[0].gain.events.map(([k]) => k), ['set', 'ramp'], 'first chunk fades in');
  assert.deepEqual(sourceGains[0].gain.events[0].slice(0, 2), ['set', 0]);
  for (const g of sourceGains.slice(1)) assert.deepEqual(g.gain.events, [], 'chunks that join up have no fade');
}
{ // VoiceStudio 24 kHz chunks into a 44.1 kHz context are resampled as one continuous waveform, not per chunk.
  const p = player(false, 48000);
  const N = 240; // 120 samples per chunk at 24 kHz = 10 ms
  const pcmAt = (from, n) => {
    const b = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round((from + i - N / 2) * 100), i * 2);
    return b.toString('base64');
  };
  p.out.handle({ id: 'v', rate: 24000, pcm: pcmAt(0, N / 2) });
  p.out.handle({ id: 'v', rate: 24000, pcm: pcmAt(N / 2, N / 2) });
  assert.equal(p.buffers.length, 2);
  for (const b of p.buffers) assert.equal(b.rate, 48000, 'buffers are at the context rate');
  const all = [...p.buffers[0].data, ...p.buffers[1].data];
  assert.ok(Math.abs(all.length - 480) <= 2, `about 480 samples, got ${all.length}`);
  assert.ok(all[1] > all[0], 'ramp rises');
  const jumps = [];
  for (let i = 1; i < all.length; i++) jumps.push(all[i] - all[i - 1]);
  const avg = jumps.reduce((a, b) => a + b, 0) / jumps.length;
  for (const j of jumps) assert.ok(Math.abs(j - avg) < 0.01, 'no discontinuity at the chunk join');
  // The second chunk joins the first with no gain events (flat gain).
  const sourceGains = p.gains.slice(2);
  assert.equal(sourceGains.length, 2);
  assert.deepEqual(sourceGains[1].gain.events, []);
}
{ // A chunk after the audio ran out starts fresh after the cushion and still fades in (no click at the restart).
  const p = player(false);
  p.at(0, 'a');
  const t = 2, start = p.at(t, 'a');
  assert.ok(Math.abs(start - 0.12) < 1e-9, 'restarts on the cushion');
  const g = p.gains.at(-1);
  assert.equal(g.gain.events[0][1], 0, 'fades in from zero');
}
for (const linux of [true, false]) {
  const { out, at, starts, clock, wall } = player(linux);
  for (const count of [1, 2, 3, 5, 8, 12, 19, 30, 64, 100, 150, 300]) {
    const id = `reply-${count}`, from = starts.length;
    out.handle({ id, feel: 'happy' });
    out.handle({ id, at: 7, feel: 'calm' });
    let ended = from;
    const check = t => {
      clock.t = t;
      let heard = 0;
      for (const { at, d } of starts.slice(from)) heard += Math.max(0, Math.min(d, t - at));
      while (ended < starts.length && starts[ended].at + starts[ended].d <= t) starts[ended++].source.onended();
      const feel = ended === starts.length ? null : heard * out.cps() >= 7 ? 'calm' : 'happy';
      assert.equal(out.feel(), feel);
      assert.equal(out.played(), heard);
      assert.equal(out.feel(), feel);
    };
    for (let i = 0; i < count; i++) {
      at(clock.t, id);
      check(clock.t + 0.03);
      check(clock.t + (i % 13 === 6 ? 1.8 : i % 5 === 2 ? 0.21 : 0.04));
    }
    out.handle({ id, end: true, chars: count * 2 });
    check(starts.at(-1).at + 2);
    assert.ok(!out.finished(id), 'chunks can still be arriving');
    wall.t += 1501;
    assert.ok(out.finished(id));
  }
  at(clock.t, 'old'); at(clock.t, 'old');
  const tail = starts.slice(-2);
  clock.t += 0.17;
  assert.ok(out.played() > 0);
  at(clock.t, 'replacement');
  for (const { source } of tail.reverse()) source.onended();
  assert.equal(out.played(), 0);
  assert.ok(out.playing());
  out.stop();
  assert.equal(out.played(), null);
  assert.ok(!out.finished('replacement'), 'the mic waits out late chunks');
  wall.t += 1501;
  assert.ok(out.finished('replacement'));
}
console.log('voiceout tests: passed');
