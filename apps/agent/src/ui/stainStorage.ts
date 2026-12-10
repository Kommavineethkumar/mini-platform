// Stain (labs, moonshots.html#stain): where the Agent keeps its Stain lists across a reload, the presses (ui/stainKept.ts)
// and the addresses the person allowed a clean send to (ui/stainKnown.ts).
//
// They live in the Agent's own host storage (`platform.store`, the app's `storage.kv`), kept by Mini on this device only:
// the host keys it by app and workspace (`app:<appId>:<workspace>`), syncs it to no other device and no member, and no
// other app can reach it. (An app's frame in Mini's shell is sandboxed without `localStorage`, so that lost both lists on
// every reload.) `localStorage` is used only where there is no host storage (tests, the app run on its own), and a list
// found there is moved into host storage once, checked like any other read, and taken out of `localStorage`.
//
// Every read is cleaned by the list's own check (`clean`), so an edited stored list can't cover more than a press can.
// Every change is an operation on the stored list, applied to a fresh read and written with a compare-and-swap where the
// host has one (a read-merge-write otherwise), so two views of the Agent never lose each other's changes, and a take-back
// in one is never undone by another. The list in memory is the last stored one with this view's unwritten changes on top:
// storage trouble only means they live on in memory for this session.
import { unsupportedAtomic } from "../core/store";
import type { KvStore } from "../core/types";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** What the lists need of the Agent's host storage (`KvStore`, which `platform.store` is). */
export interface StainKv {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete?(key: string): Promise<void>;
  compareExchange?: KvStore["compareExchange"];
}

/** The page's `localStorage`, or undefined where there is none or it is refused (a sandboxed frame). */
export const pageStorage = (): StorageLike | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

const ATTEMPTS = 8;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export class KeptStainList<T> {
  /** The stored list as last read or written here, cleaned. */
  private base: T[] = [];
  /** This view's changes not yet written, oldest first. */
  private pending: ((list: T[]) => T[])[] = [];
  private chain: Promise<void> = Promise.resolve();
  private atomic = true;

  constructor(private readonly o: {
    key: string;
    /** The list's own check of anything read back: malformed, ended or overreaching entries are dropped. */
    clean: (raw: unknown) => T[];
    /** The Agent's host storage; undefined where there is none. */
    kv?: StainKv;
    /** Used only without `kv`, and for moving an older list into it. */
    local?: StorageLike;
    /** The stored list changed (read, or written with this view's changes). */
    changed?: () => void;
  }) {}

  /** The list as this view knows it: the stored one with this view's unwritten changes on top. */
  get list(): T[] {
    return this.pending.reduce((l, op) => op(l), this.base);
  }

  /** Read the stored list (moving an older `localStorage` list in once). A failed read keeps what is in memory. */
  load(): Promise<void> {
    return this.queue(async () => {
      this.base = this.o.clean(await this.readMoving());
      this.o.changed?.();
    });
  }

  /** Change the list: at once in memory, then written through on the freshest stored list. */
  update(op: (list: T[]) => T[]): void {
    this.pending.push(op);
    void this.queue(() => this.flush());
  }

  /** Settles once every change made so far was written, or failed to be. */
  settled(): Promise<void> {
    return this.chain;
  }

  private queue(job: () => Promise<void>): Promise<void> {
    const next = this.chain.then(job).catch(() => undefined); // storage trouble: the list lives on in memory
    this.chain = next;
    return next;
  }

  private async flush(): Promise<void> {
    const ops = this.pending.slice();
    if (!ops.length) return;
    for (let i = 0; i < ATTEMPTS; i++) {
      const raw = await this.read();
      const next = ops.reduce((l, op) => op(l), this.o.clean(raw));
      if (same(raw, next.length ? next : undefined) || (await this.write(raw, next))) {
        this.base = next;
        this.pending.splice(0, ops.length);
        this.o.changed?.();
        return;
      }
    }
  }

  private async read(): Promise<unknown> {
    if (this.o.kv) return await this.o.kv.get(this.o.key);
    const s = this.o.local?.getItem(this.o.key);
    try {
      return s ? JSON.parse(s) : undefined;
    } catch {
      return undefined;
    }
  }

  /** The stored list, after moving a `localStorage` one into host storage when that is still empty. */
  private async readMoving(): Promise<unknown> {
    const raw = await this.read();
    const kv = this.o.kv;
    const local = this.o.local;
    if (!kv || !local) return raw;
    let old: unknown;
    try {
      const s = local.getItem(this.o.key);
      if (s === null) return raw;
      old = JSON.parse(s);
    } catch {
      old = undefined;
    }
    let stored = raw;
    const moved = raw === undefined ? this.o.clean(old) : [];
    if (moved.length) stored = (await this.write(undefined, moved)) ? moved : await this.read();
    // Host storage has the list now (or had one already): the older copy goes, so it can never come back later.
    try { local.removeItem(this.o.key); } catch { /* refused */ }
    return stored;
  }

  /** Write `next` over `expected`: false when another view changed the list first (read again and redo). */
  private async write(expected: unknown, next: T[]): Promise<boolean> {
    const value = next.length ? next : undefined;
    const kv = this.o.kv;
    if (!kv) {
      if (value === undefined) this.o.local?.removeItem(this.o.key);
      else this.o.local?.setItem(this.o.key, JSON.stringify(value));
      return true;
    }
    if (this.atomic && kv.compareExchange) {
      try {
        return await kv.compareExchange(this.o.key, expected, value);
      } catch (e) {
        if (!unsupportedAtomic(e)) throw e;
        this.atomic = false; // an older host: read, merge, write
      }
    }
    if (value === undefined && kv.delete) await kv.delete(this.o.key);
    else await kv.set(this.o.key, value);
    return true;
  }
}
