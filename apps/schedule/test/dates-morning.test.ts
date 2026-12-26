// "A note in the morning" (datesMorning.ts): what it says, when it goes out, and the one entry it keeps in Mini's schedule.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MORNING_KEY, keepMorning, morningText, readMorning } from "../src/datesMorning";
import worker from "../src/worker";

const TODAY = "2024-02-05", TOMORROW = "2024-02-06";
const d = (title: string, day = TODAY, more: object = {}) => ({ app: "a", appName: "A", id: title, title, day, open: { view: "main" }, ...more });
const say = (...dates: ReturnType<typeof d>[]) => morningText({ dates }, TODAY, TOMORROW);

it("names a few and counts the rest, by time, and a trip the day before it starts", () => {
  expect(say()).toBeNull();
  expect(say(d("Rent"))).toBe("Today: Rent.");
  expect(say(d("LH 1862", TODAY, { time: "09:40" }), d("Rent"))).toBe("Today: Rent and LH 1862.");
  expect(say(...["A", "B", "C", "D"].map((t) => d(t)))).toBe("Today: A, B, C and D.");
  expect(say(...["A", "B", "C", "D", "E"].map((t) => d(t)))).toBe("Today: A, B, C and 2 more.");
  expect(say(d("Tuscany", TOMORROW, { until: "2024-02-09" }), d("Water the plants", TOMORROW))).toBe("Tomorrow: Tuscany.");
  // On its way already: no news.
  expect(say(d("Tuscany", "2024-02-03", { until: "2024-02-09" }))).toBeNull();
  expect(say(d("x".repeat(120)))).toHaveLength("Today: .".length + 48);
});

it("reads only a choice it knows", () => {
  expect([readMorning(null), readMorning({ on: "yes", at: "25:00" }), readMorning({ on: true, at: "07:15" })]).toEqual([{ on: false, at: "08:30" }, { on: false, at: "08:30" }, { on: true, at: "07:15" }]);
});

it("keeps one entry, set again only when it is not right", async () => {
  const tz = 0 - new Date().getTimezoneOffset(), entry = (more: object = {}) => ({ id: "dates-morning", enabled: true, tzOffsetMinutes: tz, spec: { at: "08:30" }, ...more });
  const ops = async (have: object[], m: { on: boolean; at: string }) => { const cap = vi.fn(async (_c: string, op: string) => (op === "list" ? { schedules: have } : {})); await keepMorning(cap as never, m); return cap.mock.calls.slice(1).map((c) => c[1]); };
  const on = { on: true, at: "08:30" };
  expect([await ops([], on), await ops([entry()], on), await ops([entry({ spec: { at: "07:00" } })], on), await ops([entry({ tzOffsetMinutes: tz + 60 })], on), await ops([entry({ enabled: false })], on)]).toEqual([["set"], [], ["set"], ["set"], ["set"]]);
  expect([await ops([entry()], { ...on, on: false }), await ops([], { ...on, on: false })]).toEqual([["remove"], []]);
});

it("is set for the distance from UTC there will be when it rings next, so it is not an hour late on the day the clocks change", async () => {
  const zone = process.env.TZ;
  process.env.TZ = "America/New_York";
  vi.setSystemTime(Date.parse("2027-03-13T08:30-05:00"));
  try {
    const cap = vi.fn(async (_c: string, op: string, _a?: unknown) => (op === "list" ? { schedules: [] } : {}));
    await keepMorning(cap as never, { on: true, at: "08:30" });
    expect(cap.mock.calls[1]?.[2]).toMatchObject({ daily: "08:30", tzOffsetMinutes: -240 });
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});

const RENT = { id: "b1", title: "Rent", day: TODAY, open: { view: "main" } };
const world = (o: { on?: boolean; lab?: boolean; actor?: object } = {}) => {
  const kv = new Map<string, unknown>([[MORNING_KEY, { on: o.on ?? true, at: "08:30" }], ["schedule:dates-from", ["dev.mini.bills"]]]), done: unknown[][] = [];
  const cap = async (c: string, op: string, args: { key?: string; value?: unknown } = {}) => {
    if (c === "storage.kv") { if (op === "set") kv.set(args.key ?? "", args.value); return { value: kv.get(args.key ?? "") }; }
    if (op === "list") return c === "schedule" ? { schedules: [{ id: "dates-morning", enabled: true, tzOffsetMinutes: 0 - new Date().getTimezoneOffset(), spec: { at: "08:30" } }] } : { actions: [{ id: "bills.dates.list.v1", appId: "dev.mini.bills", appName: "Bills", sideEffect: "none", handler: "worker" }] };
    done.push([c, op, args]); return {};
  };
  const invoke = vi.fn(async () => ({ dates: [RENT] }));
  const ctx = { context: {}, settings: { labsAppDates: o.lab ?? true }, actor: o.actor ?? { kind: "app", appId: "dev.mini.schedule" }, cap, invoke, log: () => {} } as never;
  return { run: async () => worker["schedule.dates.morning.v1"](undefined, ctx), done, invoke, kv };
};
beforeEach(() => { vi.useFakeTimers({ now: new Date(2024, 1, 5, 8, 30, 5), toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

it("sends one note a day, at the time chosen or later", async () => {
  const w = world();
  vi.setSystemTime(new Date(2024, 1, 5, 1, 0));
  expect(await w.run()).toEqual({ sent: false });
  vi.setSystemTime(new Date(2024, 1, 5, 10, 0));
  expect(await w.run()).toEqual({ sent: true });
  expect(w.invoke).toHaveBeenCalledWith("bills.dates.list.v1", { from: TODAY, to: TOMORROW });
  expect(await w.run()).toEqual({ sent: false });
  expect(w.done).toEqual([["notify", "toast", { text: "Today: Rent.", action: "Open", view: { viewId: "main" }, deliver: true }]]);
});

it("is silent and takes its entry away once it is off, or its Labs switch is", async () => {
  for (const o of [{ on: false }, { lab: false }]) {
    const w = world(o);
    expect(await w.run()).toEqual({ sent: false });
    expect(w.done).toEqual([["schedule", "remove", { id: "dates-morning" }]]);
    expect(w.invoke).not.toHaveBeenCalled();
  }
});

it("runs for nobody else", async () => {
  for (const actor of [{ kind: "app", appId: "dev.mini.notes" }, { kind: "agent", appId: "dev.mini.schedule" }, { kind: "user" }]) await expect(world({ actor }).run()).rejects.toMatchObject({ code: "forbidden" });
});
