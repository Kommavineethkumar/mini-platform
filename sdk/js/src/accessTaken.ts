// Shared access-taken helpers (Labs `labs.touch`): pure capability-change tracking, time words, Library links and folder gate base.

export interface AccessWord {
  lost: readonly string[];
  back: readonly string[];
}

/**
 * Why an app stopped reading. `word`: the person took it back on the map and the shell said so. `refusal`: the host refused
 * a read for want of a grant (taken back with no word, from the Trust ledger, or never allowed).
 */
export type TakenBy = "word" | "refusal";

/** A taken capability: how, when, the workspace it was heard in, and when the person last looked again and was refused. */
export interface Taken<C = unknown> {
  by: TakenBy;
  at: number;
  context: C;
  lookedAt?: number;
}

/** True when `change` takes `cap` away (and does not give it back in the same word). */
export const capLost = (change: AccessWord, cap: string): boolean =>
  change.lost.includes(cap) && !change.back.includes(cap);

/** True when `change` gives `cap` back (and does not take it away in the same word). */
export const capBack = (change: AccessWord, cap: string): boolean =>
  change.back.includes(cap) && !change.lost.includes(cap);

/** Capabilities in `known` the app can no longer reach after `change`, preserving `known` order. */
export function nextTakenFor(known: readonly string[], prev: readonly string[], change: AccessWord): string[] {
  const now = new Set(prev.filter((c) => known.includes(c)));
  for (const c of change.lost) if (known.includes(c)) now.add(c);
  for (const c of change.back) now.delete(c);
  return known.filter((c) => now.has(c));
}

/** True when `change` gives back `cap` that `prev` had lost. */
export const cameBack = (prev: readonly string[], change: AccessWord, cap: string): boolean =>
  prev.includes(cap) && change.back.includes(cap) && !change.lost.includes(cap);

/** True when `cap` is taken in `next` and was not in `prev`. */
export const wentAway = (prev: readonly string[], next: readonly string[], cap: string): boolean =>
  !prev.includes(cap) && next.includes(cap);

/**
 * True when the host refused a call because the grant is gone. `capability_not_declared` is left out unless `includeUndeclared`
 * is true: otherwise that is an older copy of the app, which only an update fixes.
 */
export const refusedAccess = (e: unknown, includeUndeclared = false): boolean => {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "capability_not_granted" || (includeUndeclared && code === "capability_not_declared");
};

const pad = (n: number) => String(n).padStart(2, "0");

/** "15:32" in this computer's time. */
export const hhmm = (ms: number): string => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const dayStart = (ms: number): number => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** "today at 15:32", "yesterday at 09:05" or "on 11 Nov at 15:32". */
export function whenWords(at: number, now: number): string {
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  const on =
    days === 0
      ? "today"
      : days === 1
        ? "yesterday"
        : `on ${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  return `${on} at ${hhmm(at)}`;
}

/** Where "Open in Library" goes: the app's own page in the Library, at what it can reach. It only opens the page. */
export function libraryTargetFor(appId: string, now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing the page opens it again.
  return { app: "core", view: "library", params: { appId, section: "granted", n: now } };
}

export interface FolderGateBaseDeps<C> {
  /** The workspace the view is in now: a word holds only in the workspace it was heard in. */
  context: () => C;
  same: (a: C, b: C) => boolean;
  now?: () => number;
}

/** Shared state machine for gating workspace-folder reads behind `host.fs` access words and host refusals. */
export class FolderGateBase<C = unknown> {
  protected record: Taken<C> | null = null;
  /** Bumped by each word about the folder, so an answer to a read sent before the word cannot undo what the word said. */
  protected wordSeq = 0;
  private listeners = new Set<() => void>();
  private looking = false;
  protected readonly now: () => number;

  constructor(protected readonly deps: FolderGateBaseDeps<C>, private readonly cap = "host.fs") {
    this.now = deps.now ?? Date.now;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  protected notify(): void {
    for (const fn of [...this.listeners]) fn();
  }

  /** The record standing in the workspace the view is in now, or null: a word heard in another workspace does not carry over. */
  get taken(): Taken<C> | null {
    const r = this.record;
    return r && this.deps.same(r.context, this.deps.context()) ? r : null;
  }

  get closed(): boolean {
    return this.taken !== null;
  }

  protected onWordLost(_record: Taken<C>): void {}
  protected onWordBack(_hadRecord: boolean): void {}
  protected onLookOpened(_record: Taken<C> | null): void {}

  /** Follow `mini.on("access")` for `host.fs`. Returns true when the word was about the folder. */
  access(change: AccessWord): boolean {
    if (capLost(change, this.cap)) {
      this.wordSeq++;
      const record: Taken<C> = { by: "word", at: this.now(), context: this.deps.context() };
      this.record = record;
      this.onWordLost(record);
      this.notify();
      return true;
    }
    if (capBack(change, this.cap)) {
      this.wordSeq++;
      const had = this.record !== null;
      if (had) this.record = null;
      this.onWordBack(had);
      return true;
    }
    return false;
  }

  /** The host refused a read sent under `seq` for want of a grant: the gate closes, unless a word came in between. */
  protected markRefused(seq: number): void {
    if (seq !== this.wordSeq || this.closed) return;
    this.record = { by: "refusal", at: this.now(), context: this.deps.context() };
    this.notify();
  }

  /**
   * One look the person caused while the gate is closed: `probe` asks the host once. Allowed (or `not_found`, which still
   * means access was not refused), the gate opens; refused, the record says when it looked. Never asks while open.
   */
  async lookAgain(probe: () => Promise<unknown>): Promise<"open" | "still" | "none"> {
    if (!this.closed || this.looking) return "none";
    this.looking = true;
    const seq = this.wordSeq;
    const record = this.record;
    try {
      await probe();
    } catch (e) {
      if (refusedAccess(e)) {
        if (seq === this.wordSeq && this.record === record && record) {
          this.record = { ...record, lookedAt: this.now() };
          this.notify();
        }
        return "still";
      }
      if ((e as { code?: unknown } | null)?.code !== "not_found") return "none";
    } finally {
      this.looking = false;
    }
    // A word that came while it looked says more than the look did.
    if (seq !== this.wordSeq || this.record !== record) return "none";
    this.record = null;
    this.onLookOpened(record);
    return "open";
  }
}
