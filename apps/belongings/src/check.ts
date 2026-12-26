// "Check what is where": somebody asks everyone to look for the team's things, and each thing is seen or not found. Pure.
//
// The ask is one entry of the room, `c:now`; what was seen last is one for each thing, `s:<thing>`, so two people who look at the same
// moment never write over each other, nor over who has a thing. Taking a thing or bringing it back says where it is just as well.
import { addDays, dateText } from "./days";
import type { Entry, Item, Me, Person, Row } from "./equipment";

/** Somebody looked for it. `not`: it was not where this list says. */
export interface Seen extends Person { kind: "seen"; on: string; not?: true }
export interface Check extends Person { kind: "check"; on: string }

export const CHECK_KEY = "c:now";
/** An ask nobody ended says nothing any more after this long. */
export const CHECK_DAYS = 30;
export const seenKey = (item: string): string => `s:${item.slice(2)}`;

export const checkOf = (entries: readonly Entry[], today: string): Check | undefined => {
  const c = entries.find((e) => e.id === CHECK_KEY)?.value;
  return c?.kind === "check" && addDays(c.on, CHECK_DAYS) >= today ? c : undefined;
};
/** The last that is known of where it is: who said so and when. */
export function lastSeen(item: Item, seen: Seen | undefined): { id: string; name: string; on: string; not?: true } | undefined {
  const had = item.had?.[0], moved = item.holder ? { ...item.holder, on: item.holder.since } : had ? { ...had, on: had.until } : undefined;
  // On the same day it is the word of whoever looked: moving a thing takes an earlier "not found" away (useEquipment.ts).
  const last = seen && (!moved || seen.on >= moved.on) ? seen : moved;
  return last ? { id: last.id, name: last.name, on: last.on, ...(last === seen && seen.not ? { not: true } : {}) } : undefined;
}
/** Still to be looked for, since everyone was asked. */
export const toLook = (item: Item, seen: Seen | undefined, check: Check | undefined): boolean => !!check && (lastSeen(item, seen)?.on ?? "") < check.on;
/** Who is asked: whoever has it, or whoever looks after it. */
export const looker = (item: Item): Person => item.holder ?? item.owner;

export interface Tally { all: number; left: number; lost: number }
export const tally = (rows: readonly Row[]): Tally => ({ all: rows.length, left: rows.filter((r) => r.look).length, lost: rows.filter((r) => r.last?.not).length });

// ---------------------------------------------------------------- in words

const day = (on: string, today: string): string => (on >= today ? "today" : dateText(on, today));
/** "Not found by Ben, 24 Dec"; empty when it was not looked for in vain. */
export const lostText = (row: Row, me: Pick<Me, "id">, today: string): string => (row.last?.not ? `Not found by ${row.last.id === me.id ? "you" : row.last.name}, ${day(row.last.on, today)}` : "");
/** "24 Dec, by Ben"; empty for one nobody has said anything of yet. */
export const seenText = (row: Row, me: Pick<Me, "id">, today: string): string => (row.last && !row.last.not ? `${day(row.last.on, today)}, by ${row.last.id === me.id ? "you" : row.last.name}` : "");
/** What the one who looks is asked. */
export const lookText = (item: Item): string => (item.holder ? "Do you still have it?" : "Is it still there?");
export const checkText = (check: Check, me: Pick<Me, "id">, today: string): string =>
  `${check.id === me.id ? "You asked" : `${check.name} asks`} everyone to look for what they have, ${check.on >= today ? "since today" : `since ${dateText(check.on, today)}`}.`;
export function tallyText({ all, left, lost }: Tally): string {
  if (all === 1 && !left) return lost ? "It was not found." : "It was found.";
  const none = lost ? `, ${lost} not found` : "";
  return left ? `${all - left} of ${all} looked for${none}.` : `All ${all} looked for${none}.`;
}
