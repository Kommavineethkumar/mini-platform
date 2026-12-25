// The live feed behind every System Monitor view: polls host.metrics while a view is visible and keeps the short history.
// Nothing runs while the view is hidden. The host does the sampling (and rate limiting); this only
// asks, never faster than the host allows, and backs off when told to.
import type { MetricsHistory, MetricsSnapshot } from "./core/types";
import { append, merge, ColorMap, type Point } from "./core/model";
import { metricsBack, metricsLost, refusedAccess, type AccessWord, type TakenBy } from "./accessTaken";

export interface LiveDeps {
  cap<T>(op: string, args?: unknown): Promise<T>;
  settings(): { refreshMs: number };
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(h: unknown): void;
  now?(): number;
}

/** The words for a failed call, as a sentence to a person. */
export function explainError(e: unknown): string {
  const err = e as { code?: string; message?: string } | undefined;
  switch (err?.code) {
    case "capability_not_granted": return "System Monitor was not allowed to see how much Mini uses. Allow it in Library, under System Monitor.";
    case "capability_not_declared": return "This copy of System Monitor does not ask to see Mini's resource use. Install the latest version from Library.";
    case "unsupported_role": return "This version of Mini cannot report its resource use.";
    default: return err?.message ? String(err.message) : "Mini could not read its resource use. It will try again.";
  }
}

/** Asking again cannot help here: this Mini, or this copy of the app, has nothing to answer with. */
const NO_USE = new Set(["capability_not_declared", "unsupported_role"]);

export class Live {
  snap: MetricsSnapshot | null = null;
  hist: Point[] = [];
  error: string | null = null;
  /** Whether looking again may clear `error`, so a view offers it. */
  canRetry = false;
  colors = new ColorMap();
  hidden = false;
  /** The person paused updates: nothing is asked on a timer, and what is on screen stays. Refresh still looks once. */
  paused = false;
  /** Set while a manual action (refresh disk, clear) runs, for buttons. */
  busy = false;
  /**
   * Set while Mini's resource use is not allowed (accessTaken.ts): nothing is asked on a timer then, and what is on screen
   * stays as it was read. Only a look the person causes (the view shown again, Refresh) asks once more; one that goes
   * through, or the shell's word that it was put back, starts the feed again.
   */
  taken: TakenBy | null = null;
  /** When a look while `taken` was refused again (unix ms), so the banner can say it is still not allowed; else null. */
  lookedAt: number | null = null;
  private timer: unknown = null;
  private running = false;
  private inflight = false;
  private delay = 0;
  private listeners = new Set<() => void>();
  private tickGen = 0;
  /** Bumped by each word about access, so an answer to a call sent before the word cannot undo what the word said. */
  private accessGen = 0;

  constructor(private d: LiveDeps) {}

  subscribe(fn: () => void) { this.listeners.add(fn); return () => void this.listeners.delete(fn); }
  private notify() { for (const l of this.listeners) l(); }

  async start() {
    if (this.running) return;
    this.running = true;
    await Promise.all([
      this.d.cap<MetricsHistory>("history", {}).then((h) => {
        if (h?.samples?.length) {
          this.hist = merge(this.hist, h);
          if (this.snap) this.notify();
        }
      }).catch(() => { /* the first snapshot reports the problem */ }),
      this.tick(),
    ]);
  }

  stop() {
    this.running = false;
    this.clear();
  }

  /** A view went to the background or came back: nothing is asked while hidden, and coming back looks at once. */
  setHidden(h: boolean) {
    if (h === this.hidden) return;
    this.hidden = h;
    if (h) this.clear();
    else if (this.running) void this.tick();
  }

  /** Pause or resume updates; resuming looks at once. */
  setPaused(p: boolean) {
    if (p === this.paused) return;
    this.paused = p;
    if (p) { this.clear(); this.notify(); }
    else { this.notify(); if (this.running && !this.hidden && !this.taken) void this.tick(); }
  }

