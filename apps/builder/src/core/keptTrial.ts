// What was put in while trying an app, kept in Builder's own storage beside the app (never in the project, which has a size limit):
// by app and by the data it started with. docs/design/builder-saved-data.md
import type { RowsKv } from "./keptRows";

const PREFIX = "builder:trial:";
/** All of it for one app and one start, in characters. More is not kept, and the screen says so. */
export const TRIAL_MAX = 4 * 1024 * 1024;
/** One part. Mini takes 1 MiB under a key: no character here is more than three bytes once it is written down. */
const PART = 300_000;
const WAIT_MS = 500;

/** What was put in while Builder is open, by `project|start`: it is there again after a look at Start, also without a storage. */
export const looked = new Map<string, Record<string, unknown>>();
/** The ones whose kept things were read: what is in `looked` is newer from then on. */
export const seen = new Set<string>();
const forget = (project: string) => { for (const at of [`${project}|empty`, `${project}|sample`]) { looked.delete(at); seen.delete(at); } };

/** Said on the window each time something put in while trying an app was kept. */
export const TRIED = "bd:tried";

export type TrialState = "kept" | "big" | "failed";
type Kv = Record<string, unknown>;
interface Index { v: 1; gen: string; parts: number; chars: number }
const isIndex = (v: unknown): v is Index => {
  const x = v as Partial<Index> | null;
  return !!x && typeof x === "object" && x.v === 1 && typeof x.gen === "string" && Number.isInteger(x.parts) && (x.parts as number) > 0 && (x.parts as number) <= 100 && Number.isInteger(x.chars);
};
/** Parts that never cut a character in two. */
export function cutUp(text: string, most = PART): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length; ) {
    let end = Math.min(text.length, at + most);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

export class TrialStore {
  private waiting = new Map<string, { kv: Kv; said: (s: TrialState) => void; timer: ReturnType<typeof setTimeout> }>();
  private busy = new Map<string, Promise<void>>();
  private gone = new Set<string>();
  constructor(private kv: RowsKv) {
    if (typeof window !== "undefined") window.addEventListener("pagehide", () => this.flush());
  }

  private away(key: string) { return this.kv.delete ? this.kv.delete(key) : this.kv.set(key, null); }
  private key(project: string, seat: string) { return `${PREFIX}${project}:${seat}`; }
  /** One write after the other for each place. */
  private inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
    const next = (this.busy.get(key) ?? Promise.resolve()).then(work);
    this.busy.set(key, next.then(() => {}, () => {}));
    return next;
  }

  /** What was kept, or null. A damaged value is as good as none. Throws when storage does not answer: then nothing may be written over it. */
  read(project: string, seat: string): Promise<Kv | null> {
    const key = this.key(project, seat), soon = this.waiting.get(key);
    if (soon) return Promise.resolve(soon.kv);
    return this.inTurn(key, async () => {
      const at = await this.kv.get(key);
      if (!isIndex(at)) return null;
      const parts = await Promise.all(Array.from({ length: at.parts }, (_, n) => this.kv.get(`${key}:${at.gen}:${n}`)));
      const text = parts.every((p) => typeof p === "string") ? parts.join("") : "";
      if (text.length !== at.chars) return null;
      try { const v: unknown = JSON.parse(text); return v && typeof v === "object" && !Array.isArray(v) ? (v as Kv) : null; } catch { return null; }
    });
  }

  /** Keeps it, a moment after the last change. */
  keep(project: string, seat: string, kv: Kv, said: (s: TrialState) => void = () => {}): void {
    if (this.gone.has(project)) return;
    const key = this.key(project, seat);
    clearTimeout(this.waiting.get(key)?.timer);
    this.waiting.set(key, { kv, said, timer: setTimeout(() => { void this.write(key); }, WAIT_MS) });
  }
  /** Builder closes: what waits goes now. */
  flush(): Promise<unknown> { return Promise.all([...this.waiting.keys()].map((k) => this.write(k))); }

  private write(key: string): Promise<void> {
    const it = this.waiting.get(key);
    if (!it) return Promise.resolve();
    clearTimeout(it.timer);
    this.waiting.delete(key);
    return this.inTurn(key, async () => {
      const text = JSON.stringify(it.kv);
      // What was kept before stays: it is older, but whole.
      if (text.length > TRIAL_MAX) { it.said("big"); return; }
      try {
        const had = await this.kv.get(key), parts = cutUp(text);
        const gen = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        // What names the parts is written after them, and the old ones go last: a write that breaks off leaves what was kept.
        await Promise.all(parts.map((p, n) => this.kv.set(`${key}:${gen}:${n}`, p)));
        await this.kv.set(key, { v: 1, gen, parts: parts.length, chars: text.length } satisfies Index);
        if (isIndex(had)) await Promise.all(Array.from({ length: had.parts }, (_, n) => this.away(`${key}:${had.gen}:${n}`)));
        it.said("kept");
        if (typeof window !== "undefined") window.dispatchEvent(new Event(TRIED));
      } catch { it.said("failed"); }
    });
  }

  /** Lets go of one start of an app. */
  async drop(project: string, seat: string): Promise<void> {
    const key = this.key(project, seat);
    clearTimeout(this.waiting.get(key)?.timer);
    this.waiting.delete(key);
    await this.inTurn(key, async () => {
      const had = await this.kv.get(key);
      await this.away(key);
      const parts = this.kv.list ? (await this.kv.list(`${key}:`)) : isIndex(had) ? Array.from({ length: had.parts }, (_, n) => `${key}:${had.gen}:${n}`) : [];
      await Promise.all(parts.map((k) => this.away(k)));
    });
  }

  /** The app is deleted: all of its own goes. What it had, for Undo. */
  async remove(project: string): Promise<[string, Kv][]> {
    this.gone.add(project);
    const had: [string, Kv][] = [];
    for (const seat of ["empty", "sample"]) {
      try {
        const kv = await this.read(project, seat);
        if (kv) had.push([seat, kv]);
        await this.drop(project, seat);
      } catch { /* storage is away: the app is deleted all the same */ }
    }
    forget(project);
    return had;
  }
  async putBack(project: string, had: [string, Kv][]): Promise<void> {
    this.gone.delete(project);
    for (const [seat, kv] of had) this.keep(project, seat, kv);
    await this.flush();
  }
}

const stores = new WeakMap<RowsKv, TrialStore>();
/** The one store over a storage. */
export function trialStore(kv: RowsKv): TrialStore {
  let s = stores.get(kv);
  if (!s) { s = new TrialStore(kv); stores.set(kv, s); }
  return s;
}
