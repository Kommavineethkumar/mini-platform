import { ownActs, parseDatesList } from "@mini/sdk/dates";
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

const SCHEDULE = { actor: { kind: "app" as const, appId: "dev.mini.schedule" } };
let host: ReturnType<typeof createTestHost>, restore: () => void;
// Thursday 24 December 2026.
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), kv: { money: { v: 1, currency: "EUR" } } }); restore = host.clock.install(); });
afterEach(() => restore());
const run = async <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> => { host.clock.advance(1); return await host.run(worker, action, input) as Awaited<Actions[K]["output"]>; };
const add = async (name: string, more: Partial<Actions["belongings.add.v1"]["input"]> = {}) => (await run("belongings.add.v1", { name, ...more })).thing.id;
const dates = async (from = "2026-12-01", to = "2027-12-01", who: object = SCHEDULE) => {
  const out = await host.run(worker, "belongings.dates.list.v1", { from, to }, who) as Actions["belongings.dates.list.v1"]["output"];
  // What Schedule reads is all of it: nothing was dropped or cut at the boundary.
  expect(parseDatesList(out)).toEqual(out);
  return out.dates;
};

it("answers only Schedule and the person", async () => {
  for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }, { ...SCHEDULE, task: "run_1" }]) await expect(dates(undefined, undefined, who)).rejects.toThrow("only for the person and their Schedule");
  await expect(dates("2026-12-31", "2026-12-01")).rejects.toThrow("Give from and to");
  expect(manifest.provides).toContainEqual({ id: "dates.items", version: "1.0.0" });
});

it("gives the days that still matter, by name and never a price, a serial number or a note", async () => {
  const camera = await add("Camera", { from: "Foto Koch", price: 749, serial: "SN-4431", notes: "Under the bed", returnUntil: "2027-01-05", warrantyUntil: "2027-06-01" });
  await add("Old kettle", { warrantyUntil: "2026-12-10", returnUntil: "2026-12-02" });
  const sold = await add("Sofa", { warrantyUntil: "2027-03-01" });
  await run("belongings.gone.v1", { id: sold });
  const open = { view: "main", params: { thing: camera } }, all = await dates();
  expect(all).toEqual([
    { id: `${camera}/return`, title: "Last day to return Camera", day: "2027-01-05", detail: "Bought from Foto Koch", open },
    { id: `${camera}/warranty`, title: "Warranty ends: Camera", day: "2027-06-01", open },
  ]);
  expect(JSON.stringify(all)).not.toMatch(/749|4431|bed/);
  expect(await dates("2027-02-01", "2027-02-28")).toEqual([]);
  // The longest name there can be is whole.
  await add("x".repeat(80), { warrantyUntil: "2027-07-01" });
  expect((await dates("2027-07-01", "2027-07-01"))[0]?.title).toContain("x".repeat(80));
});

it("has a late loan for today, which Schedule marks as back and takes back again", async () => {
  const drill = await add("Drill");
  await run("belongings.lend.v1", { id: drill, to: "Sam", since: "2026-12-01", back: "2026-12-20" });
  // Lent with no day to be back: nothing to show.
  await run("belongings.lend.v1", { id: await add("Ladder"), to: "Ana" });
  const before = await dates();
  expect(before).toEqual([{ id: `${drill}/back`, title: "Get Drill back", day: "2026-12-24", detail: expect.stringMatching(/^Lent to Sam, was due /), open: expect.anything(), done: { label: "It's back", said: "Marked as back", action: "belongings.returned.v1", input: { id: drill } } }]);
  const done = before[0]?.done, { action, input } = done && "action" in done ? done : { action: "", input: undefined }, own = ownActs(manifest.actions.map((a) => ({ ...a, appId: manifest.id })), manifest.id);
  const { undo } = await host.run<{ undo: { action: string; input: unknown } }>(worker, action, input, SCHEDULE);
  expect([own.has(action), own.has(undo.action), await dates()]).toEqual([true, true, []]);
  await host.run(worker, undo.action, undo.input, SCHEDULE);
  expect(await dates()).toEqual(before);
});
