// The live feed behind every System Monitor view: polls host.metrics while a view is visible, keeps the short history, and
// publishes the sidebar rows. Nothing runs while the view is hidden. The host does the sampling (and rate limiting); this only
// asks, never faster than the host allows, and backs off when told to.
import type { MetricsHistory, MetricsSnapshot, SidebarEntry } from "./core/types";
import { append, merge, sidebarEntries, ColorMap, type Point } from "./core/model";

export interface LiveDeps {
  cap<T>(op: string, args?: unknown): Promise<T>;
  sidebar: { set(entries: SidebarEntry[]): Promise<unknown>; remove(ids: string[]): Promise<unknown> };
  settings(): { sidebarStatus: boolean; refreshMs: number };
  now?(): number;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(h: unknown): void;
}

/** Sidebar rows change at most this often: each publish is a write in the host and a redraw in the shell. */
export const PUBLISH_EVERY_MS = 5000;
export const SIDEBAR_IDS = ["cpu", "memory", "disk"];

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
  private lastPublish = 0;
  private published = false;
  private delay = 0;
  private listeners = new Set<() => void>();
  private tickGen = 0;

  constructor(private d: LiveDeps) {}

  private now() { return this.d.now ? this.d.now() : Date.now(); }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => void this.listeners.delete(fn); }
  private notify() { for (const l of this.listeners) l(); }

  async start() {
    if (this.running) return;
    this.running = true;
    try { this.hist = merge(this.hist, await this.d.cap<MetricsHistory>("history", {})); } catch { /* the first snapshot reports the problem */ }
    await this.tick();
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
      await this.publish();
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
    try { await this.d.cap("disk", { refresh: true }); } catch (e) { this.error = explainError(e); }
    this.busy = false;
    await this.tick();
  }

  /** The sidebar rows follow the setting: written at most every few seconds, removed when switched off or when the view closes. */
  async publish(force = false) {
    const { sidebarStatus } = this.d.settings();
    if (!this.snap) return;
    if (!sidebarStatus) { if (this.published) await this.unpublish(); return; }
    const t = this.now();
    if (!force && this.published && t - this.lastPublish < PUBLISH_EVERY_MS) return;
    try { await this.d.sidebar.set(sidebarEntries(this.snap, this.hist, t)); this.published = true; this.lastPublish = t; } catch { /* the sidebar is optional */ }
  }

  async unpublish() {
    this.published = false;
    try { await this.d.sidebar.remove(SIDEBAR_IDS); } catch { /* best effort at close */ }
  }
}
