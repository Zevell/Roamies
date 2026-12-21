// The voice cooldown: audio playing from the reply sets a cooldown for its full duration; a new model turn that asks
// for speech during it is rejected (not queued) and told to wait and include its last message next time. Lines sent
// within one request go straight out in order; stopping ends the cooldown; repeats of a blocked turn still reach the voice.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSpeaker, COOLDOWN_LEAD_MS, GENERATION_ESTIMATE_MS, SPEECH_MS_PER_CHAR } from '../speaker.mjs';
import { ReplyStream } from '../reply.mjs';
import { forDisk, isUserRequest } from '../store.mjs';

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

{ // No line queue: sentences of one reply go straight to the service in order. App beats do not start the cooldown.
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

{ // Sidekick rejects speech during the cooldown, tells the model the exact notice, and resets per model turn.
  const side = readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /Voice request rejected: the user did not see or hear your last message/);
  assert.match(side, /The rejected message: "\$\{rejected\}"/);
  assert.match(side, /if \(voiceTurn === null\) voiceTurn = speech\.cooldown\(\) > 0 \? 'blocked' : 'ok';/);
  assert.match(side, /if \(voice && speech\.cooldown\(\) > 0\) voiceTurn = 'blocked';/);
  assert.match(side, /if \(voiceTurn === 'blocked'\) return; \/\/ a rejected turn is never drawn/);
  assert.match(side, /getSteeringMessages: \(context\) => voiceSteering\(context\)/);
  assert.match(side, /e\.type === 'checkpoint' \|\| e\.type === 'steering_message'\) resetVoiceTurn\(\)/);
  assert.match(side, /if \(voiceTurn !== 'ok'\) \{/);
  assert.match(side, /if \(voice && voiceNotice\) pendingVoiceNotice = voiceMessage\(voiceSeconds\(\), voiceRejected\);/);
  assert.match(side, /let pendingVoiceNotice = null;/);
  assert.doesNotMatch(side, /const line = voiceRejected;/);
  assert.match(side, /Only one update plays at a time: speak only when something meaningful changes/);
  assert.doesNotMatch(side, /One short line per new stage/);
}

{ // Hidden runtime notices are not user requests and are not saved to disk.
  const notice = { role: 'user', content: 'Voice requests are disabled at this time.', provenance: { source: 'runtime', kind: 'notification', visibility: 'hidden' } };
  assert.equal(isUserRequest(notice), false);
  assert.equal(isUserRequest({ role: 'user', content: 'Hello' }), true);
  assert.equal(isUserRequest({ role: 'user', content: 'cut', provenance: { source: 'runtime', kind: 'continuation', visibility: 'hidden' } }), false);
  assert.deepEqual(forDisk([notice, { role: 'user', content: 'Hello' }]).map((m) => m.content), ['Hello']);
}

{ // A repeated turn after a blocked voice request is not shown twice but is emitted as a repeat for the voice.
  const events = [];
  const rs = new ReplyStream((ev) => events.push(ev));
  rs.push('Found a lead.'); rs.endTurn();
  rs.push('Found a lead.'); rs.endTurn();
  assert.deepEqual(events.filter((e) => e.type === 'text').map((e) => e.text), ['Found a lead.'], 'shown once');
  assert.deepEqual(events.filter((e) => e.type === 'repeat').map((e) => e.text), ['Found a lead.'], 'the repeat reaches the voice path');
}

console.log('linequeue: ok');
