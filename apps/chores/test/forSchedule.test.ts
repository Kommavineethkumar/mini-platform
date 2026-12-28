import { ownActs, parseDatesList } from "@mini/sdk/dates";
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

const SCHEDULE = { actor: { kind: "app" as const, appId: "dev.mini.schedule" } };
let host: ReturnType<typeof createTestHost>, restore: () => void;
// Thursday 24 December 2026.
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = async <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> => { host.clock.advance(1); return await host.run(worker, action, input) as Awaited<Actions[K]["output"]>; };

const dates = async (from: string, to: string, who: object = SCHEDULE) => {
  const out = await host.run(worker, "chores.dates.list.v1", { from, to }, who) as Actions["chores.dates.list.v1"]["output"];
  // What Schedule reads is all of it: nothing was dropped or cut at the boundary.
  expect(parseDatesList(out)).toEqual(out);
  return out.dates;
};
it("answers only Schedule and the person", async () => {
  for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }, { ...SCHEDULE, task: "run_1" }]) await expect(dates("2026-12-01", "2026-12-31", who)).rejects.toThrow("only for the person and their Schedule");
  await expect(dates("2026-12-31", "2026-12-01")).rejects.toThrow("Give from and to");
  expect(manifest.provides).toContainEqual({ id: "dates.items", version: "1.0.0" });
});
it("gives the day each chore is next due, a late one today, and none that is paused or was never done", async () => {
  const filter = (await run("chores.add.v1", { name: "Change the filter", rhythm: "3 months", place: "Kitchen", lastDone: "2026-10-10" })).chore.id;
  await run("chores.add.v1", { name: "Water the plants", rhythm: "1 week", lastDone: "2026-12-14" });
  await run("chores.add.v1", { name: "Never done", rhythm: "1 week" });
  const off = (await run("chores.add.v1", { name: "Mow", rhythm: "1 week", lastDone: "2026-12-20" })).chore.id;
  await run("chores.update.v1", { id: off, paused: true });
  expect(await dates("2026-12-01", "2027-12-01")).toEqual([
    { id: expect.any(String), title: "Water the plants", day: "2026-12-24", detail: "Due 3 days ago", open: expect.anything(), done: expect.objectContaining({ action: "chores.done.v1" }) },
    { id: filter, title: "Change the filter", day: "2027-01-10", detail: "Every 3 months, Kitchen", open: { view: "main", params: { chore: filter } }, done: { label: "Mark done", said: "Marked done", action: "chores.done.v1", input: { id: filter } } },
  ]);
});
it("is marked done by Schedule, once a day, and taken back", async () => {
  await run("chores.add.v1", { name: "Water the plants", rhythm: "3 days", lastDone: "2026-12-18" });
  const one = async () => (await dates("2026-12-01", "2027-12-01"))[0];
  const before = await one(), done = before?.done, { action, input } = done && "action" in done ? done : { action: "", input: undefined };
  expect(ownActs(manifest.actions.map((a) => ({ ...a, appId: manifest.id })), manifest.id).has(action)).toBe(true);
  const { undo } = await host.run<{ undo: { action: string; input: unknown } }>(worker, action, input, SCHEDULE);
  expect(await one()).toMatchObject({ id: before?.id, day: "2026-12-27" });
  expect(await one()).not.toHaveProperty("done");
  await host.run(worker, undo.action, undo.input, SCHEDULE);
  expect(await one()).toEqual(before);
});
