// Plays a recording: its parts one after another, as if it were one sound. The next part is made ready while this one plays, and a part
// ends at a quiet moment, so the step from one to the next is not heard. The place is always in ms from the start of the recording.
import { startsOf } from "./model";

/** What is needed of an `<audio>` element. */
export interface Sound { src: string; currentTime: number; playbackRate: number; preservesPitch?: boolean; readonly readyState: number; play(): Promise<void>; pause(): void; load(): void; onended: unknown; onerror: unknown; onloadedmetadata: unknown }
export interface PlayerDeps { make(): Sound; /** The address of the sound of part `n`. */ url(n: number): Promise<string>; free(url: string): void }
export interface PlayerState { playing: boolean; /** Waiting for the sound. */ loading: boolean; problem: string }

export class Player {
  state: PlayerState = { playing: false, loading: false, problem: "" };
  rate = 1;
  private starts: number[];
  private total: number;
  private subs = new Set<() => void>();
  /** Two elements that take turns, and which part each holds. */
  private decks: { s: Sound; n: number; url: string; ready: Promise<void> }[];
  private on = 0;
  /** Where it stands while no element is at it: before the first play, and at the end. */
  private rest = 0;
  private token = 0;

  constructor(private parts: readonly { ms: number }[], private d: PlayerDeps) {
    this.starts = startsOf(parts);
    this.total = parts.reduce((a, p) => a + p.ms, 0);
    this.decks = [0, 1].map(() => ({ s: d.make(), n: -1, url: "", ready: Promise.resolve() }));
  }
  get length() { return this.total; }
  subscribe(fn: () => void): () => void { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  private set(p: Partial<PlayerState>) { this.state = { ...this.state, ...p }; for (const f of [...this.subs]) f(); }

  get at(): number {
    const deck = this.decks[this.on];
    if (!deck || deck.n < 0 || !this.state.playing || this.state.loading) return this.rest;
    return Math.min(this.total, (this.starts[deck.n] ?? 0) + Math.min(this.parts[deck.n]?.ms ?? 0, deck.s.currentTime * 1000));
  }
  private partAt(ms: number): number { let n = 0; while (n + 1 < this.starts.length && (this.starts[n + 1] ?? 0) <= ms) n++; return n; }

  /** Put part `n` on a deck, once. */
  private load(i: number, n: number): Promise<void> {
    const deck = this.decks[i];
    if (!deck || deck.n === n) return deck?.ready ?? Promise.resolve();
    deck.n = n;
    deck.s.pause(); deck.s.onended = null;
    deck.ready = (async () => {
      const url = await this.d.url(n);
      if (deck.n !== n) { this.d.free(url); return; }
      if (deck.url) this.d.free(deck.url);
      deck.url = url;
      await new Promise<void>((ok, no) => {
        deck.s.onloadedmetadata = () => ok();
        deck.s.onerror = () => no(new Error("This part of the recording could not be played."));
        deck.s.src = url; deck.s.load();
      });
    })();
    deck.ready.catch(() => { if (deck.n === n) deck.n = -1; });
    return deck.ready;
  }

  async play(): Promise<void> {
    if (this.state.playing || !this.parts.length) return;
    if (this.rest >= this.total - 30) this.rest = 0;
    await this.from(this.rest);
  }
  private async from(ms: number): Promise<void> {
    const mine = ++this.token, n = this.partAt(ms), held = this.decks.findIndex((d) => d.n === n), i = held >= 0 ? held : this.on;
    this.rest = ms;
    this.decks[this.on]?.s.pause();
    this.set({ playing: true, loading: true, problem: "" });
    try {
      await this.load(i, n);
      if (mine !== this.token) return;
      const deck = this.decks[i];
      if (!deck) return;
      this.on = i;
      const s = deck.s;
      s.currentTime = Math.max(0, (ms - (this.starts[n] ?? 0)) / 1000);
      s.playbackRate = this.rate; s.preservesPitch = true;
      s.onended = () => { if (mine === this.token) this.next(n); };
      await s.play();
      if (mine !== this.token) return;
      this.set({ loading: false });
      if (n + 1 < this.parts.length) void this.load(1 - i, n + 1).catch(() => { /* asked again, and said, when its turn comes */ });
    } catch (e) {
      if (mine === this.token) this.set({ playing: false, loading: false, problem: e instanceof Error && e.message ? e.message : "The recording could not be played." });
    }
  }
  private next(n: number) {
    if (n + 1 < this.parts.length) { void this.from(this.starts[n + 1] ?? 0); return; }
    this.token++;
    this.rest = this.total;
    this.set({ playing: false });
  }
  pause() {
    if (!this.state.playing) return;
    this.rest = this.at;
    this.token++;
    this.decks[this.on]?.s.pause();
    this.set({ playing: false, loading: false });
  }
  toggle() { if (this.state.playing) this.pause(); else void this.play(); }
  /** Go there; it plays on when it was playing. */
  seek(ms: number, play = this.state.playing) {
    const to = Math.max(0, Math.min(this.total, ms));
    if (play) { void this.from(Math.min(to, Math.max(0, this.total - 30))); return; }
    this.rest = to;
    this.set({ problem: "" });
  }
  setRate(r: number) { this.rate = r; for (const d of this.decks) d.s.playbackRate = r; this.set({}); }
  close() { this.token++; for (const d of this.decks) { d.s.pause(); d.s.onended = d.s.onerror = d.s.onloadedmetadata = null; if (d.url) this.d.free(d.url); d.n = -1; d.url = ""; } this.subs.clear(); }
}
