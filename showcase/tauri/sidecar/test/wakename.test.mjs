// The wake phrase: what can be saved, and why not. Run: npm test
import assert from 'node:assert/strict';
import { cleanWakeName, wakeName, wakePhrase } from '../wakename.mjs';

assert.deepEqual(cleanWakeName('Jarvis'), { ok: true, name: 'Jarvis' });
assert.deepEqual(cleanWakeName('  jarvis '), { ok: true, name: 'Jarvis' });
assert.deepEqual(cleanWakeName('Hey Jarvis'), { ok: true, name: 'Hey Jarvis' }, 'the greeting is part of the phrase now');
assert.deepEqual(cleanWakeName('hi, NOVA'), { ok: true, name: 'Hi Nova' }, 'a comma is dropped, the greeting stays');
assert.deepEqual(cleanWakeName('hey nova'), { ok: true, name: 'Hey Nova' });
assert.deepEqual(cleanWakeName('nova'), { ok: true, name: 'Nova' }, 'one word needs no greeting');
assert.deepEqual(cleanWakeName('Jar-vis'), { ok: true, name: 'Jarvis' }, 'punctuation is dropped');
assert.equal(cleanWakeName('Zoë').ok, false, 'under 4 letters');
assert.deepEqual(cleanWakeName('Chloë'), { ok: true, name: 'Chloë' }, 'letters beyond English');
assert.deepEqual(cleanWakeName(''), { ok: true, name: '' }, 'empty: back to Roamies');
assert.deepEqual(cleanWakeName('Roamies'), { ok: true, name: '' });
assert.deepEqual(cleanWakeName('roamie'), { ok: true, name: '' });
assert.deepEqual(cleanWakeName('Hey Roamies'), { ok: true, name: '' }, 'the default with its greeting is the default');
for (const bad of ['Bob', 'R2D2', 'okay', 'Alexa', 'x'.repeat(21), 'hey there', 'one two three', 'hey', 'a b c']) {
  const r = cleanWakeName(bad);
  assert.equal(r.ok, false, `${bad} is refused`);
  assert.ok(r.why.length > 5, 'with a reason');
}
assert.equal(wakeName({}), 'Roamies');
assert.equal(wakeName({ wakeName: 'Jarvis' }), 'Jarvis');
assert.equal(wakePhrase({}), 'Hey Roamies');
assert.equal(wakePhrase({ wakeName: 'Hey Nova' }), 'Hey Nova');
assert.equal(wakePhrase({ wakeName: 'Nova' }), 'Nova');
console.log('wake name tests: passed');