// The code of a task (Labs, `labsTask`): what is kept (./model.ts), in the host's key-value store (storage.kv, already scoped to app and
// workspace), one key for each board. A change is a small function of what is kept, run at once on what this pane knows and again on
// what is stored when it is written: two panes both keep theirs. Best effort: a refused read or write is logged and nothing more.
import type { RecentKv } from "../recent";
import { type Kept, NOTHING, readKept, tasksKey } from "./model";

export const WRITE_DELAY_MS = 600;
const TRIES = 5;
export type Change = (kept: Kept) => Kept;
export type Where = Parameters<typeof tasksKey>[0];
interface Opts { delayMs?: number; log?: (what: string, e: unknown) => void }
/** What is kept under one key for each board: its empty form, how it is read back, and its key. */
export interface Form<K> { nothing: K; read(raw: unknown): K; key(where: Where): string }

export class BoardStore<K> {
  kept: K;
  /** What is stored has been read. */
  loaded = false;
  private key = "";
  private ws = "";
  /** Changes that are not in the storage yet, in order. */
  private waiting: ((kept: K) => K)[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private turn: Promise<void> = Promise.resolve();
  private readonly delay: number;
  private readonly log: (what: string, e: unknown) => void;

  constructor(private readonly form: Form<K>, private readonly kv: RecentKv | null, private readonly changed: () => void, opts: Opts = {}) {
    this.kept = form.nothing;
    this.delay = opts.delayMs ?? WRITE_DELAY_MS;
    this.log = opts.log ?? ((what, e) => console.warn(`[editor] ${what}`, e));
  }

  /** The board of this place. What waited for another one is sent to that one first. */
  open(where: Where, workspace: string): Promise<void> {
    void this.flush();
    this.key = this.form.key(where); this.ws = workspace;
    this.waiting = []; this.kept = this.form.nothing; this.loaded = false;
    this.changed();
    return this.look();
  }

  /** Read again what is stored: another pane may have kept something. */
  look(): Promise<void> {
    const { key, ws, kv } = this;
    if (!kv) { this.loaded = true; return Promise.resolve(); }
    return this.next(async () => {
      const raw = key === this.key ? await kv.get(key, ws) : undefined;
      if (key === this.key) this.known(this.form.read(raw));
    }, "could not read which code belongs to which task");
  }
  private known(stored: K): void {
    this.loaded = true;
    const kept = this.waiting.reduce((k, change) => change(k), stored);
    if (JSON.stringify(kept) === JSON.stringify(this.kept)) return;
    this.kept = kept;
    this.changed();
  }

  change(change: (kept: K) => K): void {
    const kept = change(this.kept);
    if (kept === this.kept && this.loaded) return;
    this.kept = kept;
    this.waiting.push(change);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush(); }, this.delay);
    this.changed();
  }

  /** Write what is waiting now: hidden, another workspace, switched off. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    const { kv, key, ws } = this, mine = this.waiting;
    if (!kv || !mine.length) return this.turn;
    return this.next(async () => {
      const count = mine.length;
      if (!count) return;
      for (let i = 0; i < TRIES; i++) {
        const raw = await kv.get(key, ws), next = mine.slice(0, count).reduce((k, change) => change(k), this.form.read(raw));
        const swapped = kv.compareExchange ? await kv.compareExchange(key, raw ?? undefined, next, ws) : undefined;
        if (swapped === undefined) await kv.set(key, next, ws);
        if (swapped === false) continue;
        mine.splice(0, count);
        if (key === this.key && mine === this.waiting) this.known(next);
        return;
      }
    }, "could not keep which code belongs to which task");
  }

  private next(run: () => Promise<void>, what: string): Promise<void> {
    this.turn = this.turn.then(run).catch((e: unknown) => this.log(what, e));
    return this.turn;
  }
}

export class TaskStore extends BoardStore<Kept> {
  constructor(kv: RecentKv | null, changed: () => void, opts?: Opts) { super({ nothing: NOTHING, read: readKept, key: tasksKey }, kv, changed, opts); }
}
