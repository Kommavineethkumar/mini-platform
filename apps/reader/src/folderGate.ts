// What the Reader holds while the person has taken its workspace folder back (accessTaken.ts): a gate in front of every slice
// of a big PDF. Closed, a slice waits and the host is asked nothing; opened again (the person's put-back, or a look the person
// caused that is allowed), the slices that waited are read and pdf.js carries on where it stopped. A refusal for want of a
// grant closes the gate too, so a slice is never refused over and over. Nothing here asks for, grants or changes access.
import { folderBack, folderLost, refusedAccess, type AccessWord, type Taken } from "./accessTaken";
import type { ReadRange } from "./ranged";

export interface GateDeps<C> {
  /** The workspace the view is in now: a word holds only in the workspace it was heard in. */
  context: () => C;
  same: (a: C, b: C) => boolean;
  now?: () => number;
}

const aborted = () => Object.assign(new Error("The PDF was put away."), { name: "AbortError" });

export class FolderGate<C = unknown> {
  private record: Taken<C> | null = null;
  /** Bumped by each word about the folder, so an answer to a read sent before the word cannot undo what the word said. */
  private wordSeq = 0;
  private waiting = new Set<() => void>();
  private listeners = new Set<() => void>();
  private looking = false;
  private readonly now: () => number;

  constructor(private readonly deps: GateDeps<C>) { this.now = deps.now ?? Date.now; }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private notify() { for (const fn of [...this.listeners]) fn(); }

  /** The record standing in the workspace the view is in now, or null: a word heard in another workspace does not carry over. */
  get taken(): Taken<C> | null {
    const r = this.record;
    return r && this.deps.same(r.context, this.deps.context()) ? r : null;
  }
  get closed(): boolean { return this.taken !== null; }
  /** Which word a read was sent under (see `refused`). */
  get seq(): number { return this.wordSeq; }
  /** Slices waiting for the folder (tests and diagnostics). */
  get held(): number { return this.waiting.size; }

  /**
   * The shell's word that the person took the folder back on the map, or put it back (`mini.on("access")`). Any other area is
   * not the Reader's to follow and is left alone. Returns true when the word was about the folder.
   */
  access(change: AccessWord): boolean {
    if (folderLost(change)) {
      this.wordSeq++;
      this.record = { by: "word", at: this.now(), context: this.deps.context() };
      this.notify();
      return true;
    }
    if (folderBack(change)) {
      this.wordSeq++;
      if (this.record) { this.record = null; this.notify(); }
      this.wake();
      return true;
    }
    return false;
  }

  /** The host refused a read sent under `seq` for want of a grant: the gate closes, unless a word came in between. */
  refused(seq: number) {
    if (seq !== this.wordSeq || this.closed) return;
    this.record = { by: "refusal", at: this.now(), context: this.deps.context() };
    this.notify();
  }

  /** The view moved to another workspace: what waited there is read if the gate is open in this one. */
  contextChanged() { this.wake(); this.notify(); }

  /**
   * `read`, held at the gate. While the gate is closed a slice waits and nothing is asked of the host; a refusal for want of a
   * grant closes it and the slice waits again rather than failing. `wanted` false once the gate opens (the PDF was put away
   * meanwhile) ends the slice with an AbortError, so nothing is read for a PDF no longer open.
   */
  hold(read: ReadRange, wanted: () => boolean): ReadRange {
    return async (offset, length) => {
      for (;;) {
        if (this.closed) await new Promise<void>((resolve) => { this.waiting.add(resolve); });
        if (this.closed) continue;
        if (!wanted()) throw aborted();
        const seq = this.wordSeq;
        try { return await read(offset, length); }
        catch (e) {
          if (!refusedAccess(e)) throw e;
          this.refused(seq);
          // Closed now: wait. Still open: the refusal crossed a put-back, so it is asked again.
        }
      }
    };
  }

  private wake() {
    if (this.closed) return;
    const w = [...this.waiting];
    this.waiting.clear();
    for (const resolve of w) resolve();
  }

  /**
   * One look the person caused (the view shown again), while the gate is closed: `probe` asks the host once. Allowed (or the
   * file is gone, which still means the folder is reachable), the gate opens and the slices that waited are read; refused,
   * the record says when it looked. Any other failure leaves the gate as it is. Never asks while the gate is open.
   */
  async lookAgain(probe: () => Promise<unknown>): Promise<"open" | "still" | "none"> {
    if (!this.closed || this.looking) return "none";
    this.looking = true;
    const seq = this.wordSeq, record = this.record;
    try {
      await probe();
    } catch (e) {
      if (refusedAccess(e)) {
        if (seq === this.wordSeq && this.record === record && record) { this.record = { ...record, lookedAt: this.now() }; this.notify(); }
        return "still";
      }
      if ((e as { code?: unknown } | null)?.code !== "not_found") return "none";
    } finally { this.looking = false; }
    // A word that came while it looked says more than the look did.
    if (seq !== this.wordSeq || this.record !== record) return "none";
    this.record = null;
    this.notify();
    this.wake();
    return "open";
  }
}
