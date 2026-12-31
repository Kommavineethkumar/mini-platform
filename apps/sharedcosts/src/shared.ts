// What the parts of the view share: the calls to the worker, a group's amounts in minor units, and small helpers.
import { mini } from "@mini/sdk";
import type { EntryOut, GroupFull, GroupRow } from "./answers";
import { budgetLine, budgetNews } from "./budgetWords";
import { type Group, ME } from "./group";
import { digitsOf } from "./money";
import type { Made, TeamGroups } from "./teamRooms";
import type { Spending } from "./useSpending";
import type { SayIn } from "./viewMoney";
import { otherWords, type Say } from "./words";
import worker, { type Actions, type Undo } from "./worker";

let team: TeamGroups | null = null;
/** From now on a change to a shared group goes through `rooms`. */
export const through = (rooms: TeamGroups | null): void => { team = rooms; };
/** A group that was changed a moment before it came on screen, like one just shared, is told once Mini knows that it is there. */
const SOON_MS = 5000;
let shown: string | null = null, soon: { id: string; words: string; at: number } | null = null;
/** Says which shared group is on screen, for Mini to offer to others. Null for one that is not shared: that is never named. */
export function showing(item: { key: string; title: string } | null): void {
  shown = item?.key ?? null;
  mini.shared?.show(item);
  if (shown === null || !soon) return;
  if (soon.id === shown && Date.now() - soon.at < SOON_MS) mini.shared?.did(soon.words);
  soon = null;
}
/** Puts a change in the team's "What changed" list. */
export function did(id: string, words: string): void {
  if (id === shown) mini.shared?.did(words);
  else soon = { id, words, at: Date.now() };
}
/** It is no longer shared: Mini lets go of its name in what it keeps for the team. */
export function gone(id: string): void {
  if (soon?.id === id) soon = null;
  mini.shared?.gone?.(id);
}


/** The actions that change a group there is already. */
const CHANGES = /\.(cost|payment|entry|person)\.|\.group\.(update|delete|restore)\./;
/** The shared group an action would change, by the group or the entry it names. */
function sharedIn(action: string, input: unknown): string | null {
  const { group, id } = (input ?? {}) as { group?: unknown; id?: unknown }, named = String(group ?? id ?? "").split(".")[0] ?? "";
  return CHANGES.test(action) && team?.copies.has(named) ? named : null;
}
const own = mini.typed<Actions>();
/** Calls the worker. Only this view reaches the team's rooms, so a change to a shared group runs the same action right here. */
export const costs = {
  call<K extends keyof Actions & string>(action: K, input: Actions[K]["input"], made?: Made): Promise<Actions[K]["output"]> {
    const run = worker[action] as (input: Actions[K]["input"], ctx: ReturnType<TeamGroups["ctx"]>) => Promise<Actions[K]["output"]>;
    return team && sharedIn(action, input) ? team.run((ctx) => run(input, ctx), made, input as object) : own.call(action, input);
  },
};
export type { EntryOut, GroupFull, GroupRow, Undo };
export type Lists = Actions["sharedcosts.groups.list.v1"]["output"];

export const messageOf = (e: unknown): string => (e as { message?: string } | null)?.message || "Mini did not answer. Try again.";

/** An answer's amounts are decimals; the view works in whole minor units. */
export const minorOf = (amount: number, code: string): number => Math.round(amount * 10 ** digitsOf(code));

/** The group as the pure modules take it: people with their ids, and the currency. The person is "Me" in a form, whatever the others of a
 *  shared group call them. */
export const within = (g: GroupFull): Pick<Group, "people" | "currency"> => ({ currency: g.currency, people: g.people.map((p) => ({ id: p.id, name: p.me ? ME : p.name, ...(p.me ? { me: true as const } : {}), ...(p.hasLeft ? { hasLeft: true as const } : {}) })) });
export const personCalled = (g: GroupFull, name: string | undefined): GroupFull["people"][number] | undefined => g.people.find((p) => p.name === name);

/** The amount as it was paid, for a cost in another currency: "€50, 1 EUR = 90.5 INR". */
export const paidAs = (e: EntryOut, home: string, say: Say): string => otherWords({ amount: minorOf(e.amount, e.currency), currency: e.currency, rate: e.rate, flipped: e.rateOtherWay }, home, say);

/** What the person may do with groups in the team this view is in. */
export interface Sharing {
  /** "Mini HQ", or "the project Launch". */
  place: string;
  canWrite: boolean; offline: boolean;
  /** The group on screen is theirs to take out again. */
  canStop: boolean;
}
export const sharedBy = (s: NonNullable<GroupRow["shared"]>): string => (s.mine ? "you" : s.by);

/** What a part of the view asks App for. */
export interface Desk {
  today: string;
  say: SayIn;
  /** Says what was done, with a way back. */
  tell: (message: string, undo?: Undo, sub?: string) => void;
  /** Says what went wrong. */
  fail: (e: unknown) => void;
  refresh: () => Promise<void>;
  spending: Spending;
}

/** Hands the person a file to save. False when this window cannot. */
export function saveFile(name: string, text: string, type = "text/csv;charset=utf-8"): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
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
/** The budget of a group in words, with the amounts as the view writes them. */
export const budgetIn = (g: Pick<GroupRow, "currency" | "budget">, say: Say, today: string): string => (g.budget ? budgetLine(g.budget, g.currency, say, today) : "");
/** What a change did to it, when that is worth a word. */
export const budgetAfter = (was: Pick<GroupRow, "budget">, now: Pick<GroupRow, "currency" | "budget">, say: Say, today: string): string => budgetNews(was.budget, now.budget, now.currency, say, today);
