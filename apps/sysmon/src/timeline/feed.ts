// The record as the open page sees it: what is kept, with the readings of this minute added, and the person's own three steps
// (stop or start recording, clear, save as a file). While a view is shown it also writes, since the host forgets its readings after
// five minutes of a view that asks every two seconds.
import type { Live } from "../live";
import { emptyRecord, fold, MINUTE, type UseRecord } from "./record";
import type { MomentAsk } from "../core/momentAsk";
import { type Cap, clear, keepSchedule, load, look, turn, WRITE_OPEN } from "./store";

export interface FeedDeps {
  cap: Cap;
  now?(): number;
}

export class Feed {
  /** Null until it was read. */
  record: UseRecord | null = null;
  /** The record could not be read. */
  failed = false;
  on = true;
  /** False when Mini may not look by itself, so only an open page records. */
  background = true;
  /** A moment somebody asked for (an alert): the card goes there. A new object asks again. */
  asked: MomentAsk | null = null;
  private kept: UseRecord | null = null;
  private drawnAt = 0;
  private lookedAt = 0;
  private busy = false;
  private listeners = new Set<() => void>();
  constructor(private d: FeedDeps, private live: Live) {}

  now(): number { return (this.d.now ?? Date.now)(); }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => void this.listeners.delete(fn); }
  private notify() { for (const l of this.listeners) l(); }
  open(ask: MomentAsk) { this.asked = { ...ask }; this.notify(); }

  async start(): Promise<void> {
    // Once Mini's resource use is allowed again, Mini may look by itself again too (it stopped when it was refused).
    let taken = this.live.taken !== null;
    this.live.subscribe(() => {
      const was = taken;
      taken = this.live.taken !== null;
      if (was && !taken) void this.sync();
      this.step();
    });
    await this.read();
  }

  /** Reads what is kept; also "Try again". */
  async read(): Promise<void> {
    try {
      this.kept = (await load(this.d.cap)).record ?? emptyRecord();
      this.failed = false;
      this.on = !this.kept.off;
      this.draw();
      this.step();
      await this.sync();
    } catch { this.failed = true; this.notify(); }
  }

  private async sync(): Promise<void> {
    try { await keepSchedule(this.d.cap, this.on); this.background = true; } catch { this.background = false; }
    this.notify();
  }

  /** With each reading: once a minute what is on screen moves on, and every few minutes it is written. */
  private step(): void {
    if (!this.kept || !this.on || this.live.taken || !this.live.snap) return;
    const now = this.now();
    // Both ways, for a clock that was put back.
    if (Math.abs(now - this.lookedAt) >= WRITE_OPEN) void this.write(now);
    else if (Math.abs(now - this.drawnAt) >= MINUTE / 2 || (this.record?.slots.length ?? 0) < 3) this.draw();
  }

  private draw(): void {
    const now = this.now();
    this.drawnAt = now;
    this.record = this.kept && this.on ? fold(this.kept, this.live.hist.map((p) => ({ t: p.t, cpu: p.cpu, mem: p.rss, g: p.g })), now, { disk: this.live.snap?.disk.scannedAt ? this.live.snap.disk.totalBytes : null }) : this.kept;
    this.notify();
  }

  private async write(now: number, every = WRITE_OPEN): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.lookedAt = now;
    const disk = this.live.snap?.disk;
    try { this.kept = (await look(this.d.cap, { now, every, disk: disk?.scannedAt ? { bytes: disk.totalBytes } : null })).record; this.on = !this.kept.off; }
    catch { /* the next look tries again; what is on screen stays */ } finally { this.busy = false; }
    this.draw();
  }

  async setOn(on: boolean): Promise<void> {
    if (on === this.on) return;
    const now = this.now();
    // What was read until now is still written; what is read while it is off never is.
    if (!on) await this.write(now, 0);
    this.kept = await turn(this.d.cap, on, now);
    this.on = on;
    if (on) this.lookedAt = now;
    this.draw();
    await this.sync();
  }

  async clear(): Promise<void> {
    this.kept = await clear(this.d.cap, this.now());
    this.lookedAt = this.now();
    this.draw();
  }
}

const feeds = new WeakMap<Live, Feed>();
/** Starts the record beside a live feed; the page finds it by that feed. */
export function startTimeline(live: Live, d: FeedDeps): Feed {
  const feed = new Feed(d, live);
  feeds.set(live, feed);
  void feed.start();
  return feed;
}
export const feedOf = (live: Live): Feed | null => feeds.get(live) ?? null;
