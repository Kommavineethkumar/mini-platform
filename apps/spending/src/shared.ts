// What the parts of the view share: the calls to the worker, and the types they answer with.
import { mini } from "@mini/sdk";
import type { EntryOut } from "./answers";
import type { Actions, Saved, SetupOut, Undo } from "./worker";
import type { Money } from "@mini/sdk/view-money";

export const spending = mini.typed<Actions>();
export type { Saved, SetupOut, Undo };

export const messageOf = (e: unknown): string => (e as { message?: string } | null)?.message || "Mini did not answer. Try again.";

/** An answer's amounts are decimals in the app's currency; sums in the view are made of whole minor units. */
export const minorOf = (amount: number, money: Money): number => Math.round(amount * 10 ** money.cash.scale);
export const signedOf = (e: EntryOut, money: Money): number => (e.moneyBack ? -1 : 1) * minorOf(e.amount, money);

/** What a part of the view asks App for. */
export interface Desk {
  setup: SetupOut;
  money: Money;
  today: string;
  /** Says what was done, with a way back. */
  tell: (message: string, undo?: Undo | Undo[], show?: { label: string; run: () => void }) => void;
  /** The same for a screen reader alone, where the page shows it already. */
  say: (message: string) => void;
  /** Says what went wrong. */
  fail: (e: unknown) => void;
  refresh: () => Promise<void>;
  edit: (e: EntryOut) => void;
  remove: (e: EntryOut) => void;
  again: (e: EntryOut) => void;
  /** Shows the money that came in during a month, or one payment of it by its id. */
  moneyIn: (month: string, id?: string) => void;
}

/** Hands the person a file to save. False when this window cannot. */
export function saveFile(name: string, text: string, type = "text/csv"): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}
