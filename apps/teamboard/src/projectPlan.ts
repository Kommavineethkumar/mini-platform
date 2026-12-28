// "Set up a project" on the personal board: one name, a kind and maybe a day become a small real plan, spread over the columns
// and the days until then, in the place of the board's samples while nobody has touched them. Pure: ProjectSetup.tsx asks,
// personal.ts writes it in one change and takes it back in one.
import { daysUntil, type Board, type Task } from "./core";
import { addDays, isDay } from "./plan";

/** One step of a plan. `at` is how far along it falls: 0 is today, 1 the last day. */
interface Step { title: string; notes: string; at: number }
export interface ProjectKind { id: string; label: string; /** A name to imagine, in the empty field. */ example: string; /** In Doing from the start; the others wait in To do. */ first: Step; steps: readonly Step[] }

export const PROJECT_KINDS: readonly ProjectKind[] = [
  {
    id: "launch", label: "Launch something", example: "The new shop page",
    first: { title: "Write down what it is, who it is for and what must be ready", at: 0.15, notes: "Three short answers:\n- What it is, in one sentence\n- Who it is for\n- What has to work on the first day, and what can come later" },
    steps: [
      { title: "Ask three people to try it", at: 0.45, notes: "Watch them use it without helping. Write down where they stop, not only what they say." },
      { title: "Fix what they stumbled on", at: 0.7, notes: "The things that stopped someone come first. Move the rest to after the launch." },
      { title: "Prepare the announcement", at: 0.85, notes: "Who should hear about it, where, and the one sentence you want them to remember." },
      { title: "Launch, and answer the first replies", at: 1, notes: "Keep the day free. Write down every question you get: they are your next tasks." },
    ],
  },
  {
    id: "event", label: "Organise an event", example: "Grandma’s 80th birthday",
    first: { title: "Decide how many people, how long and how much to spend", at: 0.1, notes: "Rough numbers are enough. The place and the food depend on them." },
    steps: [
      { title: "Book the place", at: 0.25, notes: "Ask what is included, when you can get in, and until when you can cancel." },
      { title: "Send the invitations", at: 0.4, notes: "When, where, until when to answer, and what to bring." },
      { title: "Plan food, drinks and who helps with what", at: 0.7, notes: "One name beside each thing. Ask about allergies." },
      { title: "Confirm the numbers and write the order of the day", at: 0.9, notes: "Tell the place how many are coming. Give a copy to everyone who helps." },
    ],
  },
  {
    id: "fix", label: "Fix up a place or thing", example: "The spare room",
    first: { title: "Walk round it, list what needs doing and take photos", at: 0.1, notes: "Measure anything you may have to buy. Mark what has to happen before something else can." },
    steps: [
      { title: "Get prices for the work and the materials", at: 0.25, notes: "Two prices for anything big. Leave a little over for what you find on the way." },
      { title: "Order what takes longest to arrive", at: 0.4, notes: "Write the delivery day here, and check the measurements once more first." },
      { title: "Do the messy work first", at: 0.75, notes: "Clear the space, protect what stays, then work from the top down." },
      { title: "Go through the list and finish the small things", at: 1, notes: "Take the photos again from the same places, and tidy away the tools." },
    ],
  },
];

/** How long a plan runs when no day is chosen. */
export const PLAN_DAYS = 21;
export const NAME_MAX = 80;

export interface PlannedTask { title: string; notes: string; column: "todo" | "doing" | "done"; due: string | null; fields: Record<string, string> }
export interface ProjectPlan { name: string; /** The day it should be done, when one was chosen. */ due: string | null; tasks: PlannedTask[] }

/** Why a chosen day cannot be used, or null. */
export const dayProblem = (due: string, today: string): string | null =>
  (due && (!isDay(due) || (daysUntil(due, today) ?? -1) < 0) ? "Choose today or a later day." : null);

/** The plan: what is already done (it has a name, and maybe a day), the first step under way, and the rest in order until the last day. */
export function planProject(kind: ProjectKind, name: string, due: string, today: string): ProjectPlan {
  const end = due && !dayProblem(due, today) ? due : null;
  const span = end ? daysUntil(end, today) ?? 0 : PLAN_DAYS;
  const on = (at: number) => addDays(today, Math.round(span * at));
  const step = (s: Step, column: PlannedTask["column"]): PlannedTask => ({ title: s.title, notes: s.notes, column, due: on(s.at), fields: column === "doing" ? { priority: "high" } : {} });
  return {
    name: name.trim().slice(0, NAME_MAX), due: end,
    tasks: [
      step(kind.first, "doing"),
      ...kind.steps.map((s) => step(s, "todo")),
      { title: end ? "Name it and choose the day" : "Give it a name", notes: "Done: you just did.", column: "done", due: null, fields: {} },
    ],
  };
}

/** A team with this many tasks on a board works with the columns it has: the offer to start from a template has nothing left to start. */
const IN_USE = 5;
/** Whether to offer a template on the board itself. Board settings keeps "Start from a template" for later. */
export const offersTemplate = (board: Pick<Board, "onboarded">, tasks: readonly Pick<Task, "id">[]): boolean => board.onboarded === false && tasks.length < IN_USE;

/** The titles the board's own samples have had, today's and those of boards made earlier (personal.ts `seedState`). */
const SAMPLE_TITLES = new Set([
  "Move this card to Doing", "Hand a task to the Agent", "Write down one thing to finish this week",
  "Explore the files in this workspace", "Draft a note or blueprint for your next idea",
]);
/** One of the samples a new board starts with, exactly as it was put there: never moved, edited, given to anyone or commented on. */
export const untouchedSample = (t: Task): boolean =>
  SAMPLE_TITLES.has(t.title) && t.createdAt === t.updatedAt && t.commentCount === 0 && !t.assignee && !t.due && !t.milestoneId && !t.blockedBy?.length;
/** The board holds its samples and nothing else. */
export const onlySamples = (tasks: readonly Task[]): boolean => tasks.length > 0 && tasks.every(untouchedSample);
