// `teamboard.room.v1`: Who has room as an answer. What it counts, what it never carries, and what it says it could not read.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { ME, PRIYA, fakePortal } from "./fake-portal";

const room = worker["teamboard.room.v1"], create = worker["teamboard.task.create.v1"];
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 9) }); });
afterEach(() => { vi.useRealTimers(); });

const said = {
  events: [{ id: "e1", title: "Salary talk", start: "2026-12-24T10:00", end: "2026-12-24T11:30", host: PRIYA.name }],
  othersBusy: [{ person: PRIYA.name, start: "2026-12-24T11:00", end: "2026-12-24T12:00" }],
  away: [{ person: PRIYA.name, from: "2026-12-28", to: "2026-12-29", cover: ME.name, note: "Clinic" }],
};
/** The fake portal, with a Schedule and the organisation's own list of tasks beside it. */
const withMore = (ctx: WorkerCtx, o: { schedule?: () => Promise<unknown>; others?: object[] }): WorkerCtx => ({
  ...ctx, invoke: (async (id: string) => { if (id !== "schedule.events.list.v1" || !o.schedule) throw new Error("not here"); return o.schedule(); }) as WorkerCtx["invoke"],
  cap: (async (c: string, op: string, a: { path: string }) => (/^\/?orgs\/[^/]+\/tasks/.test(a.path) && o.others ? { status: 200, body: { tasks: o.others } } : ctx.cap(c, op, a))) as WorkerCtx["cap"],
});

it("counts each person's tasks beside their days, by name, with no event's words", async () => {
  const p = fakePortal(), ctx = p.ctxFor();
  await create({ title: "Late", assignee: "priya", due: "2026-12-20" }, ctx);
  await create({ title: "Soon", assignee: "priya", due: "2026-12-26", column: "doing" }, ctx);
  await create({ title: "Nobody's", due: "2026-12-30" }, ctx);
  const far = { ...p.tasks[0], id: "far", workspaceId: "ws_1", projectId: "prj_2", columnName: "To do", done: false, scope: { workspace: { id: "ws_1", name: "Engineering" }, project: { id: "prj_2", name: "Borealis" } } };
  const out = await room(undefined, withMore(ctx, { schedule: async () => said, others: [far] }));
  const priya = out.people.find((x) => x.id === PRIYA.id);
  expect(priya).toEqual({
    id: PRIYA.id, name: PRIYA.name, open: 2, progress: 1, due: 1, overdue: 1, blocked: 0, elsewhere: 1,
    away: [{ from: "2026-12-28", to: "2026-12-29", cover: ME.name }], busy: [{ day: "2026-12-24", minutes: 120 }],
  });
  expect(out.people.find((x) => x.id === ME.id)).toMatchObject({ you: true, open: 0, elsewhere: 0, away: [], busy: [] });
  expect(out.people.map((x) => x.name)).toEqual([...out.people.map((x) => x.name)].sort((a, b) => a.localeCompare(b)));
  expect([out.nobody.map((t) => t.title), out.nobodyCount, out.from, out.to, out.missing]).toEqual([["Nobody's"], 1, "2026-12-24", "2027-01-06", []]);
  expect(JSON.stringify(out)).not.toMatch(/Salary|Clinic/);
});

it("says what could not be read instead of taking it for nothing", async () => {
  const p = fakePortal();
  const out = await room({}, withMore(p.ctxFor(), {}));
  expect(out.missing).toEqual(["Schedule could not be read, so days away and busy time are not known.", "Tasks on other boards could not be counted."]);
  expect(out.people[0]).not.toHaveProperty("elsewhere");
  const never = await room({}, withMore(p.ctxFor(), { schedule: async () => ({ events: [], unopened: true }) }));
  expect(never.missing[0]).toBe("This team's schedule has not been opened on this computer yet, so days away and busy time are not known.");
  const old = await room({}, withMore(p.ctxFor(), { schedule: async () => ({ events: [], asOf: "2026-12-18T17:05" }) }));
  expect(old.missing[0]).toBe("Days away and busy time are from 2026-12-18, when Schedule was last open on this computer.");
});

it("is refused in words on a personal board", async () => {
  await expect(room({}, { ...fakePortal().ctxFor(), context: { workspace: "local:ws_1" } } as WorkerCtx)).rejects.toThrow("Who has room is for a team's board.");
});
