// Regular care: what a shared thing needs every so often, when it was last done, and by whom. Pure.
//
// One entry for each such thing, `r:<thing>`, so "Done today" never writes over who has it. It comes up for whoever looks after the thing;
// anyone who may change the list says that it is done.
import { addDays, addMonths, dateText, isDay } from "./days";
import type { Item, Me, Person, Row } from "./equipment";

/** How often, as it is kept, in words, and as days or months. */
export const OFTEN = {
  "1w": ["every week", 7, 0], "2w": ["every 2 weeks", 14, 0], "1m": ["every month", 0, 1], "3m": ["every 3 months", 0, 3], "6m": ["every 6 months", 0, 6], "12m": ["every year", 0, 12],
} as const satisfies Record<string, readonly [string, number, number]>;
export type Often = keyof typeof OFTEN;
export const isOften = (v: unknown): v is Often => typeof v === "string" && Object.hasOwn(OFTEN, v);

export const CARE_MAX = 80;
/** `id` and `name`: who did it on that day, or, until somebody says so (`done`), who wrote this down. */
export interface Care extends Person { kind: "care"; what: string; every: Often; /** The day it was last done. */ on: string; done?: true }
export interface CareTold { what: string; every: Often; on: string }

export const careKey = (item: string): string => `r:${item.slice(2)}`;
export const nextCare = ({ on, every }: Pick<Care, "on" | "every">): string => { const [, days, months] = OFTEN[every]; return days ? addDays(on, days) : addMonths(on, months); };
export const careDue = (care: Care | undefined, today: string): boolean => !!care && nextCare(care) <= today;
export const careDone = (care: Care, who: Person, today: string): Care => ({ ...care, id: who.id, name: who.name, on: today, done: true });
/** What was typed, as it is kept. Who did it last stays, unless the day is another one. */
export const careOf = (told: CareTold, who: Person, was: Care | undefined): Care =>
  ({ kind: "care", what: told.what, every: told.every, on: told.on, ...(was?.done && was.on === told.on ? { id: was.id, name: was.name, done: true as const } : { id: who.id, name: who.name }) });
/** Why it can not be kept, as a sentence; empty when it can. */
export function careProblem({ what, on }: CareTold, today: string): string {
  if (!what.trim()) return "Say what it needs, like “Clean the filter”.";
  if (what.trim().length > CARE_MAX) return `Shorten what it needs to ${CARE_MAX} characters.`;
  return !isDay(on) ? "Pick the day it was last done, or your best guess." : on > today ? "Pick today or an earlier day." : "";
}
/** It comes up for me: I look after the thing, and it works. */
export const caresNow = (row: Pick<Row, "item" | "care">, me: Pick<Me, "id">, today: string): boolean => row.item.owner.id === me.id && !row.item.fault && careDue(row.care, today);

// ---------------------------------------------------------------- in words

export const CARE_DUE = "regular care is due";
/** "Clean the filter, every 3 months" */
export const careText = (c: Pick<Care, "what" | "every">): string => `${c.what}, ${OFTEN[c.every][0]}`;
/** "Due today", "Due since 3 Dec", "Next by 3 Mar" */
export function dueText(c: Care, today: string): string {
  const next = nextCare(c);
  return next > today ? `Next by ${dateText(next, today)}` : next === today ? "Due today" : `Due since ${dateText(next, today)}`;
}
/** "Last done 3 Dec, by Ben." Who wrote it down did not say who did it. */
export const lastText = (c: Care, me: Pick<Me, "id">, today: string): string =>
  `Last done ${c.on >= today ? "today" : dateText(c.on, today)}${c.done ? `, by ${c.id === me.id ? "you" : c.name}` : ""}.`;
/** Whom it comes up for, under the day it was last done. */
export const comesText = (told: Pick<CareTold, "on" | "every">, item: Pick<Item, "owner">, me: Pick<Me, "id">, today: string): string => {
  if (!isDay(told.on) || told.on > today) return "";
  const next = nextCare(told);
  return `It comes up for ${item.owner.id === me.id ? "you" : item.owner.name} ${next <= today ? "at once" : `on ${dateText(next, today)}`}.`;
};
