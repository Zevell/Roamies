// The voice gate (voicegate.mjs) and the voice cooldown (speaker.mjs): the first clip is synthesized and heard to the
// end; anything the model wants to say while the voice is busy is refused at once - never queued, never delayed, never
// cutting the clip that plays - and the model is told what was refused and for how long to wait, so it decides whether
// a more meaningful update is worth sending later.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSpeaker, COOLDOWN_LEAD_MS, GENERATION_ESTIMATE_MS, SPEECH_MS_PER_CHAR } from '../speaker.mjs';
import { createVoiceGate, voiceNoticeText, waitVoice, REJECTED_CHARS } from '../voicegate.mjs';
import { ReplyStream } from '../reply.mjs';
import { forDisk, isUserRequest } from '../store.mjs';

// A gate over a voice the test listens to and a clock it moves. `play(ms)` is audio that will play for ms.
const gateSetup = () => {
  const said = [], logs = [];
  let t = 0, endsAt = 0;
  const voice = { say: (s) => said.push(s), end() {}, abort() {} };
  const gate = createVoiceGate({ voice: () => voice, cooldown: () => Math.max(0, endsAt - t), log: (kind, data) => logs.push([kind, data]), keepAlive: () => {} });
  return { gate, said, logs, play: (ms) => { endsAt = t + ms; }, advance: (ms) => { t += ms; } };
};

{ // The first clip is heard; the next turn's clip is refused at once, with a notice naming it. Nothing is queued.
  const { gate, said, logs, play } = gateSetup();
  gate.begin({ speaking: true }); // a request whose voice opened: the voice was free
  assert.equal(gate.busy(), false);
  assert.equal(gate.send('Found the file. It is 4 MB.'), true);
  assert.deepEqual(said, ['Found the file. It is 4 MB.'], 'the first clip goes out');
  play(5000); // its audio is playing for five seconds
  assert.equal(gate.busy(), true);

  gate.newTurn(); // the model's next turn (its tool results came back) wants to say something else
  assert.equal(gate.blocked, false, 'nothing is refused until the model tries to speak');
  assert.equal(gate.send('And a second thing.'), false, 'refused at once: not queued, not delayed');
  assert.deepEqual(said, ['Found the file. It is 4 MB.'], 'the clip that is playing is not replaced, and nothing waits');
  assert.equal(gate.blocked, true, 'the refused turn is not drawn either');
  assert.deepEqual(logs, [['voice_rejected', { waitMs: 5000 }]], 'one rejection is logged, with the time left');

  const notice = gate.takeNotice();
  assert.match(notice, /^Voice request rejected:/);
  assert.match(notice, /Wait 5 seconds before your next voice request/);
  assert.match(notice, /The rejected message: "And a second thing\."/);
  assert.equal(gate.takeNotice(), null, 'the model is told once');
}

{ // A request that starts while the voice is busy gets no voice at all: the clip that plays is never cut.
  const { gate, said, play } = gateSetup();
  play(3000); // the previous reply is still being said
  gate.begin({ speaking: true, refused: true }); // sidekick.mjs opened no voice for this request
  assert.equal(gate.blocked, true, 'refused before it starts: nothing of it is drawn');
  assert.equal(gate.send('Something about the download.'), false);
  assert.deepEqual(said, [], 'nothing was said, and nothing is held back to say later');
  assert.match(gate.takeNotice(), /The rejected message: "Something about the download\."/);
}

{ // No automatic requeueing: when the audio ends the refused words are not said by themselves. The model decides.
  const { gate, said, play, advance } = gateSetup();
  gate.begin({ speaking: true });
  gate.send('First.'); play(2000);
  gate.newTurn();
  assert.equal(gate.send('Second.'), false);
  advance(1999);
  assert.equal(gate.blocked, true, 'still the refused turn: its words stay unspoken');
  advance(2);
  assert.equal(gate.busy(), false, 'the audio has played out');
  assert.deepEqual(said, ['First.'], 'the refused line was never spoken');
  gate.newTurn(); // the next model turn is decided afresh, now that the voice is free
  assert.equal(gate.send('The download finished.'), true);
  assert.deepEqual(said, ['First.', 'The download finished.']);
}

{ // Every sentence of one model turn belongs to that turn and goes out in order: a reply is one clip, in pieces.
  const { gate, said, play } = gateSetup();
  gate.begin({ speaking: true });
  assert.equal(gate.send('One.'), true);
  assert.equal(gate.send('Two.'), true, 'the same turn keeps speaking while its own audio plays');
  assert.equal(gate.send('Three.'), true);
  assert.deepEqual(said, ['One.', 'Two.', 'Three.']);
  play(4000);
  gate.newTurn();
  assert.equal(gate.send('Four.'), false, 'a later turn is refused while that audio plays');
}

