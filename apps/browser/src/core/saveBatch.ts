// Coalesced, optionally deferred saves (browser perf #9). Each change used to be its own read, compare-and-swap write
// and publish; a batcher collects changes into one save instead:
//
// - A batch accepts changes until its save *starts* (not until it is queued), so a burst — a page load's url, title
//   and touch, or a signal effect dispatching from inside a dispatch — costs one round trip, and changes made while
//   an earlier save is in flight ride along with the next one. Order is kept: one batch at a time, groups in order.
// - A batch of only non-urgent changes (a late title, an activate, a touch) waits `debounceMs` after the last
//   change (never more than `maxWaitMs` after the first). Any urgent change in the batch starts it at once.
// - Waiting on the result asks for it now: `await`, `.then`, `.catch` or `.finally` on the returned save starts a
//   deferred batch immediately, so a caller that needs the save stored never pays the debounce. Fire-and-forget
//   callers (`void dispatch(...)`) get the debounce.
// - `flush()` starts whatever waits (for pagehide, a hidden page, beforeunload, a hand-off to another view).

/**
 * A promise that tells its batch when someone waits on it. Native `await` of a subclass goes through `then` (its
 * constructor is not `Promise`), so awaiting is a demand just like `.then`.
 */
export class LazySave<T> extends Promise<T> {
  onDemand: (() => void) | undefined;
  // biome-ignore lint/suspicious/noThenProperty: a Promise subclass's own `then`, so awaiting the save starts its batch
  override then<A = T, B = never>(ok?: ((value: T) => A | PromiseLike<A>) | null, no?: ((reason: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    this.onDemand?.();
    return super.then(ok, no);
  }
}

export interface SaveBatcherOptions<A, R> {
  /** One save of every group collected, oldest first. */
  run: (groups: A[][]) => Promise<R>;
  /** True: the batch holding this change saves at once instead of after the debounce. */
  urgent: (change: A) => boolean;
  /** Put the save in line (the caller's queue); the batch stops accepting changes when the job starts. */
  enqueue: (job: () => Promise<void>) => void;
  debounceMs: number;
  maxWaitMs: number;
  now?: () => number;
}

export interface SaveBatcher<A, R> {
  /** Add one group of changes; the returned save settles when the batch holding it is stored. */
  add(group: A[]): LazySave<R>;
  /** Start the waiting batch now; wait for it or the already running save to settle. */
  flush(): Promise<void>;
  /** A batch is collecting or waiting for its debounce. */
  waiting(): boolean;
}

interface Batch<A, R> {
  groups: A[][];
  queued: boolean;
  first: number;
  save: LazySave<R>;
  resolve: (r: R) => void;
  reject: (e: unknown) => void;
}

export function saveBatcher<A, R>(o: SaveBatcherOptions<A, R>): SaveBatcher<A, R> {
  const now = o.now ?? Date.now;
  let open: Batch<A, R> | null = null;
  let inFlight: Batch<A, R> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stopTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };

  const start = (b: Batch<A, R>) => {
    if (b.queued) return;
    b.queued = true;
    stopTimer();
    o.enqueue(async () => {
      if (open === b) open = null;
      inFlight = b;
      try { b.resolve(await o.run(b.groups)); } catch (e) { b.reject(e); }
      finally { inFlight = null; }
    });
  };

  const create = (): Batch<A, R> => {
    let resolve!: (r: R) => void;
    let reject!: (e: unknown) => void;
    const save = new LazySave<R>((res, rej) => { resolve = res; reject = rej; });
    const b: Batch<A, R> = { groups: [], queued: false, first: now(), save, resolve, reject };
    save.onDemand = () => start(b);
    return b;
  };

  return {
    add(group) {
      if (!open) open = create();
      const b = open;
      b.groups.push(group);
      if (b.queued) return b.save;
      if (group.some(o.urgent)) {
        start(b);
      } else {
        stopTimer();
        const wait = Math.max(0, Math.min(o.debounceMs, b.first + o.maxWaitMs - now()));
        timer = setTimeout(() => { timer = null; start(b); }, wait);
      }
      return b.save;
    },
    flush() {
      const b = open ?? inFlight;
      if (!b) return Promise.resolve();
      start(b);
      return b.save.then(() => {}, () => {});
    },
    waiting: () => !!open && !open.queued,
  };
}
