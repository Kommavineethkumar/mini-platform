// Ready-made routines for what happens in the everyday apps (../events.ts, docs/design/recipes-app-events.md): a trip, a birthday,
// a bill, the month's budget. The recipes stand in the gallery with the other built-in ones and also run by hand; `HAPPENED` says
// which one suits which event, and ui/RoutineOffers.tsx offers them. Data only. They need no AI model, and each only reads and
// writes a note: nothing is paid, sent or booked.
import type { Recipe } from "../core";
import { HOME } from "./home";
import { ready } from "./tidy";

const NOTES = "dev.mini.notes", SHARED = "dev.mini.sharedcosts";

export const AFTER: Recipe[] = [
  ready({
    id: "after-my-trip",
    title: "Look back on a trip",
    description: "Starts a note for a trip that is over: what is left to do, who owes whom, and room for what you want to remember.",
    icon: "map",
    category: "other",
    inputs: [{ name: "title", label: "Trip", type: "text", required: true }],
    steps: [
      { label: "See who owes whom", action: "sharedcosts.owed.v1", input: {}, onFail: "carry" },
      { label: "Start the note", action: "notes.create.v1", input: { text: "{{title}}, looking back\n\n## Still to do\n\n- [ ] Unpack and wash\n- [ ] Sort the photos\n- [ ] Put the receipts together\n\n## What I want to remember\n\n" } },
      { label: "Add who owes whom", action: "notes.append.v1", input: { id: "{{steps.1.output.id}}", heading: "Who owes whom", text: "{{steps.0.output.text}}" }, when: { value: "{{steps.0.output.count}}", is: "some" } },
    ],
    apps: [SHARED, NOTES],
  }),
  ready({
    id: "birthday-present",
    title: "Think of a birthday present",
    description: "One line to tick off in your “Birthdays” note, with whose birthday it is and the day.",
    icon: "star",
    category: "other",
    inputs: [{ name: "name", label: "Whose birthday", type: "text", required: true }, { name: "date", label: "Day", type: "text", placeholder: "Optional" }],
    steps: [{ label: "Add the to-do", action: "notes.append.v1", input: { title: "Birthdays", text: "- [ ] Something for {{name}} {{date}}" } }],
    apps: [NOTES],
  }),
  ready({
    id: "new-bill-note",
    title: "Start a note for a new bill",
    description: "A note to keep what goes with a bill: the customer number, how to cancel, and where the papers are.",
    icon: "bell",
    category: "other",
    inputs: [{ name: "title", label: "Bill", type: "text", required: true }],
    steps: [{ label: "Start the note", action: "notes.create.v1", input: { text: "{{title}}\n\nKept since {{date}}.\n\n- Customer number:\n- How to cancel:\n- Where the papers are:\n" } }],
    apps: [NOTES],
  }),
];

const recipe = (id: string): Recipe => [...AFTER, ...HOME].find((r) => r.id === id) as Recipe;

export interface Happened { id: string; title: string; event: string; /** The app it happens in. */ app: string; eventInputs: Record<string, string>; recipe: Recipe }
export const HAPPENED: readonly Happened[] = [
  { id: "trip-over", title: "Look back when a trip is over", event: "trips.trip.ended", app: "dev.mini.trips", eventInputs: { title: "title" }, recipe: recipe("after-my-trip") },
  { id: "trip-near", title: "Get ready a week before each trip", event: "trips.trip.soon", app: "dev.mini.trips", eventInputs: {}, recipe: recipe("before-my-trip") },
  { id: "birthday-near", title: "Think of a present before each birthday", event: "keepintouch.birthday.soon", app: "dev.mini.keepintouch", eventInputs: { name: "name", date: "date" }, recipe: recipe("birthday-present") },
  { id: "limit-passed", title: "Look at my money when I pass my budget", event: "spending.limit.passed", app: "dev.mini.spending", eventInputs: {}, recipe: recipe("money-this-month") },
  { id: "bill-new", title: "Start a note for each new bill", event: "bills.bill.added", app: "dev.mini.bills", eventInputs: { title: "title" }, recipe: recipe("new-bill-note") },
];

/** The ones that work here and that no routine does already. A part of a recipe whose app is not here is left out by the recipe itself. */
export function happenedFor(installed: ReadonlySet<string>, actions: readonly { id: string }[], routines: readonly { recipeId: string; triggerOnEvent?: string }[] = []): Happened[] {
  const ids = new Set(actions.map((a) => a.id));
  return HAPPENED.filter((h) => installed.has(h.app) && h.recipe.steps.every((s) => s.onFail === "carry" || s.action.startsWith("recipes.") || ids.has(s.action))
    && !routines.some((r) => r.recipeId === h.recipe.id && r.triggerOnEvent === h.event));
}