{ // With voice replies off nothing is ever refused: the reply is text, and the model is not told about a refusal.
  const { gate, said } = gateSetup();
  gate.begin({ speaking: false });
  assert.equal(gate.blocked, false);
  assert.equal(gate.send('Text only.'), false);
  assert.equal(gate.pending, false);
  assert.deepEqual(said, []);
}

{ // A long refusal quotes only its start, so one lost ramble cannot flood the context.
  const long = 'x'.repeat(REJECTED_CHARS + 500);
  const text = voiceNoticeText(7, long);
  assert.match(text, /Wait 7 seconds/);
  assert.ok(text.includes('x'.repeat(REJECTED_CHARS)), 'the notice quotes the start of what was refused');
  assert.ok(!text.includes('x'.repeat(REJECTED_CHARS + 1)), 'and not all of it');
  assert.match(voiceNoticeText(1, ''), /\(no words\)/);
}

{ // The notice for a provider that can be steered mid-run is a hidden runtime message; at the end of a run it waits
  // for the audio to finish first, so the model can resend straight away. Waiting never speaks the refused line.
  let t = 0, endsAt = 0;
  const said = [];
  const gate = createVoiceGate({ voice: () => ({ say: (s) => said.push(s) }), cooldown: () => Math.max(0, endsAt - t), signal: () => null });
  gate.begin({ speaking: true });
  gate.send('First.'); endsAt = 40; t = 10; // 30 ms of audio left
  gate.newTurn();
  assert.equal(gate.send('Second.'), false);

  const mid = await gate.steer({}); // mid-run: no waiting, the model is told now
  assert.equal(mid.length, 1);
  assert.equal(mid[0].role, 'user');
  assert.equal(mid[0].provenance.kind, 'notification');
  assert.equal(mid[0].provenance.visibility, 'hidden');
  assert.match(mid[0].content, /The rejected message: "Second\."/);

  gate.send('Second.'); // refused again, and this one has not been told yet
  assert.equal(gate.pending, true);
  const keep = setTimeout(() => {}, 5000); // waitVoice's own timer is unref'd: this keeps the test alive
  const waited = waitVoice(() => Math.max(0, endsAt - t));
  t = 500; // the audio has played out
  await waited;
  clearTimeout(keep);
  assert.deepEqual(said, ['First.'], 'waiting for the audio never speaks the refused line');
}

{ // sidekick.mjs wires the gate up: a request that starts inside the cooldown is given no voice, a refused turn is
  // never drawn, and every refusal reaches the model.
  const side = readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /const cooling = speaking && speech\.cooldown\(\) > 0;/);
  assert.match(side, /const voice = speaking \? \(cooling \? null : speech\.start\(/, 'no voice is opened while the cooldown runs');
  assert.match(side, /gate\.begin\(\{ speaking, refused: cooling \}\);/);
  assert.match(side, /if \(gate\.blocked\) return; \/\/ a refused turn is never drawn/);
  assert.match(side, /else if \(e\.type === 'checkpoint' \|\| e\.type === 'steering_message'\) gate\.newTurn\(\);/);
  assert.match(side, /if \(gate\.pending\) pendingVoiceNotice = gate\.takeNotice\(\);/);
  assert.match(side, /getSteeringMessages: \(context\) => gate\.steer\(context\)/);
  assert.match(side, /speak: \(line\) => gate\.send\(line\),/, "draw's say lines go through the same gate");
  assert.doesNotMatch(side, /lineGate|LINE_CAP/, 'there is no spoken-line queue left');
  assert.match(side, /Only one update plays at a time: speak only when something meaningful changes/);
}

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
  let t = 10_000;
  const sp = createSpeaker({ emit: (m) => out.push(m), FishVoiceImpl: FakeVoice, account: async () => ({ ok: true, credit: 5 }), beatPhrases: [], bundled: () => null, now: () => t, ...more });
  return { sp, out, advance: (ms) => { t += ms; } };
};
const pcm = (bytes) => new Uint8Array(bytes);

