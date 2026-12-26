// Test helper for Read aloud: a stand-in for the browser's speech that keeps everything it was ever handed, with the voice it
// would have used. `leaked` is the test of the privacy rule: any words given with no voice, or one that is not on this device.
import type { Engine, SynthLike, UtteranceLike, VoiceLike } from "../src/aloud/engine";

export const voice = (name: string, lang: string, local: boolean | undefined = true, more: Partial<VoiceLike> = {}): VoiceLike => ({ name, lang, voiceURI: `urn:${name}`, localService: local as boolean, default: false, ...more });
export const ONLINE = voice("Online Natural", "en-US", false, { default: true });
export const LOCAL = voice("Samantha", "en-US");

type Fn = ((e: unknown) => void) | null;
export class FakeUtterance implements UtteranceLike {
  voice: VoiceLike | null = null; lang = ""; rate = 1;
  onstart: Fn = null; onend: Fn = null; onerror: Fn = null; onboundary: Fn = null;
  constructor(readonly text: string) {}
}
export interface Handed { text: string; voice: VoiceLike | null; rate: number; lang: string }

export class FakeSynth implements SynthLike {
  voices: VoiceLike[];
  handed: Handed[] = [];
  live: FakeUtterance | null = null;
  speaking = false; pending = false; paused = false;
  cancels = 0;
  /** What the engine does with an utterance: speaks until told it ended, never reports, never starts, or refuses. */
  mode: "speaks" | "silent" | "deaf" | "throws" = "speaks";
  private listeners = new Set<() => void>();
  constructor(voices: VoiceLike[]) { this.voices = voices; }
  getVoices() { return [...this.voices]; }
  speak(u: FakeUtterance) {
    if (this.mode === "throws") throw new Error("no");
    this.handed.push({ text: u.text, voice: u.voice, rate: u.rate, lang: u.lang });
    if (this.mode === "deaf") return;
    this.live = u;
    this.speaking = true;
    if (this.mode === "speaks") u.onstart?.({});
  }
  cancel() { this.cancels++; const u = this.live; this.live = null; this.speaking = false; this.pending = false; u?.onerror?.({ error: "canceled" }); }
  resume() { this.paused = false; }
  addEventListener(_t: "voiceschanged", cb: () => void) { this.listeners.add(cb); }
  removeEventListener(_t: "voiceschanged", cb: () => void) { this.listeners.delete(cb); }
  get watched() { return this.listeners.size; }
  arrive(voices: VoiceLike[]) { this.voices = voices; for (const l of [...this.listeners]) l(); }
  /** The words are over, and the engine says so. */
  end() { const u = this.live; this.live = null; this.speaking = false; u?.onend?.({}); }
  /** The words are over, and it says nothing. */
  hush() { this.live = null; this.speaking = false; }
  fail(error = "synthesis-failed") { const u = this.live; this.live = null; this.speaking = false; u?.onerror?.({ error }); }
  get said() { return this.handed.map((h) => h.text); }
  get leaked() { return this.handed.filter((h) => h.voice?.localService !== true); }
  engine(): Engine { return { synth: this, utterance: (text) => new FakeUtterance(text) }; }
}
