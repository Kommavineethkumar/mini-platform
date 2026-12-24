// What the Reader holds while the person has taken its workspace folder back (accessTaken.ts): a gate in front of every slice
// of a big PDF. Closed, a slice waits and the host is asked nothing; opened again (the person's put-back, or a look the person
// caused that is allowed), the slices that waited are read and pdf.js carries on where it stopped. A refusal for want of a
// grant closes the gate too, so a slice is never refused over and over. Nothing here asks for, grants or changes access.
import { FolderGateBase, type FolderGateBaseDeps } from "@mini/sdk/access-taken";
import { refusedAccess } from "./accessTaken";
import type { ReadRange } from "./ranged";

export type GateDeps<C> = FolderGateBaseDeps<C>;

const aborted = () => Object.assign(new Error("The PDF was put away."), { name: "AbortError" });

export class FolderGate<C = unknown> extends FolderGateBase<C> {
  private waiting = new Set<() => void>();

  /** Which word a read was sent under (see `refused`). */
  get seq(): number { return this.wordSeq; }
  /** Slices waiting for the folder (tests and diagnostics). */
  get held(): number { return this.waiting.size; }

  protected override onWordBack(hadRecord: boolean): void {
    if (hadRecord) this.notify();
    this.wake();
  }
  protected override onLookOpened(): void {
    this.notify();
    this.wake();
  }

  /** The host refused a read sent under `seq` for want of a grant: the gate closes, unless a word came in between. */
  refused(seq: number) { this.markRefused(seq); }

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
}
