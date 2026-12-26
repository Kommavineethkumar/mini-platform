/**
 * 30 February, as a model may write it for "the end of the month". Board and Capital kept it: a task that comes due on no day, and an
 * hour on a day that is never shown. Each app that takes a day has to say that there is none such, and to keep nothing.
 */
import { expect, it } from "vitest";
import { differences, lookOver } from "./taken-back";
import { WholeMini } from "./whole";

const DAY = "2026-02-30";
type Step = [action: string, input: Record<string, unknown>];
const ASKED: Step[] = [
  ["belongings.add.v1", { name: "Lamp", bought: DAY }],
  ["bills.add.v1", { name: "Net", amount: 20, howOften: "monthly", next: DAY }],
  ["capital.hour.plan.v1", { intention: "Read", category: "Learning", workMode: "human", date: DAY, startTime: "09:00" }],
  ["countdowns.add.v1", { name: "Goa", date: DAY }],
  ["invoices.create.v1", { client: "Acorn", date: DAY, lines: [{ what: "Work", price: 1 }] }],
  ["keepintouch.person.add.v1", { name: "Mia", birthday: "02-30" }],
  ["schedule.event.create.v1", { title: "Yoga", date: DAY, time: "09:00" }],
  ["spending.add.v1", { amount: 1, what: "Tea", date: DAY }],
  ["teamboard.task.create.v1", { title: "Pay", due: DAY }],
  ["trips.add.v1", { name: "Oslo", from: DAY, to: "2026-03-04" }],
  ["workouts.log.v1", { text: "ran 5 km in 28 min", date: DAY }],
];
it("no app keeps a thing for a day that is on no calendar", async () => {
  const w = new WholeMini({}), close = await w.open();
  try {
    const kept: string[] = [];
    for (const [action, input] of ASKED) {
      const was = await lookOver(w), r = await w.asAgent(action, input).catch(() => ({ created: false }));
      if ((r as { created?: unknown }).created !== false || differences(was, await lookOver(w)).length) kept.push(action);
    }
    expect(kept).toEqual([]);
    await w.asAgent("teamboard.task.create.v1", { title: "Pay", due: "2026-02-28" });
    const { tasks } = await w.asAgent("teamboard.tasks.list.v1", {}) as { tasks: { id: string; due: string }[] };
    await expect(w.asAgent("teamboard.task.update.v1", { id: tasks[0]?.id, due: DAY })).rejects.toThrow("There is no 2026-02-30");
  } finally { close(); }
}, 60_000);
