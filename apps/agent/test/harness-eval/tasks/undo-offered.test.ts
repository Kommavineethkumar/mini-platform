/**
 * An app's answer carries its undo, and the Agent and the bar offer it only when its input is at most 8 KB, five levels deep and holds
 * nothing that is named like a secret (src/core/undo-hint.ts). An undo that breaks this is left out without a word: every one of
 * Invoices was (its key was `token`), and Board's for long notes. So each app is asked here for as much as it takes.
 */
import { expect, it } from "vitest";
import { undoHintOf } from "../../../src/core/undo-hint";
import { WholeMini } from "./whole";

type Step = [action: string, input: Record<string, unknown>];
const long = (n: number, first = "a"): string => `${first}${"word ".repeat(Math.floor(n / 5) - 1)}`.trim();
const lifts = (n: number, reps: number) => Array.from({ length: n }, (_, i) => ({ name: `Lift ${i}`, sets: Array.from({ length: 10 }, () => ({ reps, weight: 60 })) }));
/** `$id`: the id of what the first step made. `$1.entry.id`: from the answer of the second. */
const APPS: Record<string, Step[]> = {
  Belongings: [["belongings.add.v1", { name: "Lamp", notes: long(2000) }], ["belongings.update.v1", { id: "$id", notes: long(2000, "b") }], ["belongings.delete.v1", { id: "$id" }]],
  Bills: [["bills.add.v1", { name: "Net", amount: 20, howOften: "monthly", next: "2026-03-20", note: long(1000) }], ["bills.update.v1", { id: "$id", note: long(1000, "b") }], ["bills.delete.v1", { id: "$id" }]],
  Board: [["teamboard.task.create.v1", { title: "Van", notes: long(7000) }], ["teamboard.task.update.v1", { id: "$id", notes: long(7000, "b") }]],
  Builder: [["builder.kit.create.v1", { name: "Studio Harbor", palette: "Harbor", use: true }], ["builder.kit.create.v1", { id: "$id", name: "Studio Orchard", palette: "Orchard", use: true }]],
  Canvas: [["canvas.notes.add.v1", { frame: long(80), notes: Array.from({ length: 20 }, () => long(500)) }]],
  Chores: [["chores.add.v1", { name: "Sweep", rhythm: "every week", notes: long(500) }], ["chores.update.v1", { id: "$id", notes: long(500, "b") }]],
  "Chores, a whole list": [["chores.addmany.v1", { chores: Array.from({ length: 50 }, (_, i) => ({ name: `Sweep ${i}`, rhythm: "every week" })) }]],
  Cookbook: [["cookbook.dish.add.v1", { name: "Stew", serves: 2, ingredients: Array.from({ length: 60 }, (_, i) => `${i + 1} thing number ${i}`), notes: long(2000) }], ["cookbook.dish.update.v1", { id: "$id", notes: long(2000, "b") }], ["cookbook.shopping.add.v1", { dish: "Stew" }], ["cookbook.dish.delete.v1", { id: "$id" }]],
  Creative: [["creative.session.start.v1", { title: long(120), cards: Array.from({ length: 20 }, () => ({ text: long(500) })) }], ["creative.cards.add.v1", { session: "$id", cards: Array.from({ length: 20 }, () => ({ text: long(500, "b"), lane: "Decided", label: "action" })) }], ["creative.card.edit.v1", { session: "$id", card: "$0.cards.0.id", text: long(500, "c") }]],
  Flashcards: [["flashcards.cards.add.v1", { deck: "Verbs", cards: Array.from({ length: 200 }, (_, i) => ({ front: `Front ${i}`, back: long(300) })) }], ["flashcards.deck.delete.v1", { deck: "Verbs" }]],
  Invoices: [["invoices.create.v1", { client: "Acorn", lines: Array.from({ length: 40 }, () => ({ what: long(200), price: 50 })) }], ["invoices.update.v1", { id: "$id", set: { lines: Array.from({ length: 40 }, () => ({ what: long(200, "b"), price: 50 })) } }]],
  "Keep in touch": [["keepintouch.person.add.v1", { name: "Mia", address: long(300) }], ["keepintouch.note.add.v1", { id: "$id", text: long(1000) }], ["keepintouch.person.delete.v1", { id: "$id" }]],
  Notes: [["notes.create.v1", { text: long(50000) }], ["notes.update.v1", { id: "$id", text: long(50000, "b") }], ["notes.append.v1", { id: "$id", text: long(20000, "c") }], ["notes.day.add.v1", { text: long(20000, "d") }], ["notes.delete.v1", { id: "$id" }]],
  "QR codes": [["qrcodes.save.v1", { name: "Site", text: long(250) }], ["qrcodes.change.v1", { id: "$id", text: long(250, "b") }], ["qrcodes.delete.v1", { id: "$id" }]],
  Recipes: [["recipes.save.v1", { recipe: { title: "Look", prompt: long(8000) } }], ["recipes.save.v1", { recipe: { id: "$id", title: "Look", prompt: long(8000, "b") } }], ["recipes.delete.v1", { id: "$id" }]],
  Reminders: [["platform.reminder.set.v1", { id: "tea", text: long(300), daily: "09:00", days: [1, 2] }], ["platform.reminder.set.v1", { id: "tea", text: long(300, "b"), at: "2026-04-01T09:00Z" }]],
  Schedule: [["schedule.event.create.v1", { title: "Yoga", date: "2026-03-20", time: "09:00", notes: long(1000) }], ["schedule.event.change.v1", { id: "$id", notes: long(1000, "b") }], ["schedule.event.remove.v1", { id: "$id" }]],
  "Shared costs": [["sharedcosts.group.add.v1", { name: "Flat", people: ["Asha", "Ben", "Cara", "Dev"] }], ["sharedcosts.cost.add.v1", { group: "Flat", what: "Food", amount: 160, items: Array.from({ length: 40 }, (_, i) => ({ what: `Thing number ${i}`, amount: 4, for: ["Asha", "Ben", "Me"] })) }], ["sharedcosts.cost.update.v1", { id: "$1.entry.id", note: "Hello" }], ["sharedcosts.entry.delete.v1", { id: "$1.entry.id" }]],
  Trips: [["trips.add.v1", { name: "Oslo", from: "2026-05-01", to: "2026-05-04", note: long(2000) }], ["trips.update.v1", { trip: "$id", note: long(2000, "b") }], ["trips.delete.v1", { trip: "$id" }]],
  Vehicles: [["vehicles.vehicle.v1", { name: "Swift", kind: "car" }], ["vehicles.work.v1", { what: "Tyres", cost: 100, note: long(1000) }], ["vehicles.work.v1", { id: "$1.id", note: long(1000, "b") }]],
  "Watch and read": [["watchread.add.v1", { name: "Dune", kind: "book", notes: long(2000) }], ["watchread.update.v1", { id: "$id", notes: long(2000, "b") }]],
  Workouts: [["workouts.log.v1", { name: "Morning", exercises: lifts(12, 5) }], ["workouts.update.v1", { id: "$id", exercises: lifts(12, 6) }], ["workouts.delete.v1", { id: "$id" }]],
  "Workouts, a plan": [["workouts.plan.save.v1", { name: "Legs", exercises: Array.from({ length: 30 }, (_, i) => ({ name: `Lift ${i}`, sets: 4, reps: 5 })) }], ["workouts.plan.save.v1", { id: "$0.plan.id", exercises: Array.from({ length: 30 }, (_, i) => ({ name: `Lift ${i}`, sets: 5, reps: 5 })) }]],
  Countdowns: [["countdowns.add.v1", { name: "Goa", date: "2026-04-10", note: long(300) }], ["countdowns.update.v1", { id: "$id", note: long(300, "b") }]],
  Spending: [["spending.add.v1", { amount: 12, what: "Tea" }], ["spending.update.v1", { id: "$id", note: long(300) }], ["spending.split.v1", { id: "$id", parts: Array.from({ length: 12 }, () => ({ amount: 1, category: "Food", what: long(120), note: long(300) })) }], ["spending.split.undo.v1", { id: "$id" }], ["spending.delete.many.v1", { ids: ["$id"] }]],
};

