// Round two hundred and seventy-one: the person's own presses in every Trust ledger open in this window. Each ledger keeps
// the lines its own presses changed (`marks`, see `ownChange`) so that the host's word which follows is not said again as a
// change made elsewhere. With Settings › Trust open and a pane's Trust ledger sheet over it, a strike in the sheet was said in
// Settings as Struck elsewhere, though the person had just pressed it here. Now each open ledger joins this window's presses:
// a line any open ledger's own press changed is said by that press only. A ledger that closes hands its fresh marks to the
// ledgers still open, so a sheet closed at once after its press is not said elsewhere either; once every ledger is closed
// nothing is kept here. Another window keeps its own, so a change made there is still said as made elsewhere.
// Nothing is read, stored or subscribed to: this is only the ledgers' own marks, kept while one is open.
import type { TrustLine } from "../../state/trustModel";
import { OWN_CHANGE_MS, ownChange } from "./trustLogic";

const open = new Set<Map<string, number>>();

/** An open ledger's marks join this window's; the answer is the ledger's leaving, which hands its fresh marks on. */
export function joinOwnPresses(marks: Map<string, number>): () => void {
  open.add(marks);
  return () => {
    open.delete(marks);
    const now = Date.now();
    for (const other of open) {
      for (const [k, at] of marks) if (now - at < OWN_CHANGE_MS && (other.get(k) ?? -Infinity) < at) other.set(k, at);
    }
  };
}

/** Whether the person's own press in this ledger, or in another ledger open in this window, changed the line just now. */
export function ownPressHere(l: Pick<TrustLine, "id" | "sentence" | "who">, marks: ReadonlyMap<string, number>, now: number): boolean {
  if (ownChange(l, marks, now)) return true;
  for (const other of open) if (other !== marks && ownChange(l, other, now)) return true;
  return false;
}

/** How many ledgers are open in this window (tests). */
export const openLedgersForTest = (): number => open.size;
