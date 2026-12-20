// The wake phrase, chosen by the user ("Hey Jarvis", or just "Jarvis"). The voice helper (voice-win/src/wake.rs,
// WakeWord::set_name) applies the same rule; this one turns typed text into a phrase to save, or says why not, before
// it gets that far. One or two words: the greeting is the user's choice now, not forced — "hey nova" or just "nova".
export const DEFAULT_WAKE_NAME = 'Roamies';
// Words people say all the time: as a wake name, "Hey there"-style chatter would wake Roamies.
const COMMON = new Set(['hello', 'there', 'okay', 'yeah', 'thanks', 'sorry', 'right', 'what', 'this', 'that', 'with', 'have',
  'just', 'like', 'about', 'would', 'could', 'really', 'maybe', 'guys', 'everyone', 'everybody', 'buddy', 'listen', 'look',
  'siri', 'alexa', 'google']);

/** Typed text → { ok: true, name } (name '' means back to Roamies) or { ok: false, why }. One or two words. */
export function cleanWakeName(raw) {
  const t = String(raw ?? '').trim().replace(/\s+/g, ' ').replace(/,/g, '').replace(/[^\p{L} ]/gu, '').replace(/\s+/g, ' ').trim();
  if (!t || /^(hey |hi )?roamies?$/i.test(t)) return { ok: true, name: '' };
  const words = t.split(' ');
  if (words.length > 2) return { ok: false, why: 'Two words at most, like Jarvis or Hey Jarvis.' };
  const title = (w) => w[0].toUpperCase() + w.slice(1).toLowerCase();
  const tooLong = (w) => w.length > 20;
  if (words.length === 1) {
    const w = words[0];
    if (w.length < 4) return { ok: false, why: 'At least 4 letters, so it isn\'t heard by mistake.' };
    if (tooLong(w)) return { ok: false, why: 'That\'s a bit long. 20 letters at most.' };
    if (COMMON.has(w.toLowerCase())) return { ok: false, why: `"${w}" comes up in everyday talk (or wakes another assistant), so I'd wake by mistake. Pick a name.` };
    return { ok: true, name: title(w) };
  }
  const [first, last] = words;
  if (first.length < 2 || last.length < 4) return { ok: false, why: 'At least 4 letters in the name, so it isn\'t heard by mistake.' };
  if (tooLong(first) || tooLong(last)) return { ok: false, why: 'That\'s a bit long. 20 letters at most.' };
  if (COMMON.has(last.toLowerCase())) return { ok: false, why: `"${last}" comes up in everyday talk, so I'd wake by mistake. Pick another word.` };
  return { ok: true, name: words.map(title).join(' ') };
}

export const wakeName = (config) => config?.wakeName || DEFAULT_WAKE_NAME;
// The phrase said to wake: "Hey Roamies" by default, exactly what was chosen otherwise ("Hey Nova", "Nova", …).
export const wakePhrase = (config) => config?.wakeName || `Hey ${DEFAULT_WAKE_NAME}`;