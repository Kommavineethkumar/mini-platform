// Plays a recording into a terminal of its own. Forward it writes what comes next; backward it starts over and writes everything up to
// there in one go, which a terminal reads many times faster than anybody could watch. Only one place is gone to at a time: while one is
// being drawn, the last one asked for waits.
import type { Terminal } from "@xterm/xterm";
import { type Event, sizeOf } from "./stream";
import { countAt, type Command, type Timeline } from "./timeline";

export const SPEEDS = [0.5, 1, 2, 4] as const;
/** xterm lets the page draw between two pieces, never within one. */
const PIECE = 32 * 1024;
/** More than this takes long enough to be seen passing by. */
const LONG = 150_000;

export type Screen = Pick<Terminal, "write" | "reset" | "resize" | "cols" | "rows" | "scrollToBottom">;
export interface Clock { now(): number; frame(fn: () => void): number; cancel(id: number): void }
export const pageClock: Clock = { now: () => performance.now(), frame: (fn) => requestAnimationFrame(fn), cancel: (id) => cancelAnimationFrame(id) };
export interface PlayerHooks { changed(): void; /** A long stretch is being drawn: keep the old picture until it is there. */ hold?(on: boolean): void }

export class Player {
  at = 0;
  private drawn = 0;
  playing = false;
  speed = 1;
  private pending = 0;
  private want: { done: number } | null = null;
  private holding = false;
  private last = 0;
  private frame = 0;
  private over = false;

  constructor(private readonly term: Screen, private readonly events: readonly Event[], private readonly size: { cols: number; rows: number }, private line: Timeline, private readonly hooks: PlayerHooks, private readonly clock: Clock = pageClock) {
    this.term.resize(size.cols, size.rows);
    this.go(countAt(line, 0));
  }
  get length(): number { return this.line.length; }
  get ended(): boolean { return this.at >= this.line.length; }
  /** How many events are on the screen, or will be as soon as it is drawn. */
  get done(): number { return this.want?.done ?? this.drawn; }
  get busy(): boolean { return this.pending > 0 || this.want !== null; }

  /** Long waits as they were, or shortened: the same moment, on another clock. */
  setLine(line: Timeline): void {
    const was = this.line.times[this.done - 1] ?? 0, now = line.times[this.done - 1] ?? 0, next = line.times[this.done] ?? line.length;
    this.at = this.ended ? line.length : Math.min(now + Math.max(0, this.at - was), next);
    this.line = line;
    this.hooks.changed();
  }
  play(): void {
    if (this.playing || this.over) return;
    if (this.ended) this.seek(0);
    this.playing = true; this.last = this.clock.now();
    this.frame = this.clock.frame(this.tick);
    this.hooks.changed();
  }
  pause(): void { if (!this.playing) return; this.playing = false; this.clock.cancel(this.frame); this.hooks.changed(); }
  toggle(): void { if (this.playing) this.pause(); else this.play(); }
  restart(): void { this.seek(0); this.play(); }
  seek(at: number): void {
    this.at = Math.max(0, Math.min(this.line.length, at));
    this.go(this.ended ? this.events.length : countAt(this.line, this.at));
    this.hooks.changed();
  }
  /** To where a command starts, before anything it printed. */
  seekTo(c: Command): void { this.at = c.at; this.go(c.index + 1); this.hooks.changed(); }
  dispose(): void { this.over = true; this.playing = false; this.want = null; this.clock.cancel(this.frame); }

  private tick = (): void => {
    if (!this.playing) return;
    const now = this.clock.now(), passed = Math.min(250, now - this.last) / 1000;
    this.last = now;
    // What was printed is still being drawn: the clock waits for the picture.
    if (!this.busy) {
      this.at = Math.min(this.line.length, this.at + passed * this.speed);
      const to = this.ended ? this.events.length : countAt(this.line, this.at);
      // A command gone to starts from its first line, though its output may have the same time.
      if (to > this.drawn) this.go(to);
      if (this.ended) this.playing = false;
      this.hooks.changed();
    }
    if (this.playing) this.frame = this.clock.frame(this.tick);
  };

  private go(done: number): void { this.want = { done }; this.run(); }
  private run(): void {
    if (this.pending || !this.want || this.over) return;
    const to = this.want.done, back = to < this.drawn;
    this.want = null;
    let amount = 0;
    for (let i = back ? 0 : this.drawn; i < to; i++) amount += this.events[i]?.[2].length ?? 0;
    if (amount > LONG && !this.holding) { this.holding = true; this.hooks.hold?.(true); }
    if (back) { this.term.reset(); this.term.resize(this.size.cols, this.size.rows); this.drawn = 0; }
    let text = "";
    const flush = (then?: () => void) => {
      for (let i = 0; i < text.length || (then && i === 0); i += PIECE) {
        const end = i + PIECE >= text.length;
        this.pending++;
        this.term.write(text.slice(i, i + PIECE), () => { this.pending--; if (this.over) return; if (end) then?.(); this.settled(); });
      }
      text = "";
    };
    for (; this.drawn < to; this.drawn++) {
      const [, kind, data] = this.events[this.drawn] ?? [0, "m", ""];
      if (kind === "o") text += data;
      const size = kind === "r" ? sizeOf(data) : null;
      if (size) flush(() => this.term.resize(size.cols, size.rows));
    }
    flush();
    this.settled();
  }
  private settled(): void {
    if (this.pending) return;
    if (this.want) { this.run(); return; }
    if (this.holding) { this.holding = false; this.term.scrollToBottom(); this.hooks.hold?.(false); }
  }
}
