// Small choices this device remembers for a person: the kind of the last session, a session's card order, sounds, when they
// were last in a session, what they have read. Read and written at once, like the browser's `localStorage`, but kept in this
// app's own storage (`mini.kv`): Creative runs in a frame without storage of its own, where `localStorage` throws and
// everything put there would be gone the next time Creative opens.
//
// - `open` fills it once, before the first screen (main.tsx) and again when the person or the workspace changes (App.tsx).
//   Each person in each workspace has their own.
// - A change is written on at once. One made before the filling has come back wins over what was stored; where both are
//   records by name (marks, pins read), the two are put together, so nothing older is lost.
// - Values that could not be read are never written over: changes then last while Creative is open.
// - Of what is kept for each session only the latest `KEPT_SESSIONS` stay, and a value over `KEPT_LONGEST` is not stored.
// - Outside Mini (a page of its own, tests) there is nothing to open, and it is `localStorage` where that works, else memory.
import type { Kv } from "@mini/sdk";
import { KEPT_PREFIX } from "./keptPrefix";

export type KeptKv = Pick<Kv, "get" | "set" | "delete" | "list">;
/** Whose choices these are. */
export interface KeptFor { person: string; workspace?: string }

export { KEPT_PREFIX };
/** How many values about single sessions stay: the most recently changed. */
export const KEPT_SESSIONS = 300;
/** The longest value that is stored. */
export const KEPT_LONGEST = 64_000;
/** Keys that hold something about one session, so they add up; the others are one each. */
const PER_SESSION = /^creative\.(seen|looked|lookedTo|last|arrived|screenPeek|order|together|came|cameTo|recap\.shown|report|along\.try|heard\.hidden|hostnotes\.seen|namesOff\.mine)\./;

const prefixOf = (who: KeptFor): string => `${KEPT_PREFIX}${JSON.stringify([who.person])}:`;
/** Where a value is stored for this person. */
export const keptKey = (who: KeptFor, key: string): string => prefixOf(who) + key;

interface Stored { v: string; at: number }
const readStored = (value: unknown): Stored | null => {
  const s = (typeof value === "object" && value !== null ? value : {}) as Partial<Stored>;
  return typeof s.v === "string" && s.v.length <= KEPT_LONGEST && typeof s.at === "number" && Number.isFinite(s.at) ? { v: s.v, at: s.at } : null;
};

/** Two records by name put together, the newer one's names first; the newer value alone when either is something else. */
function together(older: string, newer: string): string {
  try {
    const [a, b] = [JSON.parse(older), JSON.parse(newer)] as unknown[];
    const record = (v: unknown) => typeof v === "object" && v !== null && !Array.isArray(v);
    return record(a) && record(b) ? JSON.stringify({ ...(a as object), ...(b as object) }) : newer;
  } catch { return newer; }
}

/** One person's values in one workspace. A closed one still finishes its own writes. */
class Drawer {
  readonly items = new Map<string, Stored>();
  /** What was stored has been read. */
  known = false;
  /** Changed before that: written once it has. A key that is not in `items` was taken away. */
  private early = new Set<string>();
  private busy = new Set<string>();
  private again = new Set<string>();
  readonly who: KeptFor;
  private kv: KeptKv;
  private clock: () => number;
  constructor(who: KeptFor, kv: KeptKv, clock: () => number) { this.who = who; this.kv = kv; this.clock = clock; }

  async read(): Promise<void> {
    const { kv, who } = this, prefix = prefixOf(who);
    const keys = await kv.list(prefix, who.workspace);
    const values = await Promise.all(keys.map((k) => kv.get<unknown>(k, who.workspace)));
    keys.forEach((full, i) => {
      const key = full.slice(prefix.length), was = readStored(values[i]), now = this.items.get(key);
      if (!was) return;
      if (!this.early.has(key)) this.items.set(key, was);
      else if (now) this.items.set(key, { v: together(was.v, now.v), at: now.at });
    });
    this.known = true;
    for (const key of this.early) this.write(key);
    this.early.clear();
    this.trim();
  }

