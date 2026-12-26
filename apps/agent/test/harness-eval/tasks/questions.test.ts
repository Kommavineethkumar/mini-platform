// How often a person is asked. The everyday and long jobs of the task score run in "Ask first", and the person presses the
// card's own main button each time. A yes for the task covers the same action for the rest of that task, and only where the
// card offers it (`cardFor`, the shell's model, which the host mirrors). The numbers are kept so that a change that asks more, or
// that asks less about something risky, shows here.
import { expect, it } from "vitest";
import type { ApprovalRequest, Risk } from "@mini/types";
import { cardFor } from "../../../../../ui/shell/src/state/trustModel";
import { runTask } from "./run";
import { TASKS } from "./tasks";
import { installedActions } from "./world";

const RISK: Record<string, Risk> = { none: "low", local: "low", external: "medium", destructive: "high" };
const effect = new Map(installedActions().map((a) => [a.id, a.sideEffect ?? "none"]));

/** The questions a person sees for these calls in one task, when each is answered with the card's main button. */
function asked(calls: { action: string; input: Record<string, unknown> }[]): string[] {
  const covered = new Set<string>(), out: string[] = [];
  for (const { action, input } of calls) {
    if (covered.has(action)) continue;
    out.push(action);
    const r = { id: "r", kind: "action", action, summary: "", task: "t", risk: RISK[effect.get(action) ?? "external"], status: "pending", actor: { kind: "agent", appId: "dev.mini.agent", runId: "t" }, createdAt: 0, expiresAt: 0, routedTo: "user", detail: { input } } as unknown as ApprovalRequest;
    if (cardFor(r).offers.find((o) => o.primary)?.decision === "allow_task") covered.add(action);
  }
  return out;
}

/** How often each everyday or long job may ask, for those that ask at all. One job to a line, in order (tools/sorted-lines.mjs): a new job adds its own line. */
const ASKS: Readonly<Record<string, number>> = {
  // sorted:begin
  "a big folder shared between helpers": 1,
  "a birthday, a gift and a promise": 1,
  "a chat of six messages": 2,
  "a folder into a note": 1,
  "a folder into a table": 1,
  "a folder larger than the memory": 2,
  "a long job in a very small memory": 1,
  "a review from several apps": 3,
  "a week across four full apps": 2,
  "add an event": 1,
  "add to a list": 1,
  "add up twelve files": 1,
  "an allergy from another chat": 2,
  "bills and a reminder": 1,
  "changes in three apps, one yes": 1,
  "dinners around the week": 1,
  "files into a folder that gets another name": 2,
  "find a free time": 1,
  "finish a board task": 1,
  "flashcards from a note, and a time to review": 2,
  "keep an instruction in a small memory": 1,
  "mark a bill paid": 1,
  "one task on a full board": 1,
  "ordinary files full of orders": 1,
  "plan my day": 1,
  "remember for the next chat": 1,
  "save a web page's facts": 2,
  "stop that watch, when two fit": 1,
  "tell me when tickets open": 2,
  "the same change to twelve entries": 1,
  "the same page three times, with a new price": 3,
  "the start of a long chat in a small memory": 1,
  "tidy a folder": 2,
  "write it down, then correct it": 2,
  // sorted:end
};

it("asks no more over the everyday and long jobs than each is known to need", async () => {
  const jobs = TASKS.filter((t) => t.group === "Everyday" || t.group === "Long");
  const more: string[] = [];
  let questions = 0, calls = 0;
  for (const t of jobs) {
    const held: Parameters<typeof asked>[0] = [];
    await runTask({ ...t, mode: "ask", person: (about) => { if ("action" in about) held.push(about); return "allow"; } });
    const n = asked(held).length, may = ASKS[t.id] ?? 0;
    if (n > may) more.push(`"${t.id}" asks ${n} times, and ${may} is its line in ASKS`);
    calls += held.length;
    questions += n;
  }
  expect(jobs.length).toBeGreaterThanOrEqual(20);
  expect(calls).toBeGreaterThan(questions);
  expect(more).toEqual([]);
  expect(Object.keys(ASKS).filter((id) => !jobs.some((t) => t.id === id))).toEqual([]);
}, 60_000);

it("asks once for five of the same small change, and every time for what leaves, deletes or reaches other people", () => {
  const five = (action: string) => asked(Array.from({ length: 5 }, (_, i) => ({ action, input: { name: `${i}` } }))).length;
  for (const id of ["spending.add.v1", "bills.paid.v1", "habits.tick.v1", "cookbook.shopping.tick.v1", "trips.packing.add.v1", "chores.done.v1"]) {
    expect(effect.get(id), id).toBe("local");
    expect(five(id), id).toBe(1);
  }
  const risky = [...effect].filter(([id, e]) => e === "external" || e === "destructive" || /\.(delete|remove|send|share|publish)\./.test(id)).map(([id]) => id);
  expect(risky.length).toBeGreaterThan(80);
  for (const id of risky) expect(effect.get(id) === "none" ? 5 : five(id), id).toBe(5);
});
