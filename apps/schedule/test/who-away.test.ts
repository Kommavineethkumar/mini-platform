// Who is away (schedule.away.list.v1): only what a person told everyone themselves, only the days, only to the apps that say it.
import { collabScopeKey } from "@mini/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Person, ScheduleEvent, Stored } from "../src/model";
import { hostIsAway, wholeDaysOf, whoIsAway } from "../src/whoAway";
import worker from "../src/worker";

/** February 2024: the 5th is a Monday. */
const at = (day: number, hour = 0, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const NOW = at(7, 9);
const asha: Person = { id: "u1", name: "Asha Rao" }, ben: Person = { id: "u2", name: "Ben" }, priya: Person = { id: "u3", name: "Priya" };
const event = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "Holiday", kind: "meeting", start: at(12), end: at(15), host: asha, attendees: [], ...o });
let n = 0;
const ev = (o: Partial<ScheduleEvent> = {}, own = false): Stored => ({ id: `e${++n}`, value: event(o), private: own, readOnly: false });
const who = (events: Stored[], input: unknown = {}) => whoIsAway(events, input, NOW).people;

describe("which titles say that their host is away", () => {
  it.each(["Holiday", "Asha away", "Out of office", "OOO, back on Friday", "On leave until Friday", "Annual leave", "Asha and Priya on holiday"])("“%s” does", (t) => expect(hostIsAway(t, asha, [asha, ben, priya])).toBe(true));
  it.each(["Priya on leave", "Ben’s vacation", "Lena's holiday", "Back from holiday", "Half day off", "School holidays", "Holiday?", "No holiday", "Cancelled: day off", "Holiday party", "Launch", "Kick-off"])("“%s” does not", (t) => expect(hostIsAway(t, asha, [asha, ben, priya])).toBe(false));
});

describe("the answer", () => {
  it("is the person, the first and the last day, and never the title", () => {
    const out = who([ev({ title: "Sick leave", notes: "Call the clinic", attendees: [ben] })]);
    expect(out).toEqual([{ id: "u1", name: "Asha Rao", from: "2024-02-12", to: "2024-02-14" }]);
  });
  it("leaves out Only me events, events with hours, and those that somebody else hosts for them", () => {
    expect(who([ev({}, true), ev({ start: at(12, 9), end: at(12, 17) }), ev({ title: "Asha away", host: ben })])).toEqual([]);
  });
  it("joins days that follow each other, keeps others apart, and reads a day off that repeats", () => {
    const out = who([ev(), ev({ title: "Day off", start: at(15), end: at(17) }), ev({ title: "Friday off", host: ben, start: at(9), end: at(10), repeat: "weekly", count: 2 })], { from: "2024-02-09", to: "2024-02-29" });
    expect(out.map((p) => [p.id, p.from, p.to])).toEqual([["u2", "2024-02-09", "2024-02-09"], ["u1", "2024-02-12", "2024-02-16"], ["u2", "2024-02-16", "2024-02-16"]]);
  });
  it("covers 31 days at most, with the whole of a stretch that reaches into them", () => {
    expect(who([ev()], { from: "2024-02-14", to: "2024-02-14" })).toMatchObject([{ from: "2024-02-12", to: "2024-02-14" }]);
    expect(who([ev()], { from: "2024-02-15", to: "2024-02-20" })).toEqual([]);
    expect(who([ev({ start: at(40), end: at(41) })], { to: "2025-01-01" })).toEqual([]);
    expect(who([ev()], { from: "2024-02-20", to: "2024-02-01" })).toEqual([]);
  });
  it("takes a teammate's whole days in another time zone to the day they mean", () => {
    expect(wholeDaysOf({ start: at(12, 5, 30), end: at(15, 5, 30) })).toEqual({ start: at(12), end: at(15) });
    expect(wholeDaysOf({ start: at(11, 18, 30), end: at(12, 18, 30) })).toEqual({ start: at(12), end: at(13) });
    expect(wholeDaysOf({ start: at(12, 9), end: at(12, 21) })).toBeNull();
    expect(wholeDaysOf({ start: at(12, 9), end: at(14, 17) })).toBeNull();
  });
});

describe("in the worker", () => {
  const PLACE = { account: "acc", org: "org", workspace: "ws1" }, IN = { ...PLACE, project: "p1" }, BOARD = { kind: "app", appId: "dev.mini.teamboard" };
  const room = (projectId?: string, workspaceId = "ws1") => `collab/v1/t/${collabScopeKey(projectId ? "project" : "workspace", { account: "acc", orgId: "org", workspaceId, ...(projectId ? { projectId } : {}) })}/schedule/e`;
  const saved = (o: Partial<ScheduleEvent>) => ({ value: event(o), seq: 1, at: 1000 });
  const kv: Record<string, unknown> = {
    [`${room()}/a`]: saved({}), [`${room("p1")}/b`]: saved({ host: ben, title: "Away" }), [`${room("p2")}/c`]: saved({ host: priya }), [`${room(undefined, "ws2")}/d`]: saved({ host: priya }),
    "collab/v1/p/schedule-private/e/m": saved({ host: priya, title: "Therapy leave" }), "collab/v1/p/schedule/e/o": saved({ host: priya }),
  };
  const read: string[] = [];
  const run = (o: { actor?: unknown; context?: unknown; task?: string } = {}) => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    read.length = 0;
    const cap = async (_c: string, op: string, a: { prefix?: string; keys?: string[]; key?: string }) => {
      read.push(op);
      return op === "list" ? { keys: Object.keys(kv).filter((k) => k.startsWith(a.prefix ?? "")) } : op === "getMany" ? { values: Object.fromEntries((a.keys ?? []).map((k) => [k, kv[k]])) } : { value: kv[a.key ?? ""] };
    };
    return worker["schedule.away.list.v1"]({}, { context: o.context ?? IN, settings: {}, actor: o.actor ?? BOARD, cap, log: () => {}, ...(o.task ? { task: o.task } : {}) } as never);
  };
  const ids = async (o = {}) => (await run(o)).people.map((p) => p.id);
  afterEach(() => { vi.restoreAllMocks(); });

  it("reads the schedules everyone sees of the project and its workspace, and no other", async () => {
    expect(await ids()).toEqual(["u1", "u2"]);
    expect(await ids({ context: PLACE, actor: { kind: "user" } })).toEqual(["u1"]);
    expect(await ids({ actor: { kind: "app", appId: "dev.mini.checkin" } })).toEqual(["u1", "u2"]);
    expect(JSON.stringify(await run())).not.toMatch(/Holiday|Away|Therapy/);
  });
  it("knows of nobody in a personal workspace", async () => { expect(await run({ context: { workspace: "local:me" } })).toEqual({ people: [] }); });
  it.each([
    ["another app", { actor: { kind: "app", appId: "dev.mini.people" } }], ["an agent", { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r" } }],
    ["an assistant working through Board", { task: "t" }], ["a guest", { actor: { kind: "external", agentId: "a", name: "Guest" } }],
  ])("is refused to %s, before anything is read", async (_who, o) => {
    await expect(run(o)).rejects.toMatchObject({ code: "forbidden" });
    expect(read).toEqual([]);
  });
});