  private clear() {
    if (this.timer !== null) (this.d.clearTimer ?? clearTimeout)(this.timer as never);
    this.timer = null;
    this.tickGen++;
  }

  private schedule(ms: number) {
    this.clear();
    if (!this.running || this.hidden || this.taken || this.paused) return;
    const gen = this.tickGen;
    this.timer = (this.d.setTimer ?? setTimeout)(() => { if (gen === this.tickGen) void this.tick(); }, ms);
  }

  /** One look now (also used by "Refresh"). */
  async tick(args: Record<string, unknown> = {}) {
    if (this.inflight || this.hidden) return;
    this.inflight = true;
    const { refreshMs } = this.d.settings();
    const gen = this.accessGen;
    try {
      const s = await this.d.cap<MetricsSnapshot>("snapshot", args);
      this.snap = s;
      this.hist = append(this.hist, s);
      this.error = null;
      this.delay = Math.max(refreshMs, s.minIntervalMs);
      // A look that went through while stopped means it was allowed again with no word (the Trust ledger, another window).
      // A word that came while this call was out wins: the call was sent before it.
      if (this.taken && gen === this.accessGen) { this.taken = null; this.lookedAt = null; }
    } catch (e) {
      const detail = (e as { detail?: { reason?: string; retryAfterMs?: number } }).detail;
      if (refusedAccess(e)) {
        // Refused for want of a grant: stop asking rather than ask again every 30 seconds. A put-back word that came while
        // this call was out wins, and the feed goes on.
        if (gen === this.accessGen) this.stopAsking(this.taken ? "again" : "refusal");
      } else if (detail?.reason === "rate_limited") this.delay = (detail.retryAfterMs ?? 5000) + 250;
      else { this.error = explainError(e); this.canRetry = !NO_USE.has(String((e as { code?: string })?.code)); this.delay = Math.min(30_000, Math.max(refreshMs, this.delay * 2)); }
    } finally {
      this.inflight = false;
      this.notify();
      this.schedule(this.delay || refreshMs);
    }
  }

  /** Ask the host to walk its folders again (it limits how often), then look. Nothing is asked while it is not allowed. */
  async refreshDisk() {
    if (this.taken) return;
    this.busy = true; this.notify();
    const gen = this.accessGen;
    try {
      await this.d.cap("disk", { refresh: true });
      await this.tick();
    } catch (e) {
      if (refusedAccess(e)) { if (gen === this.accessGen) this.stopAsking("refusal"); }
      else { this.error = explainError(e); this.canRetry = true; }
    } finally {
      this.busy = false; this.notify();
    }
  }

  /**
   * The shell's word that the person took an area back on the map, or put it back (`mini.on("access")`). Losing Mini's
   * resource use stops the feed at once, before its next ask is refused; getting it back looks at once when a view is shown.
   * Any other area is not System Monitor's and is left alone. It never asks for or changes access.
   */
  access(change: AccessWord) {
    if (metricsLost(change)) {
      this.accessGen++;
      this.taken = "word";
      this.lookedAt = null;
      this.error = null;
      this.clear();
      this.notify();
    } else if (metricsBack(change)) {
      this.accessGen++;
      if (!this.taken) return;
      this.taken = null;
      this.lookedAt = null;
      this.error = null;
      this.notify();
      if (this.running && !this.hidden) void this.tick();
    }
  }

  /** An action of the page's own (Open folder, Clear cache) was refused for want of a grant: the feed stops as for a look. */
  refused(e: unknown): boolean {
    if (!refusedAccess(e)) return false;
    this.stopAsking(this.taken ? "again" : "refusal");
    this.notify();
    return true;
  }

  /** Stop the timer and say why. "again": already stopped, and the look the person caused was refused too. */
  private stopAsking(why: TakenBy | "again") {
    if (why === "again") this.lookedAt = (this.d.now ?? Date.now)();
    else { this.taken = this.taken ?? why; this.lookedAt = null; }
    this.error = null;
    this.clear();
  }
}
