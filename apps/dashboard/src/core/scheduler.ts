// Refreshing every widget on its own `refreshSec`, without a timer per widget.
//
// One timer waits for the next widget that is due. Refreshes run a few at a time. While the Dashboard is hidden nothing
// runs and nothing is scheduled; when it comes back, anything that went stale refreshes at once. A widget that fails
// retries with a growing delay (so a broken action is not hammered), and a manual refresh always runs.
import { MIN_REFRESH } from "./types";

export interface Clock {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}
export const realClock: Clock = { now: () => Date.now(), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

interface Entry { id: string; every: number; load: () => Promise<void>; lastStart: number; lastOk: boolean; fails: number; nextAt: number; running: boolean; hasRun: boolean; rerun: boolean; kept: boolean }

/** A load that only came too early says how soon to try again (`retryMs`); anything else that throws is a failure and backs off. */
const retryMsOf = (err: unknown): number | undefined => {
  const ms = (err as { retryMs?: unknown } | null)?.retryMs;
  return typeof ms === "number" && ms > 0 ? ms : undefined;
};
const SOON_MAX = 60_000;
/** Time enough away to have changed something in another app. A shorter look elsewhere reads nothing again. */
const AWAY_MS = 3_000;
/** Mini starts on what is due as the Dashboard shows, and a read that finds it at that gets what was there before: look once more. */
const LOOK_AGAIN_MS = 1_500;

export interface SchedulerOptions { clock?: Clock; concurrency?: number; maxBackoffMs?: number }

export class Scheduler {
  private entries = new Map<string, Entry>();
  private paused = false;
  private pausedAt = 0;
  private again: unknown = null;
  private handle: unknown = null;
  private active = 0;
  private queue: string[] = [];
  private readonly clock: Clock;
  private readonly concurrency: number;
  private readonly maxBackoff: number;

  constructor(opts: SchedulerOptions = {}) {
    this.clock = opts.clock ?? realClock;
    this.concurrency = opts.concurrency ?? 3;
    this.maxBackoff = opts.maxBackoffMs ?? 15 * 60_000;
  }

  /** Start tracking a widget: it loads right away (unless paused), then every `refreshSec` (at least 30 s). `refreshSec` 0 = load once.
   * `kept`: Mini keeps the answer and knows when its app changed something, so a look on coming back costs next to nothing.
   * `readAt`: it was read then and still shows that. While that is recent it is not read again before its time. */
  add(id: string, refreshSec: number, load: () => Promise<void>, kept = false, readAt = 0): void {
    this.remove(id);
    const every = refreshSec > 0 ? Math.max(MIN_REFRESH, refreshSec) * 1000 : 0;
    const e: Entry = { id, every, load, lastStart: 0, lastOk: true, fails: 0, nextAt: this.clock.now(), running: false, hasRun: false, rerun: false, kept };
    this.entries.set(id, e);
    if (readAt > 0 && !kept && this.clock.now() - readAt < (every ? Math.max(15_000, every / 2) : Infinity)) {
      e.lastStart = readAt; e.hasRun = true; e.nextAt = every ? readAt + every : Infinity;
      this.arm();
      return;
    }
    if (!this.paused) this.enqueue(id); else this.arm();
  }

  remove(id: string): void {
    this.entries.delete(id);
    this.queue = this.queue.filter((q) => q !== id);
    this.arm();
  }

  has(id: string): boolean { return this.entries.has(id); }
  get isPaused(): boolean { return this.paused; }
  get size(): number { return this.entries.size; }

  /** Refresh one widget now ("on demand"). A hidden Dashboard stays quiet: the widget is marked due and runs when it comes back. */
  refresh(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    e.nextAt = this.clock.now();
    if (e.running) { e.rerun = true; return; }
    if (this.paused) return;
    this.enqueue(id);
  }

  refreshAll(): void { for (const id of this.entries.keys()) this.refresh(id); }

  /**
   * The Dashboard got focus or came back to view: refresh what is older than its interval (or half of it, at least 15 s). What
   * Mini keeps is asked for after any time away: the person may just have changed it in its app, and "Nothing due" would be untrue.
   */
  onFocus(away = false): void {
    if (this.paused) return;
    const now = this.clock.now();
    for (const e of this.entries.values()) {
      if (e.running) continue;
      const age = now - e.lastStart;
      const threshold = away && e.kept ? 0 : e.every ? Math.max(15_000, e.every / 2) : Infinity;
      if (e.rerun || !e.hasRun || age >= threshold || !e.lastOk) this.enqueue(e.id);
    }
  }

  pause(): void {
    if (!this.paused) this.pausedAt = this.clock.now();
    this.paused = true;
    if (this.handle !== null) { this.clock.clearTimer(this.handle); this.handle = null; }
    if (this.again !== null) { this.clock.clearTimer(this.again); this.again = null; }
    this.queue = [];
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    const away = this.clock.now() - this.pausedAt >= AWAY_MS;
    this.onFocus(away);
    if (away && [...this.entries.values()].some((e) => e.kept)) this.again = this.clock.setTimer(() => {
      this.again = null;
      for (const e of this.entries.values()) if (e.kept) this.enqueue(e.id);
    }, LOOK_AGAIN_MS);
    this.arm();
  }

  dispose(): void { this.pause(); this.entries.clear(); }

  // ---------------------------------------------------------------- internals
  private enqueue(id: string): void {
    const e = this.entries.get(id);
    if (!e || e.running || this.queue.includes(id)) return;
    this.queue.push(id);
    this.pump();
  }

  private pump(): void {
    while (!this.paused && this.active < this.concurrency && this.queue.length) {
      const id = this.queue.shift()!;
      const e = this.entries.get(id);
      if (!e || e.running) continue;
      void this.run(e);
    }
  }

  private async run(e: Entry): Promise<void> {
    e.running = true; e.rerun = false; this.active++;
    e.lastStart = this.clock.now();
    let soon: number | undefined;
    try { await e.load(); e.lastOk = true; e.fails = 0; }
    catch (err) { e.lastOk = false; e.fails++; soon = retryMsOf(err); }
    finally {
      e.running = false; e.hasRun = true; this.active--;
      if (this.entries.get(e.id) === e) {
        e.nextAt = e.rerun ? this.clock.now() : soon !== undefined ? this.clock.now() + Math.min(SOON_MAX, soon * 2 ** (e.fails - 1)) : e.every ? this.clock.now() + (e.lastOk ? e.every : Math.min(this.maxBackoff, Math.max(e.every, 30_000) * 2 ** (e.fails - 1))) : Infinity;
      }
      this.pump();
      this.arm();
    }
  }

  /** One timer for the soonest due widget. */
  private arm(): void {
    if (this.handle !== null) { this.clock.clearTimer(this.handle); this.handle = null; }
    if (this.paused) return;
    let next = Infinity;
    for (const e of this.entries.values()) if (!e.running && e.nextAt < next) next = e.nextAt;
    if (!Number.isFinite(next)) return;
    const wait = Math.max(0, next - this.clock.now());
    this.handle = this.clock.setTimer(() => { this.handle = null; this.tick(); }, wait);
  }

  private tick(): void {
    const now = this.clock.now();
    for (const e of this.entries.values()) if (!e.running && e.nextAt <= now) this.enqueue(e.id);
    this.arm();
  }
}
