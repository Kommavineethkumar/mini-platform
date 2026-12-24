// When the events on Board's tasks are (schedule.task.events.v1): which date is given, that a team's answer never
// tells of an Only me event, not even that there is one, and who may ask. The worker runs over the storage the rooms write.
import { collabScopeKey } from "@mini/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_EVENTS, askedIds, lastChange, taskEvents } from "../src/taskEvents";
import type { ScheduleEvent } from "../src/model";
import worker from "../src/worker";

/** February 2024: the 5th is a Monday. */
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const NOW = at(7, 9, 5);
const me = { id: "u1", name: "Rico" };
const event = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "Design review", kind: "review", start: at(8, 14), end: at(8, 15), host: me, attendees: [], ...o });
const when = (o: Partial<ScheduleEvent>, now = NOW) => taskEvents(["e"], () => ({ value: event(o), seq: 1 }), now)[0];

describe("the date that is given", () => {
  it("is an event's own, whether it is ahead, on now or over", () => {
    const own = { id: "e", title: "Design review", start: "2024-02-08T14:00", end: "2024-02-08T15:00", repeats: false };
    for (const now of [NOW, at(8, 14, 30), at(20, 9)]) expect(when({}, now)).toEqual(own);
  });
  it("is, for a series, the one that is on, else the next that was not deleted, else the last", () => {
    const daily = { start: at(5, 9), end: at(5, 10), repeat: "daily" as const, count: 6, skipped: ["2024-02-08"] };
    expect(when(daily)).toMatchObject({ start: "2024-02-07T09:00", end: "2024-02-07T10:00", repeats: true });
    expect(when(daily, at(7, 10))).toMatchObject({ start: "2024-02-09T09:00" });
    expect(when(daily, at(25, 9))).toMatchObject({ start: "2024-02-10T09:00", end: "2024-02-10T10:00" });
  });
  it("is none for what is not an event, was deleted, or has no date left", () => {
    const gone = { id: "e", gone: true };
    for (const r of [undefined, null, { tomb: true, seq: 3, at: 5 }, { value: { title: "x" } }, { value: event({ repeat: "daily", count: 1, skipped: ["2024-02-08"] }) }]) expect(taskEvents(["e"], () => r, NOW)).toEqual([gone]);
  });
  it("says the title on one line", () => { expect(when({ title: " Design\n\u202ereview " })).toMatchObject({ title: "Design review" }); });
});

it("reads at most fifty ids, each once, and nothing that is not one", () => {
  expect(askedIds({ ids: Array.from({ length: 80 }, (_, i) => `e${i}`) })).toHaveLength(MAX_EVENTS);
  expect(askedIds({ ids: ["a", "a", "", 4, null, "x".repeat(257), "b"] })).toEqual(["a", "b"]);
  for (const bad of [undefined, null, {}, { ids: "a" }]) expect(askedIds(bad)).toEqual([]);
  expect(lastChange([{ at: 5 }, null, { at: "9" }, { tomb: true, at: 7 }])).toBe(7);
});

