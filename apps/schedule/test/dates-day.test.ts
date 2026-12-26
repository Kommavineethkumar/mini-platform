// The picked apps' dates for the launcher (schedule.dates.day.v1): who may ask, which apps are asked, and one that is slow.
import { afterEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { WAIT_MS } from "../src/datesDay";
import worker from "../src/worker";

const RANGE = { from: "2024-02-05", to: "2024-02-11" };
const offers = (app: string, name: string) => ({ id: `${app}.dates.list.v1`, appId: `dev.mini.${app}`, appName: name, sideEffect: "none", handler: "worker" });
const TRIP = { id: "t1", title: "Tuscany", day: "2024-02-08", until: "2024-02-10", detail: "Florence", open: { view: "main", params: { trip: "t1" } } };
const RENT = { id: "b1", title: "Rent", day: "2024-02-06", open: { view: "main" }, done: { label: "Mark paid", said: "Marked paid", action: "bills.paid.v1" } };
const run = (o: { settings?: object; picked?: unknown; actor?: unknown; task?: string; input?: unknown; invoke?: (a: string) => Promise<unknown> } = {}) => {
  const invoke = vi.fn(o.invoke ?? (async (a: string) => (a === "trips.dates.list.v1" ? { icon: "map", dates: [TRIP] } : { dates: [RENT] })));
  const cap = async (_c: string, op: string) => (op === "list" ? { actions: [offers("trips", "Trips"), offers("bills", "Bills"), offers("chores", "Chores")] } : { value: "picked" in o ? o.picked : ["dev.mini.trips", "dev.mini.bills"] });
  const ctx = { context: {}, settings: o.settings ?? { labsAppDates: true }, actor: o.actor ?? { kind: "user" }, ...(o.task ? { task: o.task } : {}), cap, invoke, log: () => {} } as never;
  return { invoke, out: Promise.resolve().then(() => worker["schedule.dates.day.v1"]((o.input ?? RANGE) as never, ctx)) };
};
afterEach(() => { vi.useRealTimers(); });

it("asks the picked apps alone, and gives their dates soonest first, with nothing to run", async () => {
  const { out, invoke } = run();
  expect(await out).toEqual({ dates: [{ app: "dev.mini.bills", appName: "Bills", id: "b1", title: "Rent", day: "2024-02-06", open: { view: "main" } }, { app: "dev.mini.trips", appName: "Trips", icon: "map", ...TRIP }] });
  expect(invoke.mock.calls).toEqual([["bills.dates.list.v1", RANGE], ["trips.dates.list.v1", RANGE]]);
});

it("answers only the person", async () => {
  for (const actor of [{ kind: "app", appId: "dev.mini.dashboard" }, { kind: "app", appId: "dev.mini.schedule" }, { kind: "agent", appId: "dev.mini.agent" }, { kind: "external" }]) {
    const { out, invoke } = run({ actor });
    await expect(out).rejects.toMatchObject({ code: "forbidden" });
    expect(invoke).not.toHaveBeenCalled();
  }
  await expect(run({ task: "run_1" }).out).rejects.toMatchObject({ code: "forbidden" });
  expect(manifest.actions.find((a) => a.id === "schedule.dates.day.v1")).toMatchObject({ sideEffect: "none", handler: "worker", input: { required: ["from", "to"] } });
});

it("asks nobody while the switch is off or nothing is picked", async () => {
  for (const o of [{ settings: {} }, { picked: [] }, { picked: undefined }, { picked: "all" }]) {
    const { out, invoke } = run(o);
    expect(await out).toEqual({ dates: [] });
    expect(invoke).not.toHaveBeenCalled();
  }
  await expect(run({ input: { from: "2024-02-06" } }).out).rejects.toThrow("Give from and to");
});

it("names an app that fails or takes too long, and gives the others", async () => {
  vi.useFakeTimers();
  const { out } = run({ picked: ["dev.mini.trips", "dev.mini.bills", "dev.mini.chores"], invoke: (a) => (a === "trips.dates.list.v1" ? new Promise(() => {}) : a === "chores.dates.list.v1" ? Promise.resolve("nonsense") : Promise.resolve({ dates: [RENT] })) });
  await vi.advanceTimersByTimeAsync(WAIT_MS + 1);
  expect(await out).toMatchObject({ dates: [{ title: "Rent" }], silent: ["Chores", "Trips"] });
});

it("picks one app's dates from outside Schedule, for the person alone", async () => {
  let kept: unknown = ["dev.mini.bills"];
  const ask = async (input: unknown, o: { actor?: unknown; on?: boolean } = {}) => worker["schedule.dates.from.v1"](input as never, {
    context: {}, settings: { labsAppDates: o.on !== false }, actor: o.actor ?? { kind: "user" }, invoke: vi.fn(), log: () => {},
    cap: async (_c: string, op: string, a: { value?: unknown }) => { if (op === "set") kept = a.value; return { value: kept }; },
  } as never);
  expect(await ask({ app: "dev.mini.bills" })).toEqual({ on: true });
  // Picked, but the switch is off: nothing shows.
  expect(await ask({ app: "dev.mini.bills" }, { on: false })).toEqual({ on: false });
  expect(await ask({ app: "dev.mini.trips" })).toEqual({ on: false });
  expect(await ask({ app: "dev.mini.trips", show: true })).toEqual({ on: true });
  expect(kept).toEqual(["dev.mini.bills", "dev.mini.trips"]);
  expect(await ask({ app: "dev.mini.trips", show: false })).toEqual({ on: false });
  expect(kept).toEqual(["dev.mini.bills"]);
  await expect(ask({ app: "dev.mini.trips", show: true }, { actor: { kind: "agent", appId: "dev.mini.agent" } })).rejects.toMatchObject({ code: "forbidden" });
  await expect(ask({ show: true })).rejects.toMatchObject({ code: "invalid_input" });
});
