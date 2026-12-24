// Reading a text aloud, sentence by sentence: where it is, and what Play, Pause, back and forward do. The voice comes in through
// `ReadingDeps`, so the whole of it runs under vitest with a fake one.
//
// One sentence is handed to the voice at a time, and the next only when that one is over. So a long text never fills the engine's
// queue, a pause is at most the sentence being spoken (Play says it again from its start), and nothing is left talking once this stops.
import type { SpeakOptions, Tts } from "../platform/tts";
import { nextSpoken, prevSpoken, type Sentence } from "./readAloud";
import { estimateSpeechMs } from "./speechText";

export type ReadingPhase = "ready" | "starting" | "playing" | "paused" | "done" | "failed";
/** Why it is paused or failed, when the person did not do it. `talking`: a talk with Mini began. `stopped`: asked from outside this view. */
export type ReadingWhy = "" | "talking" | "stopped" | "no_voice" | "voice";
export interface ReadingState {
  phase: ReadingPhase;
  /** The sentence being spoken, or the one Play starts with. */
  at: number;
  why: ReadingWhy;
  /** What the voice itself said was wrong, when it said anything. */
  detail: string;
}
export interface ReadingDeps {
  tts: Tts | null;
  /** The person's chosen voice, asked for before each sentence so a change in Settings counts from the next one. */
  voice(): Omit<SpeakOptions, "rate" | "onStart" | "onError" | "maxMs">;
  now(): number;
  /** Run `fn` after `ms`; returns the cancel function. */
  after(ms: number, fn: () => void): () => void;
}

/** No sound this long after it was asked for: the voice is not coming. A provider makes its sound first, so it gets longer. */
export const START_MS = 5000;
export const START_PROVIDER_MS = 25_000;
/** Nobody says a sentence this fast: an engine without a voice reports its end at once. */
const TOO_FAST_MS = 60;

export const isReading = (s: Pick<ReadingState, "phase">) => s.phase === "starting" || s.phase === "playing";

export class Reading {
  private s: ReadingState;
  private listeners = new Set<() => void>();
  private token = 0;
  private cancelWatch: (() => void) | null = null;
  private speed: number;
  private lead: string;

  /** `lead` is said once, before the first sentence that is read: what this text is, when it follows another by itself. */
  constructor(readonly list: readonly Sentence[], private d: ReadingDeps, o: { at?: number; rate?: number; lead?: string } = {}) {
    this.speed = o.rate ?? 1;
    this.lead = o.lead ?? "";
    this.s = { phase: "ready", at: Math.max(0, nextSpoken(list, o.at ?? 0)), why: "", detail: "" };
  }

  get state(): ReadingState { return this.s; }
  get rate() { return this.speed; }
  get reading() { return isReading(this.s); }
  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private set(p: Partial<ReadingState>) {
    this.s = { ...this.s, ...p };
    for (const l of [...this.listeners]) l();
  }

  play() {
    if (this.reading) return;
    this.speak(this.s.phase === "done" ? nextSpoken(this.list, 0) : this.s.at);
  }
  /** Stop talking now. The place stays at the sentence that was cut short. */
  pause(why: ReadingWhy = "") {
    if (!this.reading) return;
    this.silence();
    this.set({ phase: "paused", why, detail: "" });
  }
  toggle() { if (this.reading) this.pause(); else this.play(); }

  /** Go to the sentence `i`: goes on from there when it was reading, else only moves the place. */
  goTo(i: number) {
    const at = nextSpoken(this.list, i);
    if (at < 0) return;
    if (this.reading) { this.silence(); this.speak(at); } else this.set({ at, phase: this.s.phase === "done" || this.s.phase === "failed" ? "paused" : this.s.phase, why: "", detail: "" });
  }
  /** Press on a sentence: start there. */
  playFrom(i: number) {
    const at = nextSpoken(this.list, i);
    if (at < 0) return;
    this.silence();
    this.speak(at);
  }
  forward() { const at = nextSpoken(this.list, this.s.at + 1); if (at >= 0) this.goTo(at); }
  back() { const at = prevSpoken(this.list, this.s.phase === "done" ? this.list.length : this.s.at); this.goTo(Math.max(0, at)); }
  setRate(rate: number) {
    if (rate === this.speed) return;
    this.speed = rate;
    if (this.reading) { this.silence(); this.speak(this.s.at); } else this.set({});
  }

  /** Nothing talks and nothing comes back after this. */
  dispose() {
    if (this.reading) this.silence();
    this.token++;
    this.listeners.clear();
  }

  private silence() {
    this.token++;
    this.cancelWatch?.(); this.cancelWatch = null;
    this.d.tts?.cancel();
  }
  private fail(why: ReadingWhy, detail = "") {
    this.silence();
    this.set({ phase: "failed", why, detail });
  }

  private speak(at: number) {
    const tts = this.d.tts;
    if (at < 0) { this.set({ phase: "done", why: "", detail: "" }); return; }
    if (!tts) { this.set({ phase: "failed", at, why: "no_voice", detail: "" }); return; }
    const mine = ++this.token, say = `${this.lead}${this.list[at]?.say ?? ""}`, voice = this.d.voice(), rate = this.speed;
    const asked = this.d.now();
    this.lead = "";
    let started = false, detail = "";
    // The first sentence is "starting" until there is sound; after that the voice is known to work and the button does not flicker.
    this.set({ at, phase: this.s.phase === "playing" ? "playing" : "starting", why: "", detail: "" });
    this.cancelWatch?.();
    this.cancelWatch = this.d.after(voice.provider ? START_PROVIDER_MS : START_MS, () => { if (mine === this.token && !started) this.fail(voice.provider ? "voice" : "no_voice"); });
    tts.speak(say, {
      ...voice, rate, maxMs: estimateSpeechMs(say, rate) * 3 + (voice.provider ? START_PROVIDER_MS : START_MS),
      onStart: () => {
        if (mine !== this.token || started) return;
        started = true;
        this.cancelWatch?.(); this.cancelWatch = null;
        if (this.s.phase !== "playing") this.set({ phase: "playing" });
        const then = this.list[nextSpoken(this.list, at + 1)];
        if (then) tts.prepare?.(then.say, { ...voice, rate });
      },
      onError: (m) => { detail = m; },
    }, (reason) => {
      if (mine !== this.token) return;
      if (reason === "error") { this.fail(voice.provider ? "voice" : "no_voice", detail); return; }
      // Something else in Voice took the voice (a sample in Settings): this one waits for the person.
      if (reason === "cancel") { this.token++; this.cancelWatch?.(); this.cancelWatch = null; this.set({ phase: "paused", why: "", detail: "" }); return; }
      if (!started && this.d.now() - asked < TOO_FAST_MS) { this.fail("no_voice"); return; }
      this.cancelWatch?.(); this.cancelWatch = null;
      const next = nextSpoken(this.list, at + 1);
      if (next < 0) { this.token++; this.set({ phase: "done", why: "", detail: "" }); return; }
      // Not from inside the voice's own "I am done": an engine that ends at once would call itself deeper and deeper.
      queueMicrotask(() => { if (mine === this.token) this.speak(next); });
    });
  }
}
