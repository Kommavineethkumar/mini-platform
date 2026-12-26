// One recording as it is made: what the terminal received, when, and its size. Only output goes in; nothing here sees a key pressed.
// It stays in memory as it came until it is stopped, and is covered (cover.ts) before anything else gets to read it.
import type { Event } from "./stream";

export const TIME_MAX = 30 * 60_000;
/** Characters of output: a few megabytes. */
export const SIZE_MAX = 4_000_000;
/** Pieces that come this close together are one moment: nobody sees the difference, and there is a bound to how many there are. */
const TOGETHER_MS = 16;
/** What the shell says about a command that starts: its words, and that it runs now. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
const STARTS = /\x1b\](?:133;C|7771;cmd)[^\x07\x1b]*(?:\x07|\x1b\\)/g;

export type Why = "stopped" | "ended" | "closed" | "time" | "size";
export interface Raw { cols: number; rows: number; startedAt: number; ms: number; events: Event[]; why: Why }

export class Recorder {
  private readonly events: Event[] = [];
  private readonly decoder = new TextDecoder();
  private pieces: string[] = [];
  private pieceAt = 0;
  private size = 0;
  private start = 0;
  private again = false;
  why: Why | null = null;
  readonly startedAt: number;

  /** `full`: called once when a limit is reached; the recording has stopped then. */
  constructor(readonly cols: number, readonly rows: number, private readonly clock: () => number, private readonly full: (why: Why) => void) {
    this.start = clock();
    this.startedAt = Date.now();
  }
  get ms(): number { return Math.max(0, Math.min(TIME_MAX, this.clock() - this.start)); }
  private seconds(ms: number): number { return Math.round(ms) / 1000; }
  private flush(): void { if (this.pieces.length) this.events.push([this.seconds(this.pieceAt), "o", this.pieces.join("")]); this.pieces = []; }

  /** What was on the screen when it began: the first picture. It may come a moment after the first output. */
  first(screen: string): void { if (screen) { this.events.unshift([0, "o", screen]); this.size += screen.length; } }
  output(bytes: Uint8Array): void {
    if (this.why || this.check()) return;
    const text = this.decoder.decode(bytes, { stream: true });
    // Its commands ran before: they are not started a second time in the player's list.
    this.write(this.again ? text.replace(STARTS, "") : text);
    this.again = false;
  }
  /** The screen starts over: what comes next is everything the host kept, sent again in one piece. */
  wipe(): void { if (!this.why) { this.write("\x1bc"); this.again = true; } }
  private write(text: string): void {
    if (!text) return;
    if (this.size + text.length > SIZE_MAX) { this.stop("size"); this.full("size"); return; }
    this.size += text.length;
    const now = this.ms;
    if (this.pieces.length && now - this.pieceAt >= TOGETHER_MS) this.flush();
    if (!this.pieces.length) this.pieceAt = now;
    this.pieces.push(text);
  }
  resize(cols: number, rows: number): void { if (this.why) return; this.flush(); this.events.push([this.seconds(this.ms), "r", `${cols}x${rows}`]); }
  /** True when its time is up (and it has stopped). */
  check(): boolean { if (this.why) return true; if (this.clock() - this.start < TIME_MAX) return false; this.stop("time"); this.full("time"); return true; }

  private made: Raw | null = null;
  stop(why: Why): Raw {
    if (this.made) return this.made;
    this.why = why;
    const ms = this.ms;
    this.flush();
    this.made = { cols: this.cols, rows: this.rows, startedAt: this.startedAt, ms, events: this.events, why };
    return this.made;
  }
}
