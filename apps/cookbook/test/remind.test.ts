// The morning reminder: what it says of tonight, once a day, and its place in Mini's schedule.
import { createTestHost, type TestCaller } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { keepReminder, readReminder } from "../src/remind";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";

const SELF = { kind: "app" as const, appId: "dev.mini.cookbook" }, AT = "collab/v1/t/w:acc/org/ws/dinners", TODAY = "2026-12-24";
let host: ReturnType<typeof createTestHost>, restore: () => void, mini: ReturnType<typeof fakeSchedule>;
beforeEach(() => { mini = fakeSchedule(); host = createTestHost({ manifest, now: new Date(2026, 11, 24, 9), caps: mini.caps }); restore = host.clock.install(); });
afterEach(() => { restore(); vi.restoreAllMocks(); });

const fire = (settings: Record<string, unknown> = { remind: true, remindAt: "09:00" }, caller: TestCaller = { actor: SELF }) => host.run<{ sent: boolean }>(worker, "cookbook.remind.v1", {}, { ...caller, settings });
const plan = (text: string, date = TODAY) => host.run(worker, "cookbook.week.plan.v1", { text, date });
const at = (day: number, hour: number, minute = 0) => host.clock.set(new Date(2026, 11, day, hour, minute));
const said = async (): Promise<(string | undefined)[]> => { await fire(); return mini.told.map((t) => t.text); };
const opens = (n = 0): unknown => (mini.told[n]?.view as { params?: unknown } | undefined)?.params;

it("says what I planned for tonight, once a day, and opens the week", async () => {
  await plan("Soup"); await plan("Pie", "2026-12-25");
  expect(await fire()).toEqual({ sent: true });
  expect(mini.told).toEqual([{ text: "Tonight: Soup", action: "Open", view: { viewId: "main", params: { tab: "week" } }, deliver: true }]);
  at(24, 9, 1); expect(await fire()).toEqual({ sent: false });
  at(25, 2); expect(await fire()).toEqual({ sent: false }); // caught up in the small hours: it waits for its own time
  at(25, 9); expect(await said()).toEqual(["Tonight: Soup", "Tonight: Pie"]);
  at(26, 9); expect(await fire()).toEqual({ sent: false });
});
it("says nothing while it is off, and answers nobody but Cookbook", async () => {
  await plan("Soup");
  expect(await fire({})).toEqual({ sent: false });
  for (const actor of [{ kind: "user" as const }, { kind: "app" as const, appId: "dev.mini.agent" }]) await expect(fire(undefined, { actor })).rejects.toThrow("Only the reminder itself does this");
  expect(mini.told).toEqual([]);
});

