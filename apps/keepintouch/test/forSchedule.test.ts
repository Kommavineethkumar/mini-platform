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
  const out = await host.run(worker, "keepintouch.dates.list.v1", { from, to }, who) as Actions["keepintouch.dates.list.v1"]["output"];
  // What Schedule reads is all of it: nothing was dropped or cut at the boundary.
  expect(parseDatesList(out)).toEqual(out);
  return out.dates;
};
it("answers only Schedule and the person", async () => {
  for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }, { ...SCHEDULE, task: "run_1" }]) await expect(dates("2026-12-01", "2026-12-31", who)).rejects.toThrow("only for the person and their Schedule");
  await expect(dates("2026-12-31", "2026-12-01")).rejects.toThrow("Give from and to");
  expect(manifest.provides).toContainEqual({ id: "dates.items", version: "1.0.0" });
});
it("gives birthdays, other dates and the days to say hello, by name alone", async () => {
  const { person } = await run("keepintouch.person.add.v1", { name: "Ravi", birthday: "1986-01-02", phone: "+49 170 1", every: "month", dates: [{ title: "Wedding day", date: "2014-06-02", yearly: true }] } as unknown as Actions["keepintouch.person.add.v1"]["input"]);
  await run("keepintouch.note.add.v1", { id: person.id, text: "Allergic to nuts" });
  const out = await dates("2026-12-24", "2027-12-31");
  expect(out.filter((d) => !d.title.startsWith("Say hello"))).toEqual([
    { id: expect.any(String), title: "Ravi's birthday", day: "2027-01-02", detail: "turns 41", open: { view: "main", params: { person: person.id } } },
    expect.objectContaining({ title: "Wedding day", day: "2027-06-02", detail: "Ravi, 13 years" }),
  ]);
  expect(out.find((d) => d.title === "Say hello to Ravi")?.day).toBe("2027-01-24");
  expect(JSON.stringify(out)).not.toMatch(/nuts|170/);
  // A range over more than a year has a yearly date twice, once for each year.
  expect((await dates("2026-12-24", "2028-01-20")).filter((d) => d.title === "Ravi's birthday").map((d) => d.day)).toEqual(["2027-01-02", "2028-01-02"]);
});
it("keeps a date's id when its name or its day is put right, in any script", async () => {
  const name = "می\u200cنا", { person } = await run("keepintouch.person.add.v1", { name, birthday: "1986-02-02", dates: [{ title: "Wedding", date: "2014-06-02", yearly: true }, { title: "Moves in", date: "2027-03-01", yearly: false }] } as never);
  const seen = async () => (await dates("2026-12-24", "2027-12-31")).filter((d) => !d.id.endsWith("/hello"));
  const before = await seen();
  expect(before.map((d) => [d.title, d.day])).toEqual([[`${name}'s birthday`, "2027-02-02"], ["Moves in", "2027-03-01"], ["Wedding", "2027-06-02"]]);
  await run("keepintouch.person.update.v1", { id: person.id, name: "Mina", birthday: "1986-02-12", dates: [{ title: "Wedding day", date: "2014-06-12", yearly: true }, { title: "Moves in", date: "2027-03-05", yearly: false }] } as never);
  const after = await seen();
  expect(after.map((d) => d.day)).toEqual(["2027-02-12", "2027-03-05", "2027-06-12"]);
  expect(after.map((d) => d.id)).toEqual(before.map((d) => d.id));
});
it("puts a hello that is late today, and one put off on its later day", async () => {
  const { person } = await run("keepintouch.person.add.v1", { name: "Asha", every: "week" });
  await run("keepintouch.talked.v1", { id: person.id, date: "2026-12-01" });
  const hello = async () => (await dates("2026-12-01", "2027-06-01")).map((d) => d.day);
  expect(await hello()).toEqual(["2026-12-24"]);
  const { person: later } = await run("keepintouch.notnow.v1", { id: person.id, for: "month" });
  expect(await hello()).toEqual([later.later]);
});
it("is noted by Schedule that they talked, and taken back", async () => {
  await run("keepintouch.person.add.v1", { name: "Ravi", every: "month" });
  const hello = async () => (await dates("2026-12-01", "2027-06-01")).find((d) => d.title === "Say hello to Ravi");
  const before = await hello(), done = before?.done, { action, input } = done && "action" in done ? done : { action: "", input: undefined };
  expect(ownActs(manifest.actions.map((a) => ({ ...a, appId: manifest.id })), manifest.id).has(action)).toBe(true);
  const { undo } = await host.run<{ undo: { action: string; input: unknown } }>(worker, action, input, SCHEDULE);
  expect((await hello())?.id).toBe(before?.id);
  await host.run(worker, undo.action, undo.input, SCHEDULE);
  expect(await hello()).toEqual(before);
});
