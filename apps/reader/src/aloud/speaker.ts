// Read aloud (Labs): reads a PDF passage by passage through the browser's own speech, on a voice of this device and no other.
//
// The words of a PDF never leave the device, so this is the only place that speaks, and it speaks in one way: right before each
// passage the list of voices is read again, the voice is checked for `localService === true`, set on the utterance, read back
// from it and looked up in the list once more. A list that changes while it speaks is checked too. With no such voice nothing is handed to the engine. A passage is never spoken with no voice set, because an
// engine's own default may be a voice on a server.
//
// Engines differ, and none of it is trusted: voices arrive late, `pause()` is lost or never comes back, the end is not always
// reported, and an error may be the only answer. So pausing stops, and resuming says the passage again from its start; one
// passage is with the engine at a time; and a watch over it moves on when it is plainly over. Pages are read from the model as
// they are reached. No DOM and no SDK here: the engine is passed in.
import type { ReadingModel } from "../reading/model";
import { passageAt, passagesOf, weight, type Passage } from "./passages";
import { isLocal, localVoices, mayRead, NO_TEXT, NO_VOICE, NO_WORDS, speechHere, type Engine, type UtteranceLike, type VoiceLike } from "./engine";
import type { Spot } from "./spot";
import { languageName, pickVoice, rankVoices, readingLanguage } from "./voices";

export const RATES = [0.75, 1, 1.25, 1.5, 2] as const;
export const cleanRate = (n: unknown): number => (RATES.find((r) => r === n) ?? 1);

export type Phase =
  /** Looking for a voice, or for words that are still being read out of the file. */
  | "waiting"
  | "speaking" | "paused"
  /** It cannot go on; `problem` says why. */
  | "stuck"
  /** Past the last words. */
  | "ended";

export interface AloudState {
  phase: Phase;
  at: Passage | null;
  /** What stands in the way, in words for a person. */
  problem: string;
  /** Something they should know while it reads on. */
  note: string;
  rate: number;
  /** The voice that reads, by its `voiceURI`. */
  voice: string;
  /** What it reads in. */
  lang: string;
}

export interface Source {
  model: Pick<ReadingModel, "pages"> | null;
  pages: number;
  /** No more words will come: the PDF has none, or (`failed`) the rest could not be read. */
  textless: boolean;
  failed?: boolean;
}

export interface SpeakerOptions {
  engine: Engine | null;
  /** The open PDF's words as they are now. Asked each time, so nothing of it is held. */
  source(): Source;
  from: { page: number; spot?: Spot | null };
  /** The language the PDF names, if any. */
  named?: unknown;
  person: string;
  rate?: number;
  /** The voice kept for a language, by its `voiceURI`. */
  kept?: (lang: string) => string | undefined;
}

const DID_NOT_START = "The voice did not start. Press Play to try again.";
const STOPPED = "The voice stopped. Press Play to try again.";

/** How long the list of voices may stay empty. */
export const VOICES_MS = 3000;
const LOOK_MS = 250;
/** How often the passage being spoken is looked at. */
const WATCH_MS = 400;
/** An utterance the engine neither starts nor holds after this long was dropped. */
const DROPPED_MS = 1600;
/** How long a passage may take before it counts as over: well past the slowest voice. */
export const longest = (text: string, rate: number): number => Math.round((weight(text) / (14 * rate)) * 2500) + 5000;
/** No voice says a letter in less; several passages "over" this fast in a row were not spoken. */
const TOO_FAST_MS = 4;

export class AloudSpeaker {
  state: AloudState;
  private readonly engine: Engine | null;
  private listeners = new Set<() => void>();
  /** The passages of the page being read, and the page they were cut from: it changes once, when the whole text is in. */
  private cut: { page: ModelPageRef; passages: Passage[] } | null = null;
  private index = 0;
  private wanted: string | null = null;
  /** Bumps whenever what is with the engine no longer counts, so its late answers are not heard. */
  private turn = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** What the engine has and has not said it is done with. Held, as an engine that keeps it only weakly would lose its end. */
  private live: UtteranceLike | null = null;
  private retried = false;
  private fast = 0;
  /** What was asked before there were words to answer with. */
  private goal: { page: number; spot?: Spot | null; play: boolean; dir: 1 | -1; skipped: number[] } | null;
  private off: (() => void) | null = null;
  /** Stops watching the list of voices for the passage that is with the engine. */
  private unwatch: (() => void) | null = null;
  private over = false;

