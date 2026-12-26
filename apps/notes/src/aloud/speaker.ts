// Read aloud (aloud/): speaks a note sentence by sentence through the browser's own speech, and says which word it is at.
//
// Engines differ, and none of it is trusted: voices arrive late, `pause()` is lost or never comes back, a long text is cut off, the
// end is not always reported, `cancel()` is answered with an error, and many voices never tell their words. So pausing stops, and
// going on starts again at the word; one sentence is with the engine at a time; a watch over it moves on when it is plainly over;
// and what an engine still tells about an earlier one is not heard. No page here: the engine is handed in.
import { differs, moved } from "../find/matches";
import { ENGLISH, PACE, between, placeOf, sentencesOf, startAt, weight, wordIn, type Sentence, type Span } from "./model";
import { cleanRate } from "./prefs";
import { isLocal, languageOf, otherLanguage, pickVoice, primary, sampleFor, type VoiceLike } from "./voices";

export interface UtteranceLike { voice: unknown; lang: string; rate: number; onstart: unknown; onend: unknown; onerror: unknown; onboundary: unknown }
export interface SynthLike {
  readonly speaking: boolean; readonly pending: boolean; readonly paused: boolean;
  getVoices(): readonly VoiceLike[]; speak(u: never): void; cancel(): void; resume(): void;
  addEventListener?(type: "voiceschanged", cb: () => void): void; removeEventListener?(type: "voiceschanged", cb: () => void): void;
}
export interface Engine { synth: SynthLike; utterance(text: string): UtteranceLike }
/** This window's speech, or null where there is none. */
export function engineOf(win: unknown): Engine | null {
  const w = win as { speechSynthesis?: SynthLike; SpeechSynthesisUtterance?: new (text: string) => UtteranceLike } | null | undefined;
  const synth = w?.speechSynthesis, U = w?.SpeechSynthesisUtterance;
  return synth && typeof synth.getVoices === "function" && typeof U === "function" ? { synth, utterance: (text) => new U(text) } : null;
}

export type Phase =
  /** Looking for voices. */
  | "looking" | "reading" | "paused"
  /** Past the last words. */
  | "ended"
  /** There is no voice to read with; `none` says why. */
  | "none"
  /** Something went wrong; `problem` says what. Play tries again. */
  | "stuck";
export interface State {
  phase: Phase; index: number;
  /** The word being spoken, as places in the sentence; null where the voice does not tell. */
  word: Span | null;
  rate: number; voice: VoiceLike | null; problem: string;
  /** No voice at all, only online ones, or none for the language of the note. */
  none: "" | "voices" | "online" | "language";
  /** The voice whose sample is being played. */
  trying: string;
}

/** How long voices may take to come. */
export const VOICES_MS = 2000;
const LOOK_MS = 200, WATCH_MS = 300;
/** Words the engine neither starts nor holds after this long were dropped. */
const DROPPED_MS = 1600;
const longest = (say: string, rate: number): number => Math.round((weight(say) / (PACE * rate)) * 2600) + 5000;
/** No voice says a letter in less; several sentences "over" this fast in a row were not spoken. */
const TOO_FAST_MS = 4;
const DID_NOT_START = "The voice did not start. Press Play to try again, or choose another voice.", STOPPED = "The voice stopped. Press Play to go on.";
const SILENT = "This voice makes no sound. Choose another one.";
export const NO_WORDS = "There are no words left to read.";

export class Speaker {
  list: Sentence[] = [];
  state: State;
  /** Only the words that were chosen are read: where they stand. */
  range: Span | null;
  lang = "en";
  private heard = new Set<() => void>();
  private live: UtteranceLike | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private turn = 0;
  private over = false;
  /** Where in the sentence to go on. At its end: with the next one. */
  private at = 0;
  private retried = false;
  private fast = 0;
  private pace = PACE;
  /** The words of the sentence being read were changed: what is marked of it no longer fits. */
  private stale = false;
  private off: (() => void) | null = null;

