// What the parts of the view share: the calls to the worker, and what App does for them.
import { mini } from "@mini/sdk";
import type { DishOut } from "./answers";
import type { LeftOver, Planned, PlannedWeek, Thanks } from "./dinners";
import type { GroupId } from "./food";
import type { Actions, ListOut, NeededMeal, Undo } from "./worker";

const actions = mini.typed<Actions>();
export const call = actions.call;
export type { Undo };

/** An error as a sentence for the person. */
export const words = (e: unknown): string => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/** What a change answers with: what was done, and the way back. */
export interface Done { message: string; undo?: Undo | null | (() => Promise<unknown>) }
/** A shopping list the page can draw and change: the person's own, or the one of the team in front. */
export interface ShopList {
  list: ListOut;
  mayWrite: boolean;
  add: (text: string) => Promise<Done>;
  /** Answers with what a screen reader says. The page may already show it. */
  tick: (id: string, ticked: boolean) => Promise<string>;
  change: (id: string, to: { name?: string; amount?: string; group?: GroupId; /** Where it is bought, empty for nowhere, and what it costs, null for not known. */ from?: string; cost?: number | null; currency?: string }) => Promise<Done>;
  remove: (what: { ids: string[] } | { ticked: true } | { everything: true }) => Promise<Done>;
  /** On a shared list: says that the person gets these things, or no longer does. */
  get?: (ids: readonly string[], on: boolean) => Promise<Done>;
}

/** Seven days the page can draw and change: the person's own, or those of the team in front. */
export interface WeekPlan {
  week: PlannedWeek;
  mayWrite: boolean;
  /** `dish`: one of the person's own dishes or, on the shared week, one of the team's. */
  plan: (date: string, what: { dish: string; servings?: number } | { text: string }) => Promise<Done>;
  change: (m: Planned, to: { date?: string; servings?: number }) => Promise<Done>;
  remove: (m: Planned) => Promise<Done>;
  open: (m: Planned) => void;
  cook: (m: Planned) => void;
  /** "I'll cook", and letting go of it. Only on the shared week. */
  takeOn?: (m: Planned, on: boolean) => Promise<Done>;
  /** About when a dinner this person cooks is ready, like "19:30"; empty takes it back. Only on the shared week. */
  readyAt?: (m: Planned, at: string) => Promise<Done>;
  /** "I'm in" or not for a shared dinner; null takes one's word back. Only on the shared week. */
  eat?: (m: Planned, yes: boolean | null) => Promise<Done>;
  /** On the shared week: how many people from outside the workspace this person brings. With any, this person is in too. */
  guests?: (m: Planned, n: number) => Promise<Done>;
  /** On the shared week: what this person brings along. Nothing when `what` is empty. */
  bring?: (m: Planned, what: string) => Promise<Done>;
  /** On the shared week: thanks to whoever cooked, for the dinners of the last days. */
  thanks?: { all: readonly Thanks[]; say: (m: Pick<Thanks, "id">, on: boolean) => Promise<Done> };
  /** On the shared week: what is left over of the last dinners. */
  left?: { all: readonly LeftOver[]; /** How many portions; 0 when nothing is left any more. */ say: (m: Pick<LeftOver, "id" | "name" | "date">, portions: number) => Promise<Done>; /** So many portions for this person, or for where they take them; 0 leaves them to others. */ have: (m: Pick<LeftOver, "id">, n: number, to?: string) => Promise<Done> };
  /** What of these days could go on the shopping list. */
  needs: () => Promise<{ meals: NeededMeal[]; leftOut: string[]; /** Of one's own plan: what is at home already. */ atHome?: string[] }>;
  shop: (meals: string[]) => Promise<Done>;
}

export interface ToastExtra { label: string; run: () => void }
/** What a part of the view asks App for. */
export interface Desk {
  today: string;
  /** Says what was done, with a way back and perhaps a place to look. */
  tell: (text: string, undo?: Done["undo"], show?: ToastExtra | readonly ToastExtra[]) => void;
  /** Says what went wrong. */
  fail: (e: unknown) => void;
  refresh: () => Promise<void>;
  openDish: (id: string, servings?: number) => void;
  /** Asks for a day and a number of people, then plans the dish. */
  planDish: (dish: { id: string; name: string; serves: number }) => void;
  shopFor: (dish: { id: string; name: string }, servings?: number) => Promise<void>;
  /** Asks before one of the person's own dishes goes to the team. Not there where nothing can be shared. */
  shareDish?: (dish: { id: string; name: string }) => void;
  deleteDish: (dish: { id: string; name: string }) => Promise<void>;
  editDish: (id: string) => void;
  /** Opens the window that reads recipes from a file. */
  bringIn: () => void;
  /** Opens the window that saves recipes as a file: all, or this one. */
  takeOut: (dish?: { id: string; name: string }) => void;
  cook: (id: string, servings?: number) => void;
  /** Puts a text into Notes as a new note. Not there while Notes is not installed or is off. `done`: what is said then. */
  toNote?: (text: string, done: string) => void;
  /** Opens Recipes to put the shopping list in a note every week. Not there without Recipes and Notes. */
  everyWeek?: () => void;
}

/** The lines of a dish as they are typed, headings with their colon. */
export const linesOf = (d: DishOut): string[] => d.ingredients.map((i) => (i.heading ? `${i.text}:` : i.text));