{ // A line sent to the service starts the cooldown at once (estimated length + generation time); when the audio
  // arrives and finishes, the real PCM length (16-bit mono at the play rate) plus the playout lead takes over.
  const { sp, advance } = setup();
  sp.setKey('k'); await tick();
  const r = sp.start();
  assert.equal(sp.cooldown(), 0, 'nothing playing yet');
  r.say('Hello.');
  assert.equal(sp.cooldown(), COOLDOWN_LEAD_MS + GENERATION_ESTIMATE_MS + 6 * SPEECH_MS_PER_CHAR, 'pending speech blocks new requests during generation');
  advance(300);
  assert.equal(sp.cooldown(), COOLDOWN_LEAD_MS + GENERATION_ESTIMATE_MS + 6 * SPEECH_MS_PER_CHAR - 300);
  made[0].onAudio(pcm(4410)); // 2205 samples at 44100 Hz = 50 ms
  made[0].onEnd(); // all audio has arrived: no more pending estimate
  assert.equal(sp.cooldown(), 50 + COOLDOWN_LEAD_MS);
  advance(100);
  assert.equal(sp.cooldown(), 70);
  advance(100);
  assert.equal(sp.cooldown(), 0, 'cooldown ends when the audio has played');
  r.end();
}

{ // Streamed chunks add their length end to end while audio is still playing.
  const { sp, advance } = setup();
  sp.setKey('k'); await tick();
  const r = sp.start();
  r.say('Hi.');
  made[0].onAudio(pcm(176400)); // 2 s
  assert.equal(sp.cooldown(), 2000 + COOLDOWN_LEAD_MS, 'the real audio length wins once it is longer than the estimate');
  made[0].onAudio(pcm(4410)); // 50 ms more
  made[0].onEnd();
  assert.equal(sp.cooldown(), 2050 + COOLDOWN_LEAD_MS, 'chunks add up without gaps');
  advance(1000);
  assert.equal(sp.cooldown(), 1050 + COOLDOWN_LEAD_MS);
  advance(2000);
  assert.equal(sp.cooldown(), 0);
  r.end();
}

{ // Stopping playback (Stop, a new reply, a provider change) ends the cooldown at once.
  const { sp } = setup();
  sp.setKey('k'); await tick();
  sp.start().say('Hi.'); made.at(-1).onAudio(pcm(44100)); // 0.5 s
  assert.ok(sp.cooldown() > 0);
  sp.stop();
  assert.equal(sp.cooldown(), 0, 'stop clears the cooldown');
  const r = sp.start(); r.say('Again.'); made.at(-1).onAudio(pcm(44100));
  assert.ok(sp.cooldown() > 0);
  sp.start(); // a new reply stops the current one
  assert.equal(sp.cooldown(), 0);
}

{ // No line queue: the sentences of one reply go straight to the service in order. App beats do not start the cooldown.
  const beat = Buffer.from(pcm(8820)).toString('base64');
  const { sp, out } = setup({ beatPhrases: ['One sec.'], bundled: () => new Map([['One sec.', { rate: 44100, pcm: beat }]]) });
  sp.setKey('k'); await tick();
  const r = sp.start();
  assert.equal(r.beat(), true);
  assert.ok(out.some((m) => m.pcm === beat));
  assert.equal(sp.cooldown(), 0, 'an app beat is not a model speech request');
  r.say('First.'); r.say('Second.'); r.say('Third.');
  assert.deepEqual(made.at(-1).said, ['First.', 'Second.', 'Third.'], 'sentences go out in order at once');
  assert.ok(sp.cooldown() > 0, 'a model line starts the cooldown while its audio is generated');
  r.end();
}

{ // Hidden runtime notices are not user requests and are not saved to disk.
  const notice = { role: 'user', content: 'Voice requests are disabled at this time.', provenance: { source: 'runtime', kind: 'notification', visibility: 'hidden' } };
  assert.equal(isUserRequest(notice), false);
  assert.equal(isUserRequest({ role: 'user', content: 'Hello' }), true);
  assert.equal(isUserRequest({ role: 'user', content: 'cut', provenance: { source: 'runtime', kind: 'continuation', visibility: 'hidden' } }), false);
  assert.deepEqual(forDisk([notice, { role: 'user', content: 'Hello' }]).map((m) => m.content), ['Hello']);
}

{ // A repeated turn after a refused voice request is not shown twice but is emitted as a repeat for the voice.
  const events = [];
  const rs = new ReplyStream((ev) => events.push(ev));
  rs.push('Found a lead.'); rs.endTurn();
  rs.push('Found a lead.'); rs.endTurn();
  assert.deepEqual(events.filter((e) => e.type === 'text').map((e) => e.text), ['Found a lead.'], 'shown once');
  assert.deepEqual(events.filter((e) => e.type === 'repeat').map((e) => e.text), ['Found a lead.'], 'the repeat reaches the voice path');
}

console.log('linequeue: ok');