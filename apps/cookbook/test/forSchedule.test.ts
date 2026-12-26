import { parseDatesList } from "@mini/sdk/dates";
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
  const out = await host.run(worker, "cookbook.dates.list.v1", { from, to }, who) as Actions["cookbook.dates.list.v1"]["output"];
  // What Schedule reads is all of it: nothing was dropped or cut at the boundary.
  expect(parseDatesList(out)).toEqual(out);
  return out.dates;
};
it("answers only Schedule and the person", async () => {
  for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }, { ...SCHEDULE, task: "run_1" }]) await expect(dates("2026-12-01", "2026-12-31", who)).rejects.toThrow("only for the person and their Schedule");
  await expect(dates("2026-12-31", "2026-12-01")).rejects.toThrow("Give from and to");
  expect(manifest.provides).toContainEqual({ id: "dates.items", version: "1.0.0" });
});
it("gives the planned dinners over months, each opening its dish or the week", async () => {
  const dish = (await run("cookbook.dish.add.v1", { name: "Dal", ingredients: ["lentils"], serves: 4 })).dish.id;
  await run("cookbook.week.plan.v1", { dish, date: "2026-12-30", servings: 2 });
  await run("cookbook.week.plan.v1", { text: "Leftovers", date: "2027-01-01" });
  await run("cookbook.week.plan.v1", { text: "Too far", date: "2027-03-01" });
  expect(await dates("2026-12-24", "2027-02-01")).toEqual([
    { id: expect.any(String), title: "Dal", day: "2026-12-30", detail: "Dinner for 2", open: { view: "main", params: { dish, servings: 2 } } },
    { id: expect.any(String), title: "Leftovers", day: "2027-01-01", detail: "Dinner", open: { view: "main", params: { tab: "week" } } },
  ]);
});
