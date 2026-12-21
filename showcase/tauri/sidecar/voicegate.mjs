// The voice gate: one spoken update at a time, and the model is told exactly what was refused.
//
// The first clip wins. The audio a reply hands to the overlay sets a cooldown for as long as it plays (and for as long
// as the service is still generating it). Anything else the model wants to say inside that cooldown is refused at once:
// it is never queued, never delayed, and it never cuts or replaces the clip that is playing. The model is then told
// what was refused and for how long to wait, so the decision to send a more meaningful update later is its own.
//
// A request's voice is opened by the caller (sidekick.mjs) only when the voice is free. A request that starts inside a
// cooldown gets no voice at all: nothing of it is drawn or spoken, and every line it tries to say is refused and
// reported. Within a request each model turn (after tool results, or after a refusal notice was injected) is decided
// afresh; every sentence and beat of one model turn belongs to that turn and goes out in order.
export const REJECTED_CHARS = 240; // what the notice quotes of a refused turn, so a long one cannot flood the context

/** What the model is told when its speech request was refused: what was lost, and how long to wait before asking again. */
export const voiceNoticeText = (secs, rejected) => {
  const t = String(rejected ?? '').replace(/\s+/g, ' ').trim();
  const what = t.length > REJECTED_CHARS ? `${t.slice(0, REJECTED_CHARS)}…` : t || '(no words)';
  return `Voice request rejected: the user did not see or hear your last message - it was never drawn on screen and never spoken. Wait ${secs} seconds before your next voice request, then resay whatever the user needs from it. The rejected message: "${what}"`;
};

/**
 * Resolves once the voice is really free (the cooldown can extend as more audio arrives), or when the request stops.
 * Only ever used to time a refusal notice: no spoken line is ever held for it.
 */
export function waitVoice(cooldown, { signal = null, keepAlive = () => {} } = {}) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let timer = null, tick = null;
    const done = () => { clearTimeout(timer); clearInterval(tick); signal?.removeEventListener?.('abort', done); resolve(); };
    const check = () => {
      const left = cooldown();
      if (left <= 0) return done();
      clearTimeout(timer);
      timer = setTimeout(check, left + 30);
      timer.unref?.();
    };
    tick = setInterval(() => keepAlive(), 30_000);
    tick.unref?.();
    signal?.addEventListener?.('abort', done, { once: true });
    check();
  });
}

/**
 * The gate for one Roamies process.
 * - voice(): the open voice of the request being answered (null: none - voice replies are off, or that request was
 *   refused before it started because the voice was busy).
 * - cooldown(): milliseconds of audio still playing or still being generated (0 when the voice is free).
 * - log(kind, data), keepAlive(), signal(): the process's log, the stall timer's keep-alive and the request's signal.
 */
export function createVoiceGate({ voice = () => null, cooldown = () => 0, log = () => {}, keepAlive = () => {}, signal = () => null } = {}) {
  let can = false; // this request can speak at all; when it cannot, nothing is refused (replies are text anyway)
  let turn = null; // 'ok' | 'blocked' | null: this model turn's voice request
  let rejected = ''; // what the refused turn said, for the notice
  let lastBlocked = false; // the last model turn was refused, so text repeating it still has to reach the voice
  let notice = false; // the model has not been told yet that its speech request was refused

  const seconds = () => Math.max(1, Math.ceil(cooldown() / 1000));
  const message = () => voiceNoticeText(seconds(), rejected);
  const refuse = (line) => {
    const first = !rejected;
    rejected = rejected ? `${rejected} ${line}` : String(line ?? '');
    lastBlocked = true; notice = true;
    if (first) log('voice_rejected', { waitMs: cooldown() });
    return false;
  };
  const gate = {
    /** A request is starting. `speaking`: its replies are spoken. `refused`: the voice was busy when it started, so
     *  it was given no voice at all - the clip that is playing finishes, and this request is refused whole. */
    begin({ speaking = false, refused = false } = {}) {
      can = !!speaking; turn = refused ? 'blocked' : null; rejected = ''; lastBlocked = false; notice = false;
    },
    /** The request is over: nothing of its voice state carries into the next one. */
    end() { gate.begin(); },
    /** A model turn ended (its tool results are in, or a refusal notice was injected): the next one is decided afresh. */
    newTurn() { turn = null; },
    /** This model turn's voice request was refused, so it is not drawn either. */
    get blocked() { return turn === 'blocked'; },
    /** The last model turn was refused: text repeating it still has to reach the voice. */
    get lastBlocked() { return lastBlocked; },
    /** Is the voice busy right now: audio playing, or the service still generating what was sent? */
    busy: () => cooldown() > 0,
    /** One line for the voice. True when it went out; false when this turn was refused (the model will be told). */
    send(line) {
      if (!can) return false; // voice replies are off: the reply is text, and nothing was refused
      if (turn === null) turn = voice() && cooldown() <= 0 ? 'ok' : 'blocked';
      if (turn !== 'ok') return refuse(line);
      rejected = ''; lastBlocked = false; notice = false;
      voice().say(line);
      return true;
    },
    /** The model has not been told yet that its speech request was refused. */
    get pending() { return notice; },
    /** Take the notice to hand to the model (null when there is none): what was refused, and how long to wait. */
    takeNotice() { if (!notice) return null; notice = false; return message(); },
    /** gg-agent steering: the refusal notice, as a message for the conversation. At the end of a run it waits until
     *  the audio is done, so the model can resend straight away. The app itself never requeues a line. */
    async steer(context) {
      if (!notice) return null;
      const msg = { role: 'user', content: message(), provenance: { source: 'runtime', kind: 'notification', visibility: 'hidden' } };
      if (context?.atStop) {
        await waitVoice(cooldown, { signal: signal(), keepAlive });
        if (signal()?.aborted || !notice) return null;
      }
      notice = false;
      return [msg];
    },
  };
  return gate;
}