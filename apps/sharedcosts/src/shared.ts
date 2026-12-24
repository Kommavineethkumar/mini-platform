// What the parts of the view share: the calls to the worker, a group's amounts in minor units, and small helpers.
import { mini } from "@mini/sdk";
import type { EntryOut, GroupFull, GroupRow } from "./answers";
import type { Group } from "./group";
import { digitsOf } from "./money";
import type { Spending } from "./useSpending";
import { otherWords, type Say } from "./words";
import type { Actions, Undo } from "./worker";

export const costs = mini.typed<Actions>();
export type { EntryOut, GroupFull, GroupRow, Undo };
export type Lists = Actions["sharedcosts.groups.list.v1"]["output"];

export const messageOf = (e: unknown): string => (e as { message?: string } | null)?.message || "Mini did not answer. Try again.";

/** An answer's amounts are decimals; the view works in whole minor units. */
export const minorOf = (amount: number, code: string): number => Math.round(amount * 10 ** digitsOf(code));

/** The group as the pure modules take it: people with their ids, and the currency. */
export const within = (g: GroupFull): Pick<Group, "people" | "currency"> => ({ currency: g.currency, people: g.people.map((p) => ({ id: p.id, name: p.name, ...(p.me ? { me: true as const } : {}) })) });
export const personCalled = (g: GroupFull, name: string | undefined): GroupFull["people"][number] | undefined => g.people.find((p) => p.name === name);

/** The amount as it was paid, for a cost in another currency: "€50, 1 EUR = 90.5 INR". */
export const paidAs = (e: EntryOut, home: string, say: Say): string => otherWords({ amount: minorOf(e.amount, e.currency), currency: e.currency, rate: e.rate, flipped: e.rateOtherWay }, home, say);

/** What a part of the view asks App for. */
export interface Desk {
  today: string;
  say: Say;
  /** Says what was done, with a way back. */
  tell: (message: string, undo?: Undo, sub?: string) => void;
  /** Says what went wrong. */
  fail: (e: unknown) => void;
  refresh: () => Promise<void>;
  spending: Spending;
}

/** Hands the person a file to save. False when this window cannot. */
export function saveFile(name: string, text: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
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