/** The id in an answer, wherever the app has it, but for the one in its way back. */
function idIn(v: unknown): string | undefined {
  if (!v || typeof v !== "object") return undefined;
  const { undo: _, ...o } = v as Record<string, unknown>;
  return typeof o.id === "string" ? o.id : Object.values(o).map(idIn).find(Boolean);
}
function filled(v: unknown, answers: readonly unknown[]): unknown {
  if (v === "$id") return idIn(answers[0]);
  if (typeof v === "string") return /^\$\d+\./.test(v) ? v.slice(1).split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], answers) : v;
  if (Array.isArray(v)) return v.map((x) => filled(x, answers));
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, filled(x, answers)])) : v;
}

it.each(Object.entries(APPS))("a large change can be taken back too: %s", async (_app, steps) => {
  const w = new WholeMini({ settings: { creative: { agentSessions: true }, canvas: { agentBoards: true } } }), close = await w.open(), answers: unknown[] = [];
  try {
    for (const [action, input] of steps) answers.push(await w.asAgent(action, filled(input, answers) as Record<string, unknown>));
    const left = answers.flatMap((a, i) => (undoHintOf(a) ? [] : [`${steps[i]?.[0]}: ${JSON.stringify((a as { undo?: unknown }).undo ?? null).slice(0, 160)}`]));
    expect(left).toEqual([]);
  } finally { close(); }
}, 30_000);
