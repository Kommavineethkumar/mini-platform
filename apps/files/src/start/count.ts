// The start page (Labs): what is in the workspace, counted in the background. It walks through Files' own list, a few folders at a time
// with a rest between them, waits while Files is out of sight, and keeps the last result on this device with the time it was made.
// One count for each workspace, however many times the page is opened.
import { isParts } from "../finder/parts";
import { onOwn } from "../newhere/own";
import { walk, type ListedEntry, type WalkLimits } from "../space/walk";
import { COUNT_KEY, countedOf, readCounted, topOf, type Counted, type Fact, type TopEntry } from "./model";

export const COUNT_LIMITS: WalkLimits = { items: 80_000, depth: 24, ms: 120_000, at: 3 };
/** How long a result holds when the page is opened again: longer the longer it took to make. One that something was changed after, less. */
export const OLD_MS = 10 * 60_000, FRESH_MS = 30_000, TOUCHED_MS = 5_000;
export const holdsFor = (took: number): number => Math.min(OLD_MS, Math.max(FRESH_MS, took * 60));
const TELL_MS = 300;

type Entry = ListedEntry & { mtime?: number | null };
export interface CountIo {
  list(folder: string): Promise<{ entries: readonly Entry[] }>;
  /** Let the window draw, and wait for as long as nobody can see Files. */
  rest(): Promise<void>;
  load(): Promise<unknown>;
  save(value: unknown): Promise<void>;
  /** Every file of a count that has ended, for whoever keeps something of it (overtime/). */
  ended?(files: readonly Fact[], at: number, partly: boolean): void;
  now?(): number;
}
export interface CountState {
  counting: boolean;
  /** Files seen by the count that runs. */
  seen: number;
  /** The last result, this session's or the one that was kept. */
  counted?: Counted;
  /** Every file, once a count has ended in this session; while the first one runs, the files so far. */
  files?: readonly Fact[];
  whole: boolean;
  /** The folder itself could not be read. */
  failed?: unknown;
}

export class Count {
  state: CountState = { counting: false, seen: 0, whole: false };
  private readonly fns = new Set<() => void>();
  private loading?: Promise<void>;
  private turn = 0;
  /** Something changed here since the last count began. */
  private touched = false;
  private readonly off: () => void;
  private readonly io: CountIo;
  private readonly limits: WalkLimits;
  constructor(io: CountIo, limits: WalkLimits = COUNT_LIMITS) {
    this.io = io; this.limits = limits;
    this.off = onOwn(() => { this.touched = true; });
  }
  on(fn: () => void): () => void { this.fns.add(fn); return () => { this.fns.delete(fn); }; }
  private put(next: Partial<CountState>) { this.state = { ...this.state, ...next }; for (const fn of this.fns) fn(); }
  private now() { return this.io.now?.() ?? Date.now(); }

  /** What was kept, read once. */
  load(): Promise<void> {
    this.loading ??= this.io.load().then((value) => { const counted = readCounted(value); if (counted && !this.state.counted) this.put({ counted }); }, () => undefined);
    return this.loading;
  }
  /** The page is on screen: count, unless the last result still holds. */
  async look(): Promise<void> {
    await this.load();
    const { counted, counting } = this.state, age = counted ? this.now() - counted.at : Number.POSITIVE_INFINITY;
    if (!counting && (age > holdsFor(counted?.took ?? 0) || age < 0 || (this.touched && age > Math.max(TOUCHED_MS, (counted?.took ?? 0) * 10)))) await this.run();
  }
  /** Something in the folder changed while the page is on screen. */
  note(): void { this.touched = true; void this.look(); }
  /** What the top folder holds now. When it is not what was counted, that count is over. */
  async top(entries: readonly TopEntry[]): Promise<void> {
    await this.load();
    const { counted, counting } = this.state;
    if (counted && !counting && counted.top !== topOf(entries)) await this.run();
  }
  /** Every file is wanted, not only the sums. */
  async all(): Promise<void> { await this.load(); if (!this.state.whole && !this.state.counting) await this.run(); }

  async run(): Promise<void> {
    const turn = ++this.turn, files: Fact[] = [], folders: string[] = [], { io } = this, live = () => turn === this.turn;
    // The time nobody was looking does not count against the limit.
    const began = this.now();
    let rested = 0, told = began, top = "";
    this.touched = false;
    this.put({ counting: true, seen: 0, failed: undefined, ...(this.state.whole ? {} : { files }) });
    try {
      const seen = await walk("", {
        now: () => this.now() - rested, stopped: () => !live(),
        list: async (folder) => {
          const from = this.now();
          await io.rest();
          rested += Math.max(0, this.now() - from - 50);
          const { entries } = await io.list(folder);
          if (!Array.isArray(entries)) throw new Error("Files could not read this folder.");
          if (!folder) top = topOf(entries);
          const beside = new Set(entries.map((e) => e.name));
          const mine = entries.filter((e) => !(e.kind === "dir" && isParts(e.name, beside)));
          if (live()) for (const e of mine) {
            if (e.hidden || e.blocked) continue;
            if (e.kind === "dir") folders.push(e.path);
            else if (e.kind === "file") files.push({ path: e.path, size: Number.isFinite(e.size) && e.size > 0 ? e.size : 0, mtime: typeof e.mtime === "number" && e.mtime > 0 ? e.mtime : 0 });
          }
          return { entries: mine };
        },
        progress: () => { const at = this.now(); if (live() && at - told >= TELL_MS) { told = at; this.put({ seen: files.length }); } },
      }, this.limits);
      if (!live()) return;
      const counted = countedOf(files, folders, seen.ended !== "all" || seen.failed > 0, this.now(), this.now() - began - rested, top);
      this.put({ counting: false, seen: files.length, counted, files, whole: true });
      io.ended?.(files, counted.at, !!counted.partly);
      await io.save({ v: 1, ...counted }).catch(() => undefined);
    } catch (failed) { if (live()) this.put({ counting: false, failed }); }
  }
  stop(): void { this.turn++; this.off(); }
}

export { COUNT_KEY };