  put(key: string, v: string | null): void {
    if (v === null ? !this.items.has(key) && this.known : this.items.get(key)?.v === v) return;
    if (v === null) this.items.delete(key); else this.items.set(key, { v, at: this.clock() });
    if (!this.known) { this.early.add(key); return; }
    this.write(key);
    if (v !== null) this.trim();
  }

  private trim(): void {
    const each = [...this.items].filter(([k]) => PER_SESSION.test(k));
    if (each.length <= KEPT_SESSIONS) return;
    for (const [key] of each.sort((a, b) => b[1].at - a[1].at).slice(KEPT_SESSIONS)) { this.items.delete(key); this.write(key); }
  }

  /** Writes a value as it is now, at once; changes made while it is on its way go in one more write after it. */
  private write(key: string): void {
    if (this.busy.has(key)) { this.again.add(key); return; }
    const value = this.items.get(key), full = keptKey(this.who, key);
    if (value && value.v.length > KEPT_LONGEST) return;
    this.busy.add(key);
    const done = () => { this.busy.delete(key); if (this.again.delete(key)) this.write(key); };
    // Not stored this time: it still lasts while Creative is open, and the next change tries again.
    Promise.resolve().then(() => value ? this.kv.set(full, value, this.who.workspace) : this.kv.delete(full, this.who.workspace)).then(done, done);
  }
}

export class Kept {
  private here: Drawer | null = null;
  private reading: Promise<void> | null = null;
  private settled = true;
  /** For a page without storage, while it is open. */
  private loose = new Map<string, string>();
  private subs = new Set<() => void>();
  private clock: () => number;
  /** Goes up when the values become someone else's, so a late write can tell that it is not for them. */
  turn = 0;
  constructor(clock: () => number = Date.now) { this.clock = clock; }

  /** Turns to this person's values. Resolves once they are here, or could not be read; null when there is nothing to wait for.
   *  Without app storage (outside Mini) it closes, and `localStorage` is used. */
  open(who: KeptFor, kv: KeptKv | undefined): Promise<void> | null {
    const same = this.here && this.here.who.person === who.person && this.here.who.workspace === who.workspace;
    if (same && kv) return this.settled ? null : this.reading;
    this.close();
    if (!kv) return null;
    const drawer = new Drawer(who, kv, this.clock);
    this.here = drawer;
    this.settled = false;
    this.reading = drawer.read().catch(() => undefined).then(() => {
      if (this.here !== drawer) return;
      this.settled = true;
      if (drawer.known) for (const f of [...this.subs]) f();
    });
    return this.reading;
  }

  close(): void {
    if (this.here) this.turn++;
    this.here = null; this.reading = null; this.settled = true;
  }

  /** Whether what was kept is known, so a value that is missing means there never was one. */
  get known(): boolean {
    if (this.here) return this.here.known;
    try { return typeof localStorage !== "undefined" && localStorage !== null; } catch { return false; }
  }

  getItem(key: string): string | null {
    if (this.here) return this.here.items.get(key)?.v ?? null;
    try { return localStorage.getItem(key); } catch { return this.loose.get(key) ?? null; }
  }

  setItem(key: string, value: string): void {
    if (this.here) { this.here.put(key, value); return; }
    try { localStorage.setItem(key, value); } catch { this.loose.set(key, value); }
  }

  removeItem(key: string): void {
    if (this.here) { this.here.put(key, null); return; }
    try { localStorage.removeItem(key); } catch { this.loose.delete(key); }
  }

  /** The keys that begin with `prefix`. */
  keys(prefix: string): string[] {
    let all: string[];
    if (this.here) all = [...this.here.items.keys()];
    else try { all = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? ""); } catch { all = [...this.loose.keys()]; }
    return all.filter((k) => k.startsWith(prefix));
  }

  /** Calls `f` when values that were stored have come in, for a screen that was drawn before. */
  onArrive(f: () => void): () => void {
    this.subs.add(f);
    return () => { this.subs.delete(f); };
  }
}

/** The one Creative uses. */
export const onDevice = new Kept();
