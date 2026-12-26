// Reads the open article aloud, paragraph by paragraph, with the voices of this device: the same ones Mini's Voice app speaks with
// (`speechSynthesis`). Voice's own action is made for a sentence or two: it answers before it has spoken, takes no more than 1200
// letters and may start listening afterwards, so a page cannot be read through it. Here nothing leaves the device: voices that send
// the words to a server are not used.
import { useEffect, useReducer } from "preact/hooks";
import { languageOf, pieces, spoken, voiceFor } from "../core/spoken";

/** One paragraph: what is said, and where it stands on the page. */
export interface Passage { text: string; range: Range }

export const SPEEDS = [0.8, 1, 1.2, 1.5, 2] as const;
export interface Listening { /** The paragraph being read, from 0. */ at: number; of: number; paused: boolean; speed: number; /** What went wrong, for a person. */ problem?: string }

const NONE = "This device has no voice that reads aloud.";
const QUIET = "The voice did not speak. Press Play to try again.";
/** How often to look whether the engine still speaks: some never say that they are done. */
const LOOK = 2500;

const NOT_READ = "pre, table, .wide, .pic-none, .sr-only, [aria-hidden=true]";
const BLOCKS = "p, li, h2, h3, h4, blockquote, figcaption";
/** The paragraphs of an article in order, its title first. Code, tables and addresses are not read, and of a picture only its caption. */
export function passagesOf(art: Element): Passage[] {
  const out: Passage[] = [];
  const body = art.querySelector(".art-body"), title = art.querySelector("h1");
  for (const el of [...(title ? [title] : []), ...(body?.querySelectorAll(BLOCKS) ?? [])]) {
    if (el.closest(NOT_READ)) continue;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes: Text[] = [];
    // A list inside a point of a list has points of its own.
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) if (n.data.trim() && (n.parentElement?.closest(`${BLOCKS}, h1`) ?? el) === el && !n.parentElement?.closest(NOT_READ)) nodes.push(n);
    const first = nodes[0], last = nodes.at(-1), text = spoken(nodes.map((n) => n.data).join(""));
    if (!first || !last || !/[\p{L}\p{N}]/u.test(text)) continue;
    const range = document.createRange();
    range.setStart(first, 0); range.setEnd(last, last.length);
    out.push({ text: el.tagName === "FIGCAPTION" ? `Picture: ${text}` : text, range });
  }
  return out;
}

const synth = (): SpeechSynthesis | null => (typeof window !== "undefined" && window.speechSynthesis && typeof SpeechSynthesisUtterance === "function" ? window.speechSynthesis : null);
/** Can anything be read aloud here at all? Asking also has the engine get its voices ready. */
export const canListen = (): boolean => { const s = synth(); s?.getVoices(); return !!s; };

/** The voices; some engines have them only a moment after they were first asked. */
async function voicesOf(s: SpeechSynthesis): Promise<SpeechSynthesisVoice[]> {
  const now = s.getVoices();
  if (now.length) return now;
  return new Promise((done) => {
    const end = () => { clearTimeout(timer); s.removeEventListener?.("voiceschanged", end); done(s.getVoices()); };
    const timer = setTimeout(end, 1500);
    s.addEventListener?.("voiceschanged", end);
  });
}
const nameOf = (lang: string): string => { try { return new Intl.DisplayNames(undefined, { type: "language" }).of(lang) ?? lang; } catch { return lang; } };

export class Listener {
  now: Listening | null = null;
  private list: Passage[] = [];
  private voices: SpeechSynthesisVoice[] = [];
  private lang: string | undefined;
  private queue: string[] = [];
  /** Each thing said has a number, so that what the engine still tells about an earlier one is not heard. */
  private turn = 0;
  private timer = 0;
  /** Held while it speaks: an engine forgets one that nobody holds, and never says that it ended. */
  private speaking: SpeechSynthesisUtterance | null = null;
  private readonly heard = new Set<() => void>();
  /** `ended`: the article was read to its end. */
  constructor(private readonly ended: () => void = () => {}) {}

  listen(f: () => void): () => void { this.heard.add(f); return () => { this.heard.delete(f); }; }
  private set(now: Listening | null): void { this.now = now; for (const f of [...this.heard]) f(); }
  passage(): Passage | null { return this.now ? this.list[this.now.at] ?? null : null; }

