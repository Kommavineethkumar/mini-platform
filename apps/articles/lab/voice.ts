// A stand-in for the engine's voices: it "speaks" as long as a person would, and says when it is done. For the preview (WebKitGTK has
// none) and the tests, which decide themselves when a sentence ends.
interface Said { text: string; rate: number; voice?: { name: string; lang: string } | null; onstart?: (() => void) | null; onend?: (() => void) | null; onerror?: ((e: { error: string }) => void) | null }
export const VOICES = [{ name: "Ada", lang: "en-GB", default: true, localService: true }, { name: "Far", lang: "ja-JP", default: false, localService: false }, { name: "Mala", lang: "ta-IN", default: false, localService: true }];
export function fakeVoice(o: { voices?: typeof VOICES; /** Ends by itself after this many milliseconds a letter. Absent: only when `finish` is called. */ letter?: number } = {}) {
  const said: Said[] = [];
  let now: Said | null = null, timer = 0;
  const engine = {
    said, cancels: 0, get speaking() { return !!now; }, pending: false,
    getVoices: () => o.voices ?? VOICES,
    speak(u: Said) { said.push(u); now = u; u.onstart?.(); if (o.letter) timer = window.setTimeout(() => engine.finish(), (u.text.length * o.letter) / u.rate); },
    cancel() { engine.cancels++; clearTimeout(timer); const was = now; now = null; was?.onerror?.({ error: "canceled" }); },
    /** The sentence being said is done. */
    finish() { const was = now; now = null; was?.onend?.(); },
    fail() { const was = now; now = null; was?.onerror?.({ error: "synthesis-failed" }); },
  };
  class Utterance { rate = 1; voice = null; constructor(readonly text: string) {} }
  return { engine, Utterance };
}
