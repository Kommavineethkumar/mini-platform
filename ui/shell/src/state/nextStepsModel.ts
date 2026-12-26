// "What this can lead to", the pure half: the few next steps Mini knows, each from one first real thing (@mini/types/firstDone) to one
// thing another app or place in Mini does with it, and their words. They are moments (state/momentsModel.ts) like the other tips, so
// the same rules hold: once ever on this device, one a day over all of them, never in the way. frame/nextSteps.ts is the live half.
import type { FirstDone, FirstThing } from "@mini/types/firstDone";

export const NEXT_IDS = ["nextTrip", "nextProject", "nextBills", "nextTodos", "nextDinners", "nextHabit"] as const;
export type NextId = (typeof NEXT_IDS)[number];

const app = (id: string): string => `dev.mini.${id}`;
/** From which app it follows, and the app the thing goes to (`null`: Mini's own sidebar). */
export const NEXT: Record<NextId, { what: FirstThing; from: string; to: string | null }> = {
  nextTrip: { what: "trip.dates", from: app("trips"), to: app("schedule") },
  nextProject: { what: "project.made", from: app("teamboard"), to: app("schedule") },
  nextBills: { what: "bills.few", from: app("bills"), to: app("dashboard") },
  nextTodos: { what: "todos.typed", from: app("notes"), to: app("teamboard") },
  nextDinners: { what: "dinners.planned", from: app("cookbook"), to: app("schedule") },
  nextHabit: { what: "habit.made", from: app("habits"), to: null },
};
export const nextFor = (what: FirstThing): NextId | undefined => NEXT_IDS.find((id) => NEXT[id].what === what);
export const isNext = (id: string): id is NextId => (NEXT_IDS as readonly string[]).includes(id);

/** What was finished, ready to be offered. `adds`: the name of the app that the press adds first. */
export interface NextReady { id: NextId; done: FirstDone; adds?: string }

/** Someone who opened both apps this often already has their own way. */
export const BOTH_KNOWN = 5;
export const knowsBoth = (opensFrom: number, opensTo: number): boolean => opensFrom >= BOTH_KNOWN && opensTo >= BOTH_KNOWN;

const NAME_MAX = 32;
/** A long name would make the line a paragraph. */
const short = (name: string): string => ([...name].length > NAME_MAX ? `${[...name].slice(0, NAME_MAX - 1).join("").trimEnd()}…` : name);

/** The line and the button. A button that adds an app says so. */
export function nextWords(id: NextId, n?: Pick<NextReady, "done" | "adds">): { text: string; action: string } {
  const adds = n?.adds, name = short(n?.done.name ?? "");
  switch (id) {
    case "nextTrip": return { text: "Your trip's days can stand in your week, beside your events.", action: adds ? `Add ${adds} and show them there` : "Show them in Schedule" };
    case "nextDinners": return { text: "Your dinners can stand in your week, beside your events.", action: adds ? `Add ${adds} and show them there` : "Show them in Schedule" };
    case "nextProject": return { text: `Make time for ${name ? `“${name}”` : "your project"}: the next free hour in your week.`, action: adds ? `Add ${adds} and put it there` : "Put it in Schedule" };
    case "nextBills": return { text: "See what comes out next each time you open the Dashboard.", action: adds ? `Add ${adds} and put it there` : "Put it on the Dashboard" };
    case "nextTodos": return { text: "Your to-dos can be tasks on the Board, to move along.", action: adds ? `Add ${adds} and choose which` : "Choose which" };
    case "nextHabit": return { text: "Tick your habit from the sidebar, without opening Habits.", action: "Put it in the sidebar" };
  }
}

/** For Settings, Tips so far: what the person does first, when the button has nothing to work on now. */
export const NEXT_NEEDS: Record<NextId, string> = {
  nextTrip: "Add a trip with dates first", nextProject: "Set up a project first", nextBills: "Add a few bills first",
  nextTodos: "Write a few to-dos first", nextDinners: "Plan a few dinners first", nextHabit: "Add a habit first",
};

/** "Fri, Jan 2, 10:00 AM" of a local time (2026-01-02T10:00), in the person's own way of writing it. */
export const timeSaid = (start: string, locale?: string): string =>
  new Date(start).toLocaleString(locale, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