  constructor(private readonly o: SpeakerOptions) {
    this.engine = o.engine;
    this.goal = { page: o.from.page, spot: o.from.spot, play: true, dir: 1, skipped: [] };
    this.state = { phase: "waiting", at: null, problem: "", note: "", rate: cleanRate(o.rate), voice: "", lang: "" };
  }

  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private set(patch: Partial<AloudState>) {
    if (this.over) return;
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** Start reading. Voices may still be on their way; there is nothing to say until one is here. */
  start(): void {
    const known = speechHere(this.engine);
    if (known === "yes") { this.settle(); return; }
    if (known === "no" || !this.engine) { this.stuck(NO_VOICE); return; }
    const { synth } = this.engine, until = Date.now() + VOICES_MS;
    const look = () => {
      const now = speechHere(this.engine);
      if (now === "unknown" && Date.now() < until) { clearTimeout(this.timer); this.timer = setTimeout(look, LOOK_MS); return; }
      this.off?.();
      clearTimeout(this.timer);
      if (now === "yes") this.settle(); else this.stuck(NO_VOICE);
    };
    synth.addEventListener?.("voiceschanged", look);
    this.off = () => { synth.removeEventListener?.("voiceschanged", look); this.off = null; };
    this.timer = setTimeout(look, LOOK_MS);
  }

  /** The PDF's text has come further, or its last form is in: go on if words were waited for, and find the passage again. */
  poke(): void {
    if (this.over) return;
    if (this.goal) { if (!this.off) this.settle(); return; }
    const { at } = this.state;
    if (!at) return;
    const page = this.o.source().model?.pages[at.page - 1];
    if (!page || page.pending || page === this.cut?.page) return;
    const was = this.index;
    const passages = this.passages(at.page) ?? [];
    let best = -1;
    passages.forEach((p, i) => { if (p.say === at.say && (best < 0 || Math.abs(i - was) < Math.abs(best - was))) best = i; });
    this.index = best >= 0 ? best : Math.max(0, Math.min(was, passages.length - 1));
    const now = passages[this.index];
    if (now && best >= 0) this.set({ at: now });
  }

  // ---------------------------------------------------------------- finding the words

  /** The passages of a page, or null while its text is not in yet. Only the page being read is kept. */
  private passages(n: number): Passage[] | null {
    const { model, textless } = this.o.source(), page = model?.pages[n - 1];
    if (!page || page.pending) return textless ? [] : null;
    if (this.cut?.page !== page) this.cut = { page, passages: passagesOf(page) };
    return this.cut.passages;
  }

  /** Go to what was asked for, over pages with no words. Waits when the text is not that far. */
  private settle(): void {
    const goal = this.goal, src = this.o.source();
    if (!goal || this.over) return;
    if (src.textless && !src.model) { this.stuck(src.failed ? NO_TEXT : NO_WORDS); return; }
    for (let page = goal.page; page >= 1 && page <= src.pages; page += goal.dir) {
      const passages = this.passages(page);
      if (!passages) { this.goal = { ...goal, page }; this.set({ phase: "waiting", problem: "" }); return; }
      if (!passages.length) {
        // The page they asked for has nothing to say: tell them, rather than start somewhere else.
        if (!this.state.at && goal.play && !goal.skipped.length && page === this.o.from.page) {
          this.nowhere = page;
          this.stuck(`Page ${this.label(page)} has no words to read. It may be a picture. Press Play to go on from the next page.`);
          return;
        }
        goal.skipped.push(page);
        continue;
      }
      this.goal = null;
      this.index = goal.dir < 0 ? passages.length - 1 : goal.spot && goal.spot.page === page ? passageAt(this.o.source().model?.pages[page - 1] ?? { blocks: [] }, passages, goal.spot) : 0;
      const at = passages[this.index] as Passage;
      if (!this.state.lang) this.language(passages);
      this.set({ at, note: this.skippedNote(goal.skipped) || (this.state.at?.page === page ? this.state.note : "") });
      if (goal.play) this.speak(); else this.set({ phase: "paused", problem: "" });
      return;
    }
    this.goal = null;
    if (goal.dir < 0) {
      // Nothing before the first words: they are said again.
      const at = this.state.at;
      if (at && goal.play) this.speak(); else this.set({ phase: at ? "paused" : "stuck" });
      return;
    }
    this.halt();
    this.set({ phase: "ended", note: "" });
  }
  /** A page with no words that was asked for: Play goes on after it. */
  private nowhere = 0;

  private label(page: number): string { return this.o.source().model?.pages[page - 1]?.label ?? String(page); }
  private skippedNote(pages: readonly number[]): string {
    if (!pages.length) return "";
    const a = Math.min(...pages), b = Math.max(...pages);
    return a === b ? `Page ${this.label(a)} has no words, so it was skipped.` : `Pages ${this.label(a)} to ${this.label(b)} have no words, so they were skipped.`;
  }

  private language(passages: readonly Passage[]) {
    let sample = "";
    for (const p of passages) { sample += ` ${p.say}`; if (sample.length > 2000) break; }
    const lang = readingLanguage(this.o.named, sample, this.o.person);
    this.wanted = this.o.kept?.(lang) ?? null;
    this.state = { ...this.state, lang };
  }

  // ---------------------------------------------------------------- speaking

  /** The voices that can be chosen, the likeliest first. Only ones on this device. */
  voices(): VoiceLike[] { return this.engine ? rankVoices(this.engine.synth.getVoices(), this.state.lang, this.o.person) : []; }

  private halt() {
    this.turn++;
    clearTimeout(this.timer);
    this.unwatch?.();
    if (!this.live) return;
    this.live = null;
    try { this.engine?.synth.cancel(); } catch { /* nothing is left to stop */ }
  }
  private stuck(problem: string) { this.off?.(); this.goal = null; this.halt(); this.set({ phase: "stuck", problem }); }

  private speak(): void {
    const { engine } = this, { at, lang, rate } = this.state;
    if (!engine || !at || this.over) return;
    this.halt();
    const mine = this.turn;
    // Asked again for every passage: a voice can go away, or a list can change, while the last one was spoken.
    const voice = pickVoice(engine.synth.getVoices(), lang, this.o.person, this.wanted ?? this.state.voice);
    if (!voice) {
      const any = localVoices(engine.synth.getVoices()).length > 0;
      this.stuck(any ? `No voice on this computer reads ${languageName(lang, this.o.person)}. Add one in the computer's speech settings, then try again.` : NO_VOICE);
      return;
    }
    let u: UtteranceLike;
    try {
      u = engine.utterance(at.say);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = rate;
    } catch { this.stuck(STOPPED); return; }
    // The engine must hold the very voice that was checked, or it would choose one itself.
    const held = u.voice as VoiceLike | null;
    if (!isLocal(voice) || !isLocal(held) || held.voiceURI !== voice.voiceURI || held.name !== voice.name) { this.stuck(NO_VOICE); return; }

    const begun = Date.now();
    let started = false, seen = false, idle = 0, until = begun + longest(at.say, rate);
    const mineStill = () => mine === this.turn && !this.over;
    const done = (quiet = true) => {
      if (!mineStill()) return;
      if (quiet) this.live = null;
      this.fast = Date.now() - begun < weight(at.say) * TOO_FAST_MS && weight(at.say) >= 12 ? this.fast + 1 : 0;
      if (this.fast >= 4) { this.fast = 0; this.stuck("The voice is not making any sound. Choose another one, or press Play to try again."); return; }
      this.retried = false;
      this.step(1);
    };
    const failed = (words: string) => {
      if (!mineStill()) return;
      // Once more: with another voice if this one has gone, or because the engine dropped the words.
      if (!this.retried) { this.retried = true; this.speak(); return; }
      this.retried = false;
      this.stuck(words);
    };
    u.onstart = () => { started = true; };
    u.onboundary = () => { started = true; until = Math.max(until, Date.now() + 8000); };
    u.onend = () => done();
    u.onerror = () => failed(started ? STOPPED : DID_NOT_START);
    const watch = () => {
      if (!mineStill()) return;
      const { speaking, pending } = engine.synth, now = Date.now();
      if (speaking) { seen = true; idle = 0; } else if (!pending) idle++;
      // Engines that never report the end: it was speaking, and has been quiet for two looks.
      if (seen && idle >= 2) { done(); return; }
      if (!started && !seen && !pending && now - begun >= DROPPED_MS) { failed(DID_NOT_START); return; }
      if (now >= until) { if (started || seen) done(false); else failed(DID_NOT_START); return; }
      this.timer = setTimeout(watch, WATCH_MS);
    };
    const other = this.state.voice !== "" && this.state.voice !== voice.voiceURI;
    this.set({ phase: "speaking", problem: "", voice: voice.voiceURI, ...(other ? { note: "The voice is no longer on this computer, so another one reads on." } : {}) });
    // A listener may have stopped it.
    if (!mineStill()) return;
    const allowed = () => mayRead(engine.synth.getVoices(), u.voice as VoiceLike | null);
    try {
      if (engine.synth.paused) engine.synth.resume();
      // The last thing before the words go: the list as it is now, and the voice the utterance holds now.
      if (!allowed()) { failed(NO_VOICE); return; }
      // An engine whose list loses this voice may finish with another of its own choosing, so the words are taken back at once.
      const changed = () => { if (mineStill() && !allowed()) this.speak(); };
      engine.synth.addEventListener?.("voiceschanged", changed);
      this.unwatch = () => { engine.synth.removeEventListener?.("voiceschanged", changed); this.unwatch = null; };
      this.live = u;
      engine.synth.speak(u as never);
    } catch { failed(DID_NOT_START); return; }
    if (mineStill()) this.timer = setTimeout(watch, WATCH_MS);
  }

  private step(dir: 1 | -1, play = true): void {
    // The page may have been cut anew since, and the view not yet have said so.
    this.poke();
    const { at } = this.state;
    if (!at) return;
    const passages = this.passages(at.page) ?? [], next = passages[this.index + dir];
    if (next) {
      this.index += dir;
      this.set({ at: next });
      if (play) this.speak(); else this.set({ phase: "paused", problem: "" });
      return;
    }
    this.halt();
    this.goal = { page: at.page + dir, play, dir, skipped: [] };
    this.settle();
  }

  // ---------------------------------------------------------------- the person's presses

  /** Stops at once; Play says the passage again from its start. */
  pause(): void {
    if (this.goal && this.state.phase === "waiting") { this.goal.play = false; this.set({ phase: "paused" }); return; }
    if (this.state.phase !== "speaking") return;
    this.halt();
    this.set({ phase: "paused" });
  }
  play(): void {
    if (this.state.phase === "speaking" || this.over) return;
    this.retried = false;
    if (this.goal) { this.goal.play = true; this.set({ phase: "waiting", problem: "" }); if (!this.off) this.settle(); return; }
    if (this.state.at) { this.speak(); return; }
    if (this.nowhere) { const page = this.nowhere + 1; this.goal = { page, play: true, dir: 1, skipped: [this.nowhere] }; this.nowhere = 0; this.settle(); return; }
    // There was no voice, or no words, when it was pressed: look again.
    this.goal = { page: this.o.from.page, spot: this.o.from.spot, play: true, dir: 1, skipped: [] };
    this.set({ phase: "waiting", problem: "" });
    this.start();
  }
  /** One passage on or back. Paused stays paused, on the passage gone to. */
  move(dir: 1 | -1): void {
    if (this.over || this.goal) return;
    this.retried = false; this.fast = 0;
    if (!this.state.at) { if (this.nowhere) this.play(); return; }
    this.step(dir, this.state.phase === "speaking");
  }
  setRate(rate: number): void {
    this.set({ rate: cleanRate(rate) });
    if (this.state.phase === "speaking") this.speak();
  }
  setVoice(uri: string): void {
    this.wanted = uri;
    this.fast = 0;
    this.set({ voice: uri });
    if (this.state.phase === "speaking" || (this.state.phase === "stuck" && this.state.at)) this.speak();
  }

  /** For good: nothing is said after this, whatever the engine still reports. */
  dispose(): void {
    this.off?.();
    this.halt();
    this.over = true;
    this.goal = null;
    this.cut = null;
    this.listeners.clear();
  }
}
type ModelPageRef = ReadingModel["pages"][number];
