// A voice for tests: it remembers what it was asked to say, and starts and ends only when told to.
import type { DoneReason, SpeakOptions, Tts } from "../src/platform/tts";

export function fakeVoice() {
  let cur: { text: string; o: SpeakOptions; done: (r: DoneReason) => void } | null = null;
  const said: string[] = [], opts: SpeakOptions[] = [], ahead: string[] = [];
  let cancels = 0;
  const finish = (r: DoneReason) => { const c = cur; cur = null; c?.done(r); };
  const tts: Tts = {
    speak(text, o, done) { finish("cancel"); said.push(text); opts.push(o); cur = { text, o, done }; },
    cancel() { cancels++; finish("cancel"); },
    prepare: (t) => { ahead.push(t); },
    voices: () => [], onVoices: () => () => {},
  };
  return {
    tts, said, opts, ahead,
    get cancels() { return cancels; },
    /** What is being said now, or "". */
    get now() { return cur?.text ?? ""; },
    start: () => cur?.o.onStart?.(),
    /** Say it to the end (with sound, unless `silent`). */
    async end(silent = false) { if (!silent) cur?.o.onStart?.(); finish("end"); await Promise.resolve(); await Promise.resolve(); },
    fail: (m?: string) => { if (m) cur?.o.onError?.(m); finish("error"); },
  };
}