  constructor(private readonly o: { engine: Engine | null; text: string; from: number; to?: number; person: string; rate: number; kept: Readonly<Record<string, string>> }) {
    this.text = o.text;
    this.range = o.to !== undefined && o.to > o.from ? { from: o.from, to: o.to } : null;
    this.wanted = { ...o.kept };
    this.state = { phase: "looking", index: 0, word: null, rate: cleanRate(o.rate), voice: null, problem: "", none: "", trying: "" };
    // The language of the words, without code and addresses, which are English everywhere.
    this.lang = languageOf(o.text.slice(0, 12_000).replace(/```[\s\S]*?```|https?:\/\/\S+|\]\([^)\n]*\)/g, " "), o.person);
    this.cut();
    this.state.index = this.range ? 0 : startAt(this.list, o.from);
  }
  text: string;
  private wanted: Record<string, string>;

  listen(f: () => void): () => void { this.heard.add(f); return () => { this.heard.delete(f); }; }
  private set(next: Partial<State>): void { if (this.over) return; this.state = { ...this.state, ...next }; for (const f of [...this.heard]) f(); }

  private cut(): void {
    const list = sentencesOf(this.text, { lang: this.lang, names: primary(this.lang) === "en" ? ENGLISH : null });
    this.list = this.range ? between(list, this.range.from, this.range.to, this.lang) : list;
  }

  // ---- voices
  voices(): readonly VoiceLike[] { return this.o.engine?.synth.getVoices() ?? []; }
  /** The voice for the note. One that is online only when the person chose it. */
  private choose(): VoiceLike | null {
    const all = this.voices(), wanted = this.wanted[primary(this.lang)];
    return all.find((v) => v.voiceURI === wanted) ?? pickVoice(all, this.lang, this.o.person);
  }
  start(): void {
    const synth = this.o.engine?.synth;
    if (!this.list.length) { this.set({ phase: "stuck", problem: this.range ? "There are no words to read in what you selected." : "There are no words to read in this note." }); return; }
    if (!synth) { this.set({ phase: "none", none: "voices" }); return; }
    if (this.state.phase !== "looking") this.set({ phase: "looking", none: "", problem: "" });
    const until = Date.now() + VOICES_MS;
    const look = () => {
      if (this.over || this.state.phase !== "looking") return;
      clearTimeout(this.timer);
      if (!this.voices().length && Date.now() < until) { this.timer = setTimeout(look, LOOK_MS); return; }
      this.begin();
    };
    this.off?.();
    synth.addEventListener?.("voiceschanged", look);
    this.off = () => { synth.removeEventListener?.("voiceschanged", look); this.off = null; };
    look();
  }
  private begin(): void {
    const voice = this.choose();
    this.off?.();
    if (voice) { this.set({ voice, none: "" }); this.speak(); return; }
    const all = this.voices();
    this.halt();
    this.set({ phase: "none", voice: null, none: !all.length ? "voices" : all.some((v) => primary(v.lang) === primary(this.lang)) || !all.some(isLocal) ? "online" : "language" });
  }

  // ---- speaking
  private halt(): void {
    this.turn++;
    clearTimeout(this.timer);
    // Only what still speaks is broken off: some engines swallow the next words after a needless cancel.
    if (!this.live) return;
    this.live = null;
    try { this.o.engine?.synth.cancel(); } catch { /* nothing is left to stop */ }
  }
  /** Hand words to the engine. `done` and `failed` are heard once, and only while nothing else was said since. */
  private utter(say: string, voice: VoiceLike, rate: number, on: { word?: (at: number, length: number) => void; done: (ms: number) => void; failed: (words: string) => void }): void {
    const engine = this.o.engine;
    this.halt();
    if (!engine) return;
    const mine = this.turn, begun = Date.now();
    let started = false, seen = false, idle = 0, until = begun + longest(say, rate);
    const still = () => mine === this.turn && !this.over;
    const done = (ended = true) => { if (!still()) return; if (ended) this.live = null; this.halt(); on.done(Date.now() - begun); };
    const failed = (words: string) => { if (!still()) return; this.halt(); on.failed(words); };
    const watch = () => {
      if (!still()) return;
      const { speaking, pending } = engine.synth, now = Date.now();
      if (speaking) { seen = true; idle = 0; } else if (!pending) idle++;
      if (seen && idle >= 2) { done(); return; }
      if (!started && !seen && !pending && now - begun >= DROPPED_MS) { failed(DID_NOT_START); return; }
      if (now >= until) { if (started || seen) done(false); else failed(DID_NOT_START); return; }
      this.timer = setTimeout(watch, WATCH_MS);
    };
    try {
      const u = engine.utterance(say);
      u.voice = voice; u.lang = voice.lang; u.rate = rate;
      u.onstart = () => { started = true; };
      u.onboundary = (e: { charIndex?: number; charLength?: number; name?: string }) => {
        if (!still()) return;
        started = true; until = Math.max(until, Date.now() + 8000);
        if (e.name !== "sentence" && typeof e.charIndex === "number") on.word?.(e.charIndex, e.charLength ?? 0);
      };
      u.onend = () => done();
      u.onerror = (e: { error?: string }) => failed(e?.error === "network" ? "This online voice could not be reached. Choose one on this device, or try again." : started ? STOPPED : DID_NOT_START);
      if (engine.synth.paused) engine.synth.resume();
      this.live = u;
      engine.synth.speak(u as never);
    } catch { failed(DID_NOT_START); return; }
    if (still()) this.timer = setTimeout(watch, WATCH_MS);
  }

  private speak(): void {
    const { index, rate } = this.state, s = this.list[index], voice = this.state.voice;
    if (!s) { this.finish(); return; }
    if (!voice) { this.begin(); return; }
    // The voice may have gone since: another one goes on.
    const all = this.voices();
    let with_ = all.length && !all.some((v) => v.voiceURI === voice.voiceURI) ? this.choose() : voice;
    if (!with_) { this.begin(); return; }
    const kept = with_;
    // A sentence in other letters is read by a voice that knows them, where this device has one.
    const other = otherLanguage(s.say, this.lang);
    if (other && primary(kept.lang) !== other) { const v = pickVoice(all, other, this.o.person); if (v) with_ = v; }
    if (this.stale) { this.stale = false; this.at = 0; }
    const from = this.at, say = s.say.slice(from);
    this.set({ phase: "reading", problem: "", none: "", voice: kept, trying: "", word: from ? this.state.word : null });
    if (!say.trim()) { this.next(); return; }
    this.utter(say, with_, rate, {
      word: (at, length) => { const w = wordIn(s.say, from + at, length, this.lang); if (w) { this.at = w.from; if (!this.stale) this.set({ word: w }); } },
      done: (ms) => {
        const w = weight(say);
        this.fast = w >= 12 && ms < w * TOO_FAST_MS ? this.fast + 1 : 0;
        if (this.fast >= 4) { this.fast = 0; this.set({ phase: "stuck", problem: SILENT }); return; }
        if (w >= 40 && ms > 500) { const p = w / (ms / 1000) / rate; if (p > 4 && p < 40) this.pace = this.pace * 0.7 + p * 0.3; }
        this.retried = false;
        this.at = this.list[this.state.index]?.say.length ?? 0;
        // The silence after it, and then the next one.
        const mine = this.turn;
        this.timer = setTimeout(() => { if (mine === this.turn) this.next(); }, (this.list[this.state.index]?.rest ?? 0) / Math.max(1, rate));
      },
      failed: (words) => {
        if (!this.retried) { this.retried = true; this.speak(); return; }
        this.retried = false;
        this.set({ phase: "stuck", problem: words });
      },
    });
  }
  private next(): void {
    this.at = 0;
    if (this.state.index + 1 >= this.list.length) { this.finish(); return; }
    this.set({ index: this.state.index + 1, word: null });
    this.speak();
  }
  private finish(): void { this.halt(); this.at = 0; this.set({ phase: "ended", word: null, index: Math.max(0, this.list.length - 1) }); }

  // ---- the person's presses
  pause(): void { if (this.state.phase === "reading") { this.halt(); this.set({ phase: "paused" }); } }
  play(): void {
    const { phase } = this.state;
    if (phase === "reading" || phase === "looking") return;
    this.retried = false; this.fast = 0;
    if (phase === "ended") { this.at = 0; this.set({ index: 0, word: null }); }
    if (phase === "none") { this.start(); return; }
    if (!this.list.length) return;
    this.speak();
  }
  toggle(): void { if (this.state.phase === "reading") this.pause(); else this.play(); }
  /** One sentence on or back. Back from the middle of one is to its start first, as on a player. */
  move(dir: 1 | -1): void {
    const { phase, index } = this.state;
    if (phase === "looking" || phase === "none" || !this.list.length) return;
    this.retried = false; this.fast = 0;
    const s = this.list[index], deep = dir < 0 && (phase === "ended" || (s && this.at > Math.max(24, s.say.length / 3)));
    const to = Math.max(0, deep ? index : index + dir);
    if (to >= this.list.length) { this.finish(); return; }
    this.halt();
    this.at = 0;
    this.set({ index: to, word: null, trying: "" });
    if (phase === "paused" || phase === "ended") this.set({ phase: "paused", problem: "" }); else this.speak();
  }
  setRate(rate: number): void {
    this.set({ rate: cleanRate(rate) });
    if (this.state.phase === "reading") this.speak();
  }
  /** Another voice says the sentence from its start: half of it in each would be hard to follow. */
  setVoice(voice: VoiceLike): void {
    const { phase, trying } = this.state, going = phase === "reading" || (!!trying && this.after);
    if (trying) this.halt();
    this.after = false;
    this.wanted = { ...this.wanted, [primary(this.lang)]: voice.voiceURI };
    this.fast = 0; this.retried = false;
    if (this.at < (this.list[this.state.index]?.say.length ?? 0)) this.at = 0;
    this.set({ voice, none: "", word: null, trying: "" });
    if (going || phase === "none" || phase === "stuck") this.speak();
  }
  /** Let a voice say a few words of its own. The note waits, and goes on after it. */
  sample(voice: VoiceLike): void {
    const { phase, trying, rate } = this.state, was = trying ? this.after : phase === "reading";
    if (trying === voice.voiceURI) { this.stopSample(); return; }
    this.after = was;
    this.set({ phase: phase === "reading" ? "paused" : phase, trying: voice.voiceURI });
    const end = () => { this.set({ trying: "" }); if (this.after) { this.after = false; this.speak(); } };
    this.utter(sampleFor(voice.lang), voice, rate, { done: end, failed: end });
  }
  private after = false;
  stopSample(): void { if (!this.state.trying) return; this.halt(); this.set({ trying: "" }); if (this.after) { this.after = false; this.speak(); } }

  // ---- the note
  /** The note was changed. What was not touched is read on from where it is; a sentence that was changed is said to its end first. */
  change(text: string): void {
    if (text === this.text || this.over) return;
    const c = differs(this.text, text), was = this.list[this.state.index], word = this.state.word, to = (n: number) => moved(n, c), tail = c.from + c.removed;
    this.text = text;
    if (this.range) this.range = { from: to(this.range.from), to: Math.max(to(this.range.from), to(this.range.to)) };
    const { phase } = this.state;
    this.cut();
    if (!this.list.length) { this.halt(); this.set({ phase: "stuck", index: 0, word: null, problem: NO_WORDS }); return; }
    if (!was) { this.set({ index: 0 }); return; }
    const same = this.list.findIndex((s) => s.say === was.say && Math.abs(s.from - to(was.from)) <= 2);
    if (same >= 0) { this.set({ index: same, word }); return; }
    // The sentence being read is another one now. What was with the engine is said to its end, and the note goes on after it.
    const here = Math.min(was.from, c.from), near = tail <= was.from ? to(was.from) : here;
    let index = this.list.findIndex((s) => s.to > near);
    if (index < 0) index = this.list.length - 1;
    this.stale = true;
    this.set({ index, word: null });
    if (phase !== "reading") this.at = 0;
  }

  /** The sentence and the word being read, where they are written. */
  spot(): { sentence: Sentence; word: Span | null; said: Span | null } | null {
    const { phase, index, word } = this.state, sentence = this.list[index];
    if (!sentence || phase === "looking" || phase === "none" || phase === "ended") return null;
    return { sentence, word: word && placeOf(sentence, word), said: word };
  }
  /** The letter it is at in its sentence, for how much is left, and what this voice says in a second. */
  get place(): { at: number; pace: number } { return { at: this.at, pace: this.pace }; }

  /** For good: nothing is said after this, whatever the engine still reports. */
  leave(): void { this.off?.(); this.halt(); this.over = true; this.heard.clear(); }
}
