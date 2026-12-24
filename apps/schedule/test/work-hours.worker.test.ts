// Who gets a person's own working hours from Schedule's worker, and whose open times go by them.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import type { WorkHours } from "../src/workHours";

const late = { from: 600, to: 1140 };
const mine: WorkHours = { days: [late, late, late, late, late, null, null], lunch: null };
const on = { labsWorkHours: true, workingHours: mine };
/** Friday 9 February 2024: a day off here, a working day for most. */
const now = new Date(2024, 1, 9, 9, 30).getTime();

async function run(action: "schedule.hours.read.v1" | "schedule.time.open.v1", o: { actor?: unknown; task?: string; settings?: unknown }, input: unknown) {
  let touched = 0;
  const cap = async (_c: string, op: string) => { touched++; return op === "list" ? { keys: [] } : {}; };
  const ctx = { context: { workspace: "local:home" }, settings: o.settings ?? on, actor: o.actor, ...(o.task ? { task: o.task } : {}), cap, invoke: async () => undefined, log: () => {} } as never;
  const real = Date.now;
  Date.now = () => now;
  try { return { out: await Promise.resolve().then(() => worker[action](input as never, ctx)).catch((error: unknown) => ({ error })) as Record<string, unknown>, touched }; } finally { Date.now = real; }
}
const DAY = { from: "2024-02-09", to: "2024-02-09" };
const BOARD = { kind: "app", appId: "dev.mini.teamboard" };

describe("schedule.hours.read.v1", () => {
  it("answers the person's hours, and the common ones while the switch is off or none are set", async () => {
    expect((await run("schedule.hours.read.v1", { actor: BOARD }, DAY)).out).toEqual({ own: true, days: [{ day: "2024-02-09", off: true, hours: [] }] });
    const common = { own: false, days: [{ day: "2024-02-09", off: false, hours: [{ start: "2024-02-09T08:00", end: "2024-02-09T18:00" }] }] };
    for (const settings of [{ workingHours: mine }, { labsWorkHours: true }, { labsWorkHours: true, workingHours: { days: "all" } }]) expect((await run("schedule.hours.read.v1", { actor: BOARD, settings }, DAY)).out).toEqual(common);
  });
  it.each([
    ["the Agent's app", { kind: "app", appId: "dev.mini.agent" }, undefined],
    ["an agent", { kind: "agent", appId: "dev.mini.agent", runId: "r" }, undefined],
    ["an assistant working through Board", BOARD, "task-1"],
    ["a guest", { kind: "external", agentId: "a", name: "Guest" }, undefined],
    ["an app somebody else made", { kind: "app", appId: "com.acme.hours" }, undefined],
    ["nobody named", undefined, undefined],
  ])("is refused to %s, before anything is read", async (_who, actor, task) => {
    const { out, touched } = await run("schedule.hours.read.v1", { actor, ...(task ? { task } : {}) }, DAY);
    expect(out.error).toMatchObject({ code: "forbidden" });
    expect(touched).toBe(0);
  });
});

describe("schedule.time.open.v1", () => {
  const first = async (o: { actor?: unknown; task?: string; settings?: unknown }) => ((await run("schedule.time.open.v1", o, { minutes: 60, limit: 1 })).out.times as { start: string }[])[0]?.start;
  it("goes by them for the person and for Board", async () => {
    for (const actor of [BOARD, { kind: "user" }]) expect(await first({ actor })).toBe("2024-02-11T10:00");
    expect(await first({ actor: BOARD, settings: { workingHours: mine } })).toBe("2024-02-09T09:30");
  });
  it("answers an assistant, a guest and every other app as it did before", async () => {
    for (const o of [{ actor: { kind: "agent", appId: "dev.mini.agent" } }, { actor: BOARD, task: "t" }, { actor: { kind: "external" } }, { actor: { kind: "app", appId: "dev.mini.people" } }, { actor: { kind: "app", appId: "dev.mini.dashboard" } }, { actor: { kind: "app", appId: "dev.mini.recipes" } }]) expect(await first(o)).toBe("2024-02-09T09:30");
  });
});
