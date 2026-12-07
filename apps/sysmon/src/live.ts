// The live feed behind every System Monitor view: polls host.metrics while a view is visible and keeps the short history.
// Nothing runs while the view is hidden. The host does the sampling (and rate limiting); this only
// asks, never faster than the host allows, and backs off when told to.
import type { MetricsHistory, MetricsSnapshot } from "./core/types";
import { append, merge, ColorMap, type Point } from "./core/model";

export interface LiveDeps {
  cap<T>(op: string, args?: unknown): Promise<T>;
  settings(): { refreshMs: number };
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(h: unknown): void;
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

export class Live {
  snap: MetricsSnapshot | null = null;
  hist: Point[] = [];
  error: string | null = null;
  colors = new ColorMap();
  hidden = false;
  /** Set while a manual action (refresh disk, clear) runs, for buttons. */
  busy = false;
  private timer: unknown = null;
  private running = false;
  private inflight = false;
  private delay = 0;
  private listeners = new Set<() => void>();
  private tickGen = 0;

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

  private clear() {
    if (this.timer !== null) (this.d.clearTimer ?? clearTimeout)(this.timer as never);
    this.timer = null;
    this.tickGen++;
  }

  private schedule(ms: number) {
    this.clear();
    if (!this.running || this.hidden) return;
    const gen = this.tickGen;
    this.timer = (this.d.setTimer ?? setTimeout)(() => { if (gen === this.tickGen) void this.tick(); }, ms);
  }

  /** One look now (also used by "Refresh"). */
  async tick(args: Record<string, unknown> = {}) {
    if (this.inflight || this.hidden) return;
    this.inflight = true;
    const { refreshMs } = this.d.settings();
    try {
      const s = await this.d.cap<MetricsSnapshot>("snapshot", args);
      this.snap = s;
      this.hist = append(this.hist, s);
      this.error = null;
      this.delay = Math.max(refreshMs, s.minIntervalMs);
    } catch (e) {
      const detail = (e as { detail?: { reason?: string; retryAfterMs?: number } }).detail;
      if (detail?.reason === "rate_limited") this.delay = (detail.retryAfterMs ?? 5000) + 250;
      else { this.error = explainError(e); this.delay = Math.min(30_000, Math.max(refreshMs, this.delay * 2)); }
    } finally {
      this.inflight = false;
      this.notify();
      this.schedule(this.delay || refreshMs);
    }
  }

  /** Ask the host to walk its folders again (it limits how often), then look. */
  async refreshDisk() {
    this.busy = true; this.notify();
    try {
      await this.d.cap("disk", { refresh: true });
      await this.tick();
    } catch (e) {
      this.error = explainError(e);
    } finally {
      this.busy = false; this.notify();
    }
  }

}