describe("in the worker", () => {
  const TEAM_AT = { account: "acc", org: "org", workspace: "ws1" }, OWN_AT = { workspace: "local:me" };
  const room = (projectId?: string) => `collab/v1/t/${collabScopeKey(projectId ? "project" : "workspace", { account: "acc", orgId: "org", workspaceId: "ws1", ...(projectId ? { projectId } : {}) })}/schedule/e`;
  const TEAM = room(), MINE = "collab/v1/p/schedule-private/e", OWN = "collab/v1/p/schedule/e";
  const BOARD = { kind: "app", appId: "dev.mini.teamboard" };
  const saved = (o: Partial<ScheduleEvent>, changed = 1000) => ({ value: event(o), seq: 1, at: changed });
  const asked: string[] = [];
  const run = (kv: Record<string, unknown>, ids: unknown, o: { actor?: unknown; context?: unknown; task?: string } = {}) => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    asked.length = 0;
    const cap = async (_c: string, op: string, a: { prefix?: string; keys?: string[] }) => {
      asked.push(...(a.keys ?? []));
      const under = Object.keys(kv).filter((k) => k.startsWith(a.prefix ?? ""));
      return op === "list" ? { keys: under } : op === "getMany" ? { values: Object.fromEntries((a.keys ?? []).filter((k) => k in kv).map((k) => [k, kv[k]])) } : { entries: under.map((key) => ({ key, value: kv[key] })) };
    };
    return worker["schedule.task.events.v1"]({ ids } as never, { context: o.context ?? TEAM_AT, settings: {}, actor: o.actor ?? BOARD, cap, log: () => {}, ...(o.task ? { task: o.task } : {}) } as never);
  };
  afterEach(() => { vi.restoreAllMocks(); });

  it("answers from the team's schedule, and an Only me event exactly like one that never was", async () => {
    const kv = { [`${TEAM}/a`]: saved({ notes: "secret agenda", link: "https://meet.test/x", attendees: [{ id: "u2", name: "Asha" }] }), [`${MINE}/p`]: saved({ title: "Therapy" }, 9000) };
    const out = await run(kv, ["a", "p", "never"]);
    expect(out).toEqual({ asOf: 1000, events: [
      { id: "a", title: "Design review", start: "2024-02-08T14:00", end: "2024-02-08T15:00", repeats: false }, { id: "p", gone: true }, { id: "never", gone: true },
    ] });
    expect(JSON.stringify(out)).not.toMatch(/Therapy|secret|meet\.test|Asha|Rico/);
    // The Only me room is not even looked in.
    expect(asked.filter((k) => k.startsWith(MINE))).toEqual([]);
    expect(await run(kv, ["p"], { actor: { kind: "user" } })).toEqual({ asOf: 1000, events: [{ id: "p", gone: true }] });
  });

  it("reads the schedule of the project the window is in, and no other", async () => {
    const kv = { [`${TEAM}/a`]: saved({}), [`${room("p1")}/b`]: saved({ title: "Kickoff" }) };
    const out = await run(kv, ["a", "b"], { context: { ...TEAM_AT, project: "p1" } });
    expect(out.events).toEqual([{ id: "a", gone: true }, expect.objectContaining({ id: "b", title: "Kickoff" })]);
  });

  it("says how far this device's copy goes: up to its last change, deleted events too, and nowhere without one", async () => {
    expect(await run({ [`${TEAM}/a`]: saved({}), [`${TEAM}/x`]: { tomb: true, seq: 9, at: 4000 } }, ["x"])).toEqual({ asOf: 4000, events: [{ id: "x", gone: true }] });
    expect(await run({}, ["a"])).toEqual({ asOf: 0, events: [{ id: "a", gone: true }] });
  });

  it("answers for every event of a personal workspace, but not for what is Only me beside a team", async () => {
    const out = await run({ [`${OWN}/a`]: saved({ title: "Dentist" }), [`${MINE}/p`]: saved({ title: "Therapy" }) }, ["a", "p"], { context: OWN_AT });
    expect(out).toEqual({ asOf: NOW, events: [expect.objectContaining({ id: "a", title: "Dentist" }), { id: "p", gone: true }] });
  });

  it("refuses every other app, an agent, and an assistant working for the person", async () => {
    const kv = { [`${TEAM}/a`]: saved({}) };
    for (const [actor, task] of [[{ kind: "app", appId: "dev.mini.notes" }], [{ kind: "app", appId: "dev.mini.dashboard" }], [{ kind: "agent" }], [{ kind: "external" }], [undefined], [{ kind: "user" }, "run_1"], [BOARD, "run_1"]] as const) {
      await expect(run(kv, ["a"], { actor: actor ?? {}, ...(task ? { task } : {}) })).rejects.toMatchObject({ code: "forbidden" });
      expect(asked).toEqual([]);
    }
  });
});
