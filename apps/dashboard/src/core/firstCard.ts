// "What do you want to do first?": what the Dashboard's first card offers (ui/FirstCard.tsx). Pure.
// The goals are the shared list first run and the command bar use too (sdk/types/startGoals.ts).
import { START_GOALS, goalGroups, goalMissing, type StartGoal } from "@mini/types";
import type { OpenArgs } from "../client";
import type { SetupFlags } from "./setup";

/** Goals in sight on the card; the rest are behind More. */
export const FIRST_GOALS = 4;
/** Things started before the card steps back to one line. Asking the agent counts as one. */
export const FIRST_ENOUGH = 2;

export interface CardGoal { goal: StartGoal; /** The app to get first, or undefined when the goal can open now. */ gets?: string }

const APP_NAME: Record<string, string> = {
  notes: "Notes", schedule: "Schedule", teamboard: "Board", reader: "Reader", browser: "Browser", focus: "Focus", canvas: "Canvas", editor: "Editor", terminal: "Terminal", builder: "Builder",
  bills: "Bills", trips: "Trips", habits: "Habits", flashcards: "Flashcards", cookbook: "Cookbook", spending: "Spending", tables: "Tables", capital: "Capital",
};
export const goalAppName = (id: string): string => APP_NAME[id.replace(/^dev\.mini\./, "")] ?? "an app";

/**
 * The goals to offer: those whose apps are here, in the list's order, then those that need an app first. `installed` null: the host will not say, so every goal is offered and the shell says if one cannot open.
 */
export function cardGoals(installed: readonly string[] | null, goals: readonly StartGoal[] = START_GOALS): CardGoal[] {
  if (!installed) return goals.map((goal) => ({ goal }));
  const here = goals.filter((g) => !goalMissing(g, installed).length).map((goal): CardGoal => ({ goal }));
  const need = goals.filter((g) => goalMissing(g, installed).length).map((goal): CardGoal => ({ goal, gets: goalMissing(goal, installed)[0] }));
  return [...here, ...need];
}

/** What a person who did one thing may well want next, best first: another app that goes with it. */
const FOLLOWS: Record<string, readonly string[]> = {
  write: ["project", "week"], week: ["focus", "project"], project: ["week", "write"], read: ["learn", "write"], bills: ["spend", "week"], research: ["project", "write"],
  focus: ["week", "project"], sheet: ["project", "write"], day: ["focus", "week"], idea: ["project", "write"], code: ["project", "focus"], tool: ["project", "write"],
  trip: ["bills", "week"], habit: ["week", "learn"], learn: ["habit", "read"], cook: ["spend", "week"], spend: ["bills", "week"],
};
/** The goals left to offer, and after the first one the single goal that fits what was started last. */
export function nextGoal(all: readonly CardGoal[], started: readonly string[]): { next?: CardGoal; rest: CardGoal[] } {
  const rest = all.filter((g) => !started.includes(g.goal.id)), last = started.at(-1);
  if (!last) return { rest };
  const next = (FOLLOWS[last] ?? []).map((id) => rest.find((g) => g.goal.id === id)).find((g) => g) ?? rest[0];
  return { next, rest: rest.filter((g) => g !== next) };
}

/** What More shows, under the same two headings as first run. */
export const cardGroups = (rest: readonly CardGoal[]) => goalGroups(rest, (g) => g.goal);

/**
 * The views to open for a goal, in order: its own app, then the one that stands beside it. One that needs an app names itself
 * (`goal`), so the shell adds the app and opens it as first run does; a shell that does not know that shows the app in the Library.
 */
export function goalOpens({ goal, gets }: CardGoal): OpenArgs[] {
  if (gets) return [{ app: "core", view: "library", params: { tab: "apps", show: gets, goal: goal.id } }];
  const [main, beside] = goal.open;
  return beside ? [{ ...main }, { ...beside, slot: "pane", beside: true }] : [{ ...main }];
}

/** The person has got going: the goals fold away and the card is one line. */
export const underWay = (flags: Pick<SetupFlags, "goals">, asked: boolean): boolean => flags.goals.length + (asked ? 1 : 0) >= FIRST_ENOUGH;
