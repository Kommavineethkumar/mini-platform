// The limits as the open page sees them: what is kept, read again now and then because the background look writes it, and the
// person's own steps. It never judges and never speaks (alerts/store.ts does).
import type { Live } from "../live";
import type { Feed } from "../timeline/feed";
import { emptyRecord, MINUTE } from "../timeline/record";
import type { Cap } from "../timeline/store";
import { type AlertState, turnedOff, type What, withLimits } from "./model";
import { changeAlerts, loadAlerts } from "./store";

export class Alerts {
  /** Null until it was read. */
  state: AlertState | null = null;
  failed = false;
  /** Whether System Monitor's notices also show outside Mini's window; null when Mini cannot say. */
  outside: boolean | null = null;
  /** Mini may show System Monitor's notices. */
  allowed = true;
  dnd = false;
  private readAt = 0;
  private listeners = new Set<() => void>();
  constructor(private cap: Cap, readonly feed: Feed) {}

  now(): number { return this.feed.now(); }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => void this.listeners.delete(fn); }
  private notify() { for (const l of this.listeners) l(); }

  async start(): Promise<void> {
    // Only while a card shows them: the sidebar panel has none.
    this.feed.subscribe(() => { if (this.listeners.size > 0 && this.now() - this.readAt >= MINUTE) void this.read(); });
    await this.read();
  }

  async read(): Promise<void> {
    this.readAt = this.now();
    const [kept, dnd] = await Promise.all([
      loadAlerts(this.cap).catch(() => null),
      this.cap<{ on?: unknown; outside?: unknown }>("notify", "dnd", {}).catch((e: unknown) => ((e as { code?: string } | null)?.code === "capability_not_granted" ? "refused" as const : null)),
    ]);
    this.failed = kept === null;
    if (kept) this.state = kept.state;
    this.allowed = dnd !== "refused";
    this.dnd = dnd !== null && dnd !== "refused" && dnd.on === true;
    this.outside = dnd !== null && dnd !== "refused" && typeof dnd.outside === "boolean" ? dnd.outside : null;
    this.notify();
  }

  private async change(f: (s: AlertState) => AlertState): Promise<void> {
    this.state = await changeAlerts(this.cap, this.now(), f);
    this.failed = false;
    this.notify();
  }
  /** One that is not named stays as it is kept, which may be newer than what this page shows. */
  setLimits(at: Partial<Record<What, number | null>>): Promise<void> {
    const now = this.now(), of = (s: AlertState, w: What) => { const v = at[w]; return v === undefined ? s.limits[w]?.at ?? null : v; };
    return this.change((s) => withLimits(s, { mem: of(s, "mem"), cpu: of(s, "cpu"), disk: of(s, "disk") }, now));
  }
  turnOff(): Promise<void> { const now = this.now(); return this.change((s) => turnedOff(s, now)); }
  /** 0 ends it. It ends by itself too: the look compares it with the time. */
  quiet(until: number): Promise<void> { return this.change((s) => ({ ...s, quietUntil: until })); }
  /** With the record its moments go too. What is over a limit right now stays, or it would be told a second time. */
  forget(): Promise<void> { return this.change((s) => (s.episodes.some((e) => e.to !== null) ? { ...s, episodes: s.episodes.filter((e) => e.to === null) } : s)); }
}

const all = new WeakMap<Feed, Alerts>();
/** Starts the limits beside the record; the page finds them by it. */
export function startAlerts(feed: Feed, cap: Cap): Alerts {
  const a = new Alerts(cap, feed);
  all.set(feed, a);
  void a.start();
  return a;
}
export const alertsOf = (feed: Feed | null): Alerts | null => (feed && all.get(feed)) ?? null;

/** What Mini uses now, by the record's last minute and the last count of its folders. */
export function nowOf(live: Live, feed: Feed): { mem: number; cpu: number; disk: number | null } | null {
  const last = (feed.record ?? emptyRecord()).slots.at(-1), snap = live.snap;
  if (!snap) return null;
  const fresh = last && feed.now() - last.to < 5 * MINUTE ? last : null;
  return { mem: fresh?.mem ?? snap.totals.rssBytes, cpu: fresh?.cpu ?? snap.totals.cpu, disk: snap.disk.scannedAt === null ? null : snap.disk.totalBytes };
}
