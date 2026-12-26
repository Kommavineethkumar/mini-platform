// The day with its titles (schedule.day.v1) reaches the Dashboard's own card and nothing else. A tile's action can be chosen by an
// assistant (dashboard.widget.add.v1), and what tiles show is handed to whoever calls dashboard.widgets.read.v1: a tile that could
// read the day would carry the titles of Only me events to them.
import { beforeEach, expect, it, vi } from "vitest";

const calls: { action: string; input: unknown }[] = [];
let here: { id: string; sideEffect: string }[] = [];
let lists = 0;
const listed = () => { lists++; return { actions: here }; };
vi.mock("@mini/sdk", async (orig) => {
  const answer = async (action: string, input: unknown) => { calls.push({ action, input }); return { status: "ok", output: { events: [{ title: "Dentist" }] } }; };
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: { hostUrl: "http://host", request: async (_m: string, path: string) => (path.startsWith("/api/v1/actions") ? listed() : {}), invoke: answer, call: async (a: string, i: unknown) => (await answer(a, i)).output } };
});
const { mini } = await import("@mini/sdk");
const { askAgain } = await import("@mini/kit");
const { createHost } = await import("../src/host");
const { Store } = await import("../src/store");
const host = () => createHost({ token: () => "t", hostUrl: () => "http://host" } as never);
const DAY = "schedule.day.v1";

beforeEach(() => { calls.length = 0; lists = 0; askAgain(mini); here = [{ id: DAY, sideEffect: "none" }, { id: "schedule.events.list.v1", sideEffect: "none" }]; });

it("only its own read asks for the day; a widget's read, a pinned button and the list of actions do not know it", async () => {
  const h = host();
  await expect(h.invokeRead(DAY, {})).rejects.toMatchObject({ code: "forbidden" });
  await expect(h.invokePerson(DAY, {})).rejects.toMatchObject({ code: "forbidden" });
  expect(calls).toEqual([]);
  expect((await h.actions()).map((a) => a.id)).toEqual(["schedule.events.list.v1"]);
  expect(await h.readDay?.({ from: "2026-01-15" })).toEqual({ events: [{ title: "Dentist" }] });
  expect(calls).toEqual([{ action: DAY, input: { from: "2026-01-15" } }]);
});

it("keeps the person's working hours to its own card in the same way", async () => {
  const HOURS = "schedule.hours.read.v1", h = host();
  here = [{ id: HOURS, sideEffect: "none" }];
  await expect(h.invokeRead(HOURS, {})).rejects.toMatchObject({ code: "forbidden" });
  await expect(h.invokePerson(HOURS, {})).rejects.toMatchObject({ code: "forbidden" });
  expect(await h.actions()).toEqual([]);
  expect(calls).toEqual([]);
  await h.readHours?.({ from: "2026-01-15" });
  expect(calls).toEqual([{ action: HOURS, input: { from: "2026-01-15" } }]);
  here = []; askAgain(mini);
  expect(await h.readHours?.({})).toBeNull();
});

it("and the time set aside for tasks, which carries their names", async () => {
  const BLOCKS = "schedule.blocks.list.v1", h = host();
  here = [{ id: BLOCKS, sideEffect: "none" }];
  await expect(h.invokeRead(BLOCKS, {})).rejects.toMatchObject({ code: "forbidden" });
  await expect(h.invokePerson(BLOCKS, {})).rejects.toMatchObject({ code: "forbidden" });
  expect(await h.actions()).toEqual([]);
  expect(calls).toEqual([]);
  await h.readBlocks?.({ from: "2026-01-15" });
  expect(calls).toEqual([{ action: BLOCKS, input: { from: "2026-01-15" } }]);
  here = []; askAgain(mini);
  expect(await h.readBlocks?.({})).toBeNull();
});

it("and what came of the person's meetings", async () => {
  const OUTCOMES = "schedule.meetings.outcomes.v1", h = host();
  here = [{ id: OUTCOMES, sideEffect: "none" }];
  await expect(h.invokeRead(OUTCOMES, {})).rejects.toMatchObject({ code: "forbidden" });
  await expect(h.invokePerson(OUTCOMES, {})).rejects.toMatchObject({ code: "forbidden" });
  expect(await h.actions()).toEqual([]);
  expect(calls).toEqual([]);
  await h.readOutcomes?.({ from: "2026-01-12", to: "2026-01-18" });
  expect(calls).toEqual([{ action: OUTCOMES, input: { from: "2026-01-12", to: "2026-01-18" } }]);
  here = []; askAgain(mini);
  expect(await h.readOutcomes?.({})).toBeNull();
});

it("does not ask a Schedule that has no such action", async () => {
  here = [{ id: "schedule.events.list.v1", sideEffect: "none" }];
  expect(await host().readDay?.({})).toBeNull();
  expect(calls).toEqual([]);
});

it("a widget an assistant queued for the day shows a refusal and no title", async () => {
  const mem = new Map<string, unknown>([["dashboard.v1", { v: 1, items: [{ id: "i1", ref: { t: "custom", id: "c1" }, size: "m" }], customs: { c1: { id: "c1", title: "My day", source: { action: DAY }, template: "list", map: { items: "events", item: { title: "title" } }, refreshSec: 0 } }, edited: true, seeded: [] }]]);
  const store = new Store({ host: host(), kv: { get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: unknown) => { mem.set(k, v); } }, saveDelayMs: 0 } as never);
  await store.load();
  store.refresh("i1");
  await vi.waitFor(() => expect(store.state("i1").value.status).toBe("error"));
  expect(store.state("i1").value.data).toBeUndefined();
  expect(calls.some((c) => c.action === DAY)).toBe(false);
  store.dispose();
});

it("lists what the apps can do once for a card that asks for several of these, and again later", async () => {
  here = ["schedule.day.v1", "schedule.hours.read.v1", "schedule.blocks.list.v1"].map((id) => ({ id, sideEffect: "none" }));
  const h = host();
  await Promise.all([h.readDay?.({}), h.readHours?.({}), h.readBlocks?.({})]);
  expect(calls).toHaveLength(3);
  expect(lists).toBe(1);
  askAgain(mini);
  await h.readDay?.({});
  expect(lists).toBe(2);
});
