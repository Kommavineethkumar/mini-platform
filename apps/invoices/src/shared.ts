// What the parts of the view share: the calls to the worker, how amounts are written, and files.
import { mini } from "@mini/sdk";
import type { Actions, Did, SpendingUndo } from "./worker";
import { writerIn } from "./viewMoney";

export const api = mini.typed<Actions>();
let home = "";
/** The person's own currency: amounts in another one that has the same sign are written by its code. */
export const writeBeside = (code: string): void => { home = code; };
export const w = writerIn(undefined, () => home);
export const messageOf = (e: unknown): string => (e as { message?: string } | null)?.message || "Mini did not answer. Try again.";

/** What was done, with its way back: here, or for a payment in Spending. */
export type Undone = Omit<Did, "undo"> & { undo: Did["undo"] | SpendingUndo };

/** How App says things and runs what a part of the view asks for. */
export interface Desk {
  /** Says what was done, with its way back. */
  did: (d: Undone, also?: { label: string; run: () => void }) => void;
  say: (text: string, also?: { label: string; run: () => void }) => void;
  fail: (e: unknown) => void;
  reload: () => Promise<void>;
}

/** Hands the person a file to save, on their press. False when this window cannot. */
export function saveFile(name: string, text: string, type: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type })), a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.style.display = "none";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch { return false; }
}
