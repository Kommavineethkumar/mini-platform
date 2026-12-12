/** A unit of canvas work. Lower `priority` runs first. */
export interface RenderJob {
  key: string;
  priority: number;
  run(): Promise<void>;
  cancel?(): void;
}

/** Jobs at or above this run one at a time and only when no lower job waits. */
export const THUMB_PRIORITY = 1000;
export const MAX_CANVAS_PIXELS = 16_777_216;
export const MAX_DPR = 3;
export const LIVE_PAGES = 12;

/** Backing-store scale for a page canvas: dpr, capped by MAX_DPR and the canvas pixel budget. */
export function outputScale(cssW: number, cssH: number, dpr: number): number {
  const base = Math.min(Number.isFinite(dpr) && dpr > 0 ? dpr : 1, MAX_DPR);
  const area = cssW * cssH;
  if (!Number.isFinite(area) || area <= 0) return base;
  return Math.min(base, Math.sqrt(MAX_CANVAS_PIXELS / area));
}

interface PendingEntry {
  job: RenderJob;
  seq: number;
}

interface RunningEntry {
  job: RenderJob;
  cancelled: boolean;
}

export class RenderQueue {
  private readonly concurrency: number;
  private readonly waiting = new Map<string, PendingEntry>();
  /** Jobs whose run() has not settled, including cancelled ones. */
  private readonly inFlight = new Set<RunningEntry>();
  /** Live (not cancelled) running jobs by key. */
  private readonly running = new Map<string, RunningEntry>();
  private idleWaiters: Array<() => void> = [];
  private seq = 0;
  private pumpScheduled = false;

  constructor(concurrency = 2) {
    this.concurrency = Number.isFinite(concurrency) && concurrency >= 1 ? Math.floor(concurrency) : 1;
  }

  get pending(): number {
    return this.waiting.size;
  }

  get active(): number {
    return this.inFlight.size;
  }

  request(job: RenderJob): void {
    if (this.running.has(job.key)) return;
    const prev = this.waiting.get(job.key);
    const seq = prev && prev.job.priority === job.priority ? prev.seq : this.seq++;
    this.waiting.set(job.key, { job, seq });
    this.schedulePump();
  }

  cancel(key: string): void {
    if (this.waiting.delete(key)) {
      this.schedulePump();
      return;
    }
    const entry = this.running.get(key);
    if (entry) this.cancelRunning(entry);
  }

  reset(): void {
    this.waiting.clear();
    for (const entry of [...this.running.values()]) this.cancelRunning(entry);
    this.checkIdle();
  }

  idle(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
      this.schedulePump();
    });
  }

  private cancelRunning(entry: RunningEntry): void {
    if (entry.cancelled) return;
    entry.cancelled = true;
    if (this.running.get(entry.job.key) === entry) this.running.delete(entry.job.key);
    try {
      entry.job.cancel?.();
    } catch {
      // a failing cancel must not break the queue
    }
  }

  private schedulePump(): void {
    if (this.pumpScheduled) return;
    this.pumpScheduled = true;
    queueMicrotask(() => {
      this.pumpScheduled = false;
      this.pump();
    });
  }

  private nextJob(): PendingEntry | undefined {
    let best: PendingEntry | undefined;
    let mainWaiting = false;
    // A cancelled draw can still be finishing work on this page's shared layers.
    const busy = new Set([...this.inFlight].map(({ job }) => job.key));
    for (const entry of this.waiting.values()) {
      if (entry.job.priority < THUMB_PRIORITY) mainWaiting = true;
      if (busy.has(entry.job.key)) continue;
      if (
        !best ||
        entry.job.priority < best.job.priority ||
        (entry.job.priority === best.job.priority && entry.seq < best.seq)
      ) {
        best = entry;
      }
    }
    return mainWaiting && best && best.job.priority >= THUMB_PRIORITY ? undefined : best;
  }

  private thumbRunning(): boolean {
    for (const entry of this.inFlight) {
      if (entry.job.priority >= THUMB_PRIORITY) return true;
    }
    return false;
  }

  private pump(): void {
    while (this.inFlight.size < this.concurrency) {
      const next = this.nextJob();
      if (!next) break;
      // the best pending job is a thumbnail only when no main job waits
      if (next.job.priority >= THUMB_PRIORITY && this.thumbRunning()) break;
      this.waiting.delete(next.job.key);
      this.start(next.job);
    }
    this.checkIdle();
  }

  private start(job: RenderJob): void {
    const entry: RunningEntry = { job, cancelled: false };
    this.inFlight.add(entry);
    this.running.set(job.key, entry);
    let result: Promise<void>;
    try {
      result = Promise.resolve(job.run());
    } catch (err) {
      result = Promise.reject(err);
    }
    const settle = (): void => {
      this.inFlight.delete(entry);
      if (this.running.get(job.key) === entry) this.running.delete(job.key);
      this.schedulePump();
    };
    result.then(settle, settle);
  }

  private checkIdle(): void {
    if (this.waiting.size > 0 || this.inFlight.size > 0 || this.idleWaiters.length === 0) return;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) resolve();
  }
}
