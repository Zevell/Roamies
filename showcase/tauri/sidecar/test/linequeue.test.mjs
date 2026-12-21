// The spoken-line queue (the voice cooldown): bursts of lines never pile up — the newest is the one heard,
// nothing waits too long, and lines at a normal pace go straight out exactly as before. Lines still queued when the
// reply's words are all said are flushed and spoken rather than dropped: the reply is heard to its last sentence.
import assert from 'node:assert/strict';
import { createSpeaker, lineGate, LINE_CAP, LINE_STALE_MS } from '../speaker.mjs';

// A FishVoice stand-in the test drives by hand.
const made = [];
class FakeVoice {
  constructor(o) { Object.assign(this, o); this.said = []; this.ended = false; this.aborted = false; made.push(this); }
  open() { return this; }
  say(s) { this.said.push(s); }
  end() { this.ended = true; }
  abort() { this.aborted = true; }
  rebind(cbs) { Object.assign(this, cbs); return true; }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const setup = (more = {}) => {
  made.length = 0;
  const out = [];
  const sp = createSpeaker({ emit: (m) => out.push(m), FishVoiceImpl: FakeVoice, account: async () => ({ ok: true, credit: 5 }), beatPhrases: [], bundled: () => null, ...more });
  return { sp, out };
};

{ // The gate on its own: at most LINE_CAP lines go out before audio; the rest wait, oldest dropped first.
  const sent = [];
  let t = 0;
  const g = lineGate({ now: () => t, send: (s) => sent.push(s) });
  assert.equal(g.say('a'), true, 'the first goes straight out');
  assert.equal(g.say('b'), true, 'the second goes straight out (the cap is 2 in flight)');
  assert.equal(g.say('c'), false, 'the third waits');
  assert.equal(g.say('d'), false, 'the fourth waits');
  assert.equal(g.say('e'), false, 'the fifth waits');
  assert.deepEqual(sent, ['a', 'b'], 'nothing else has been sent');
  assert.equal(g.held, LINE_CAP, 'the queue holds at most the cap');
  assert.equal(g.dropped, 1, 'the oldest queued line (c) was dropped for the newest');
  g.audio(); // audio for the newest in-flight line: earlier ones are done, one slot frees
  assert.deepEqual(sent, ['a', 'b', 'd'], 'the queued line goes out when a slot frees');
  g.audio();
  assert.deepEqual(sent, ['a', 'b', 'd', 'e'], 'the next queued line goes out with the next slot');
  g.audio(); g.audio();
  assert.deepEqual(sent, ['a', 'b', 'd', 'e'], 'no more queued lines: nothing more goes out');
  g.clear();
  assert.equal(g.held, 0); assert.equal(g.flying, 0);
}

{ // A queued line that waits past LINE_STALE_MS is dropped instead of spoken.
  const sent = [];
  let t = 1000;
  const g = lineGate({ now: () => t, send: (s) => sent.push(s) });
  g.say('a'); g.say('b');
  g.say('first'); g.say('old'); // both queued at t=1000
  g.audio(); // a slot frees: 'first' goes out, 'old' still waits
  t += LINE_STALE_MS + 1;
  g.audio(); // 'old' has waited too long
  assert.deepEqual(sent, ['a', 'b', 'first'], 'the stale line is dropped, not spoken');
  assert.equal(g.dropped, 1);
}

{ // Lines at a normal pace never wait: each goes out as it is said, in order.
  const sent = [];
  let t = 0;
  const g = lineGate({ now: () => t, send: (s) => sent.push(s) });
  for (const line of ['one.', 'two.', 'three.', 'four.']) {
    assert.equal(g.say(line), true, line + ' goes straight out');
    t += 5000; // five seconds between lines: the audio for each has long arrived
    g.audio();
  }
  assert.deepEqual(sent, ['one.', 'two.', 'three.', 'four.']);
  assert.equal(g.dropped, 0, 'nothing is dropped');
}

{ // A reply in the speaker: a burst caps the queue mid-stream, but when the reply's words are all said the queued
  // last sentences are flushed and spoken instead of dropped.
  const { sp } = setup();
  sp.setKey('k'); await tick();
  const r = sp.start();
  for (const line of ['First.', 'Second.', 'Third.', 'Fourth.', 'Fifth.']) r.say(line);
  assert.deepEqual(made.at(-1).said, ['First.', 'Second.'], 'only the cap went to the service mid-burst');
  r.end();
  const v = made.at(-1);
  assert.deepEqual(v.said, ['First.', 'Second.', 'Fourth.', 'Fifth.'], 'the reply ending flushes its queued last sentences');
  v.onAudio(new Uint8Array([0, 0]));
  assert.deepEqual(v.said, ['First.', 'Second.', 'Fourth.', 'Fifth.'], 'nothing more goes out: the queue is empty');
  v.onEnd();
}

{ // A reply that ends with lines still queued: they are flushed and spoken (the reply is heard to its end), and it
  // ends cleanly.
  const { sp, out } = setup();
  sp.setKey('k'); await tick();
  const r = sp.start();
  r.say('A.'); r.say('B.'); r.say('C.');
  r.end();
  const v = made.at(-1);
  assert.deepEqual(v.said, ['A.', 'B.', 'C.'], 'the queued last sentence is flushed, not dropped');
  v.onEnd(); // the reply ends cleanly
  assert.deepEqual(out.at(-1), { kind: 'speech', id: r.id, end: true }); // clean end
}

{ // A stopped reply (barge-in) takes its queued lines with it: the next reply starts clean.
  const { sp } = setup();
  sp.setKey('k'); await tick();
  const a = sp.start();
  a.say('Old one.'); a.say('Also old.'); a.say('Queued.');
  const va = made.at(-1);
  assert.deepEqual(va.said, ['Old one.', 'Also old.']);
  const b = sp.start(); // stops the first reply
  assert.ok(va.aborted, 'the stopped reply\'s socket is aborted');
  b.say('New.');
  assert.deepEqual(made.at(-1).said, ['New.'], "the stopped reply's queued line is never spoken");
  made.at(-1).onAudio(new Uint8Array([0, 0])); made.at(-1).onEnd();
}

console.log('linequeue: ok');