  /** Starts at a paragraph. Answers why it cannot, in a sentence, or null when it reads. */
  async start(list: Passage[], at: number, speed: number): Promise<string | null> {
    this.stop();
    const s = synth(), turn = this.turn;
    if (!s) return NONE;
    if (!list.length) return "There is nothing here to read aloud.";
    // When the voices are there already the first words follow the press at once: some engines speak only then.
    const there = s.getVoices(), voices = there.length ? there : await voicesOf(s);
    if (turn !== this.turn) return null;
    const lang = languageOf(list.map((p) => p.text).join("\n"));
    if (!voiceFor(voices, lang, navigator.language)) {
      const here = voices.some((v) => v.localService);
      return lang && here ? `This device has no voice for ${nameOf(lang)}. You can add one in the device's own settings, where its voices are.` : `${NONE} You can add one in the device's own settings, where its voices are.`;
    }
    Object.assign(this, { list, voices, lang });
    this.set({ at: Math.max(0, Math.min(at, list.length - 1)), of: list.length, paused: false, speed });
    this.read();
    return null;
  }

  private quiet(): void {
    this.turn++;
    clearTimeout(this.timer);
    // Only what still speaks is broken off: some engines swallow the next words after a needless cancel.
    if (this.speaking) { this.speaking = null; try { synth()?.cancel(); } catch { /* it was done */ } }
  }
  /** The paragraph from its start. */
  private read(): void { this.queue = pieces(this.passage()?.text ?? ""); this.say(); }
  /** What is left of the paragraph, a piece at a time, then the next one. */
  private say(): void {
    const s = synth(), now = this.now, text = this.queue[0];
    if (!s || !now) return;
    this.quiet();
    if (text === undefined) {
      if (now.at + 1 >= now.of) { this.stop(); this.ended(); return; }
      this.set({ ...now, at: now.at + 1 });
      this.read();
      return;
    }
    const turn = this.turn, u = new SpeechSynthesisUtterance(text);
    const mine = languageOf(this.passage()?.text ?? ""), voice = (mine && voiceFor(this.voices, mine, navigator.language)) || voiceFor(this.voices, this.lang, navigator.language);
    if (voice) { u.voice = voice; u.lang = voice.lang; }
    u.rate = now.speed;
    const next = () => { if (turn === this.turn) { this.queue.shift(); this.say(); } };
    const fail = () => { if (turn === this.turn) { this.quiet(); if (this.now) this.set({ ...this.now, paused: true, problem: QUIET }); } };
    let began = false, still = 0;
    u.onstart = () => { began = true; };
    u.onend = () => { if (this.speaking === u) this.speaking = null; next(); };
    u.onerror = fail;
    const look = () => {
      if (turn !== this.turn) return;
      if (s.speaking && (began || still < 4)) still = began ? 0 : still + 1;
      else if (++still >= 2) { if (began) next(); else fail(); return; }
      this.timer = window.setTimeout(look, LOOK);
    };
    this.timer = window.setTimeout(look, LOOK);
    this.speaking = u;
    s.speak(u);
  }

  /** Stops speaking and goes on later from the start of the sentence: the engines' own pause does not hold everywhere. */
  pause(): void { if (this.now && !this.now.paused) { this.quiet(); this.set({ ...this.now, paused: true }); } }
  play(): void {
    if (!this.now?.paused) return;
    const { problem: _problem, ...now } = this.now;
    this.set({ ...now, paused: false });
    this.say();
  }
  toggle(): void { if (this.now?.paused) this.play(); else this.pause(); }
  /** To the next paragraph or the one before; while paused it only moves there. */
  step(by: 1 | -1): void {
    const now = this.now, at = (now?.at ?? 0) + by;
    if (!now || at < 0 || at >= now.of) return;
    this.quiet();
    this.set({ ...now, at });
    this.queue = pieces(this.passage()?.text ?? "");
    if (!now.paused) this.say();
  }
  setSpeed(speed: number): void {
    if (!this.now) return;
    this.set({ ...this.now, speed });
    if (!this.now.paused) this.say();
  }
  stop(): void {
    const was = !!this.now;
    this.quiet();
    this.list = []; this.queue = [];
    if (was) this.set(null);
  }
}

export function useListening(l: Listener): Listening | null {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => l.listen(() => again(0)), [l]);
  return l.now;
}