describe("of the shared dinners", () => {
  const put = (id: string, value: object, by = "u1", day = TODAY) => host.kv.set(`${AT}/e/${id}`, { value, seq: 1, by, at: Date.parse(`${day}T08:00:00`) });
  const dinner = (id: string, name: string, more = {}, day = TODAY) => put(`d:${id}`, { date: TODAY, at: 1, name, ...more }, "u1", day);
  const cooks = (id: string, who: string, name: string) => put(`c:${id}:${who}`, { name }, who);
  beforeEach(() => { host.kv.set("me:w:acc/org/ws", { v: 1, id: "u2", on: "2026-12-20", in: "Studio" }); host.kv.set(`${AT}/meta`, { head: 1 }); });

  it("says when I cook, alone or with someone, and opens that dinner", async () => {
    dinner("one", "Dal", { serves: 4 }); put("r:one", { name: "Dal", serves: 4, ingredients: ["lentils"], steps: [] }); cooks("one", "u2", "Ben");
    expect(await said()).toEqual(["You cook tonight: Dal"]);
    expect(opens()).toEqual({ shared: "dinner:one" });
    cooks("one", "u1", "Asha"); at(25, 9); dinner("one", "Dal", { date: "2026-12-25" });
    expect((await said())[1]).toBe("You and Asha cook tonight: Dal");
  });
  it("puts what I cook first, then my own week, and does not ask me to cook another as well", async () => {
    dinner("one", "Dal"); cooks("one", "u2", "Ben"); dinner("two", "Rice"); cooks("two", "u2", "Ben"); dinner("free", "Salad"); await plan("Soup");
    expect(await said()).toEqual(["You cook tonight: Dal and Rice. In your own week: Soup"]);
    expect(opens()).toEqual({ shared: "dinners" });
  });
  it("says what I bring, beside what I cook, and opens that dinner", async () => {
    dinner("one", "Dal", { serves: 4 }); put("r:one", { name: "Dal", serves: 4, ingredients: ["lentils"], steps: [] }); cooks("one", "u1", "Asha");
    put("b:one:u2", { name: "Ben", date: TODAY, what: "salad" }, "u2"); put("b:one:u1", { name: "Asha", date: TODAY, what: "bread" }); await plan("Soup");
    expect(await said()).toEqual(["You bring salad to Dal tonight. In your own week: Soup"]);
    expect(opens()).toEqual({ shared: "dinner:one" });
    cooks("one", "u2", "Ben"); at(25, 9); dinner("one", "Dal", { date: "2026-12-25" }); put("b:one:u2", { name: "Ben", date: "2026-12-25", what: "salad" }, "u2");
    expect((await said())[1]).toBe("You and Asha cook tonight: Dal. You bring salad to Dal");
  });
  it("says when it is ready to whoever brings something, once a cook said so", async () => {
    dinner("one", "Dal"); put("c:one:u1", { name: "Asha", ready: "19:30" }); put("b:one:u2", { name: "Ben", date: TODAY, what: "salad" }, "u2");
    expect((await said())[0]).toMatch(/^You bring salad to Dal tonight\. It is ready about 7:30\sPM$/);
  });
  it("says when nobody cooks yet, and from which day it knows", async () => {
    dinner("one", "Dal");
    expect(await said()).toEqual(["Nobody cooks tonight yet: Dal"]);
    dinner("one", "Dal", { date: "2026-12-25" }); at(25, 9);
    expect((await said())[1]).toBe("Nobody cooks tonight yet, as of yesterday: Dal");
    expect(opens(1)).toEqual({ shared: "dinners" });
  });
  it("does not ask someone who may only look to cook", async () => {
    host.kv.set("me:w:acc/org/ws", { v: 1, id: "u2", on: TODAY, in: "Studio", looks: true }); dinner("one", "Dal");
    expect(await said()).toEqual([]);
    await plan("Soup"); expect(await said()).toEqual(["Tonight: Soup"]);
  });
  it("leaves out what someone else cooks, a day out, one I am not in for, other days, and a place I left", async () => {
    dinner("one", "Dal"); cooks("one", "u1", "Asha"); dinner("two", "Eating out"); dinner("three", "Pie"); put("e:three:u2", { name: "Ben", date: TODAY, in: false }, "u2"); dinner("four", "Rice", { date: "2026-12-25" });
    expect(await said()).toEqual([]);
    cooks("three", "u2", "Ben"); host.kv.set(`${AT}/access-removed`, true);
    expect(await said()).toEqual([]);
  });
  it("counts the rest when there are many, and stays short", async () => {
    for (const n of [1, 2, 3, 4]) { dinner(`d${n}`, `Dish ${n}`, { at: n }); cooks(`d${n}`, "u2", "Ben"); }
    expect(await said()).toEqual(["You cook tonight: Dish 1, Dish 2 and 2 more"]);
  });
});

describe("its place in the schedule", () => {
  const keep = (s: Record<string, unknown>) => keepReminder(host.ctx.cap, readReminder(s));
  it("is set when it is turned on, moved with the time, and taken away", async () => {
    await keep({ remind: true, remindAt: "07:30" }); await keep({ remind: true, remindAt: "07:30" });
    expect(mini.entries.get("morning")).toMatchObject({ action: "cookbook.remind.v1", spec: { at: "07:30" } }); expect(mini.sets).toBe(1);
    await keep({ remind: true, remindAt: "08:00" }); expect(mini.entries.get("morning")?.spec.at).toBe("08:00");
    await keep({ remind: false, remindAt: "08:00" }); await keep({}); expect(mini.entries.size).toBe(0);
  });
  it("reads a time that is none as nine o'clock", () => { expect([undefined, "9", "25:00"].map((remindAt) => readReminder({ remind: true, remindAt }).at)).toEqual(Array(3).fill("09:00")); });
  it("rings at its time on the very day the clocks change", async () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      await plan("Soup", "2027-03-14"); await plan("Pie", "2027-11-07");
      const seen: string[] = [], ring = async () => { if ((await fire()).sent) seen.push(`${new Date().getDate()} at ${new Date().getHours()}`); };
      for (const [y, m, d] of [[2027, 2, 13], [2027, 10, 6]] as const) {
        host.clock.set(new Date(y, m, d, 9)); await ring(); // the Saturday before
        for (let i = 0; i < 2 && new Date().getDate() <= d + 1; i++) {
          // When the host rings next, by the fixed distance it was given.
          const now = Date.now(), off = (mini.entries.get("morning")?.tzOffsetMinutes ?? 0) * 60_000, first = Math.floor((now + off) / 86_400_000) * 86_400_000 + 9 * 3_600_000 - off;
          host.clock.set(new Date(first > now ? first : first + 86_400_000));
          if (new Date().getDate() <= d + 1) await ring();
        }
      }
      expect(seen).toEqual(["14 at 9", "7 at 9"]);
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });
});
