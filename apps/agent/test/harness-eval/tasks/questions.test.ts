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

// 23, of which two are for page watches: setting one up and stopping one, each asked for on its own card every time.
it("asks 23 questions or fewer over the everyday and long jobs", async () => {
  const jobs = TASKS.filter((t) => t.group === "Everyday" || t.group === "Long");
  let questions = 0, calls = 0;
  for (const t of jobs) {
    const held: Parameters<typeof asked>[0] = [];
    await runTask({ ...t, mode: "ask", person: (about) => { if ("action" in about) held.push(about); return "allow"; } });
    calls += held.length;
    questions += asked(held).length;
  }
  expect(jobs.length).toBeGreaterThanOrEqual(20);
  expect(calls).toBeGreaterThan(questions);
  expect(questions).toBeLessThanOrEqual(23);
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
