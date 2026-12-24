// "When am I free?" (schedule.time.open.v1): which times are offered to another app, whose events count, and that only times
// leave. The worker runs over the same storage the widget reads.
import { collabScopeKey } from "@mini/types";
import { describe, expect, it } from "vitest";
import type { Person, ScheduleEvent, Stored } from "../src/model";
import { openTimesFor, personKey, readPerson } from "../src/openTime";

/** February 2024: the 5th is a Monday. */
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const me: Person = { id: "u1", name: "Rico" };
const asha: Person = { id: "u2", name: "Asha" };
const event = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "Dentist", kind: "meeting", start: at(5, 10), end: at(5, 11), host: me, attendees: [], ...o });
const stored = (o: Partial<ScheduleEvent>, isPrivate = true): Stored => ({ id: `e${o.start}`, value: event(o), private: isPrivate, readOnly: true });
const times = (events: Stored[], input: unknown, now = at(5, 9, 5), who: Person | null = me) => openTimesFor(events, input, now, who).times.map((t) => t.start);

describe("openTimesFor", () => {
  it("offers the next four, one before noon and one after it each day, on a quarter hour and never before now", () => {
    expect(openTimesFor([], { minutes: 60 }, at(5, 9, 5), me)).toEqual({ now: "2024-02-05T09:05", times: [
      { start: "2024-02-05T09:15", end: "2024-02-05T10:15" }, { start: "2024-02-05T12:00", end: "2024-02-05T13:00" },
      { start: "2024-02-06T08:00", end: "2024-02-06T09:00" }, { start: "2024-02-06T12:00", end: "2024-02-06T13:00" },
    ] });
  });

  it("goes round what is there, keeps to working hours and leaves the weekend out", () => {
    const busy = [stored({ start: at(5, 8), end: at(5, 11, 30) }), stored({ start: at(5, 12), end: at(5, 17, 30) })];
    // Half an hour is left before noon and one before six; an hour fits neither.
    expect(times(busy, { minutes: 30, limit: 2 })).toEqual(["2024-02-05T11:30", "2024-02-05T17:30"]);
    expect(times(busy, { minutes: 60, limit: 1 })).toEqual(["2024-02-06T08:00"]);
    // Friday evening: the next is Monday.
    expect(times([], { minutes: 60, limit: 1 }, at(9, 17, 45))).toEqual(["2024-02-12T08:00"]);
    // Every occurrence of a series counts.
    expect(times([stored({ start: at(5, 8), end: at(5, 18), repeat: "daily", count: 3 })], { minutes: 60, limit: 1 })).toEqual(["2024-02-08T08:00"]);
  });

  it("looks only from and until the days given", () => {
    expect(times([], { minutes: 60, from: "2024-02-07", limit: 1 })).toEqual(["2024-02-07T08:00"]);
    expect(times([], { minutes: 60, until: "2024-02-05" })).toEqual(["2024-02-05T09:15", "2024-02-05T12:00"]);
    expect(times([], { minutes: 60, days: 1 })).toHaveLength(2);
    // A day that has gone by has no time left, and an earlier first day starts today.
    expect(times([], { minutes: 60, until: "2024-02-02" })).toEqual([]);
    expect(times([], { minutes: 60, from: "2024-01-01", limit: 1 })).toEqual(["2024-02-05T09:15"]);
    expect(times([], { minutes: 30, limit: 500 })).toHaveLength(20);
  });

  it("goes by the hours and the weekend an ask names, round the same events", () => {
    const friday = at(9, 12);
    expect(times([], { minutes: 30, after: "18:00", before: "20:00", limit: 2 }, friday)).toEqual(["2024-02-09T18:00", "2024-02-12T18:00"]);
    expect(times([], { minutes: 30, after: "18:00", before: "20:00", weekends: true, limit: 2 }, friday)).toEqual(["2024-02-09T18:00", "2024-02-10T18:00"]);
    expect(times([stored({ start: at(9, 18), end: at(9, 19, 15) })], { minutes: 30, after: "18:00", before: "20:00", limit: 1 }, friday)).toEqual(["2024-02-09T19:15"]);
    expect(times([], { minutes: 30, before: "09:00", limit: 1 }, friday)).toEqual(["2024-02-12T08:00"]);
    for (const wrong of [{ after: "6pm" }, { after: "25:00" }, { before: "10:75" }, { after: "20:00", before: "18:00" }, { after: "18:00" }]) {
      expect(openTimesFor([], { minutes: 30, ...wrong }, friday, me)).toMatchObject({ times: [], problem: expect.stringContaining("HH:mm") });
    }
  });

  it("counts the events a person is on and their Only me events, and nobody else's", () => {
    const team = (o: Partial<ScheduleEvent>) => stored({ start: at(5, 8), end: at(5, 18), ...o }, false);
    const first = (e: Stored, who: Person | null = me) => times([e], { minutes: 60, limit: 1 }, at(5, 9, 5), who)[0];
    expect(first(team({ host: asha }))).toBe("2024-02-05T09:15");
    expect(first(team({ host: asha, attendees: [me] }))).toBe("2024-02-06T08:00");
    // Typed by name on an event, never picked: still them.
    expect(first(team({ host: asha, attendees: [{ id: "name:rico", name: "Rico" }] }))).toBe("2024-02-06T08:00");
    expect(first(stored({ start: at(5, 8), end: at(5, 18), host: asha }))).toBe("2024-02-06T08:00");
    // Who this is on the shared schedule is not known: a busy time is never offered as open.
    expect(first(team({ host: asha }), null)).toBe("2024-02-06T08:00");
  });

  it("answers in plain words when the ask cannot be used", () => {
    for (const minutes of [undefined, "60", 0, 4, 601, 30.5]) expect(openTimesFor([], { minutes }, at(5, 9), me)).toMatchObject({ times: [], problem: expect.stringContaining("whole minutes") });
    expect(openTimesFor([], { minutes: 60, from: "tomorrow" }, at(5, 9), me).problem).toContain("YYYY-MM-DD");
    expect(openTimesFor([], { minutes: 60, from: "2024-02-09", until: "2024-02-07" }, at(5, 9), me).problem).toContain("before the first day");
    expect(openTimesFor([], null, at(5, 9), me).times).toEqual([]);
  });

  it("reads back who the person is, and nothing that is not a person", () => {
    expect(readPerson({ id: "u1", name: "Rico", extra: 1 })).toEqual(me);
    for (const v of [null, "u1", {}, { id: "", name: "x" }, { id: "u1" }]) expect(readPerson(v)).toBeNull();
  });
});

describe("in the worker", () => {
  const context = { account: "acc", org: "org", workspace: "ws1" };
  const scope = collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" });
  const run = async (action: "schedule.time.open.v1" | "schedule.about.list.v1" | "schedule.about.today.v1", kv: Record<string, unknown>, input: unknown, actor: unknown = { kind: "app", appId: "dev.mini.teamboard" }, more = {}) => {
    const cap = async (_c: string, op: string, args: { key?: string; prefix?: string }) =>
      op === "list" ? { keys: Object.keys(kv).filter((k) => k.startsWith(args.prefix ?? "")) } : { value: kv[args.key ?? ""] };
    const ctx = { context, settings: {}, actor, cap, invoke: async () => undefined, log: () => {}, ...more } as never;
    const real = Date.now;
    Date.now = () => at(5, 9, 5);
    try { return await (await import("../src/worker")).default[action](input as never, ctx); } finally { Date.now = real; }
  };
  const saved = (o: Partial<ScheduleEvent>) => ({ value: event(o), seq: 1 });
  const TEAM = `collab/v1/t/${scope}/schedule/e`, MINE = "collab/v1/p/schedule-private/e";
  const about = { app: "dev.mini.teamboard", task: "t1", title: "Write the launch post" };

  it("goes by who the person is on this shared schedule, and lets out times only", async () => {
    const kv = {
      [`${TEAM}/a`]: saved({ title: "Salary talk", host: asha, start: at(5, 8), end: at(5, 18) }),
      [`${TEAM}/b`]: saved({ title: "Team lunch", host: asha, attendees: [me], start: at(5, 12), end: at(5, 13) }),
      [`${MINE}/c`]: saved({ title: "Therapy", start: at(5, 9), end: at(5, 11) }),
      [personKey(scope)]: me,
    };
    const out = await run("schedule.time.open.v1", kv, { minutes: 60, limit: 2 });
    expect(out).toEqual({ now: "2024-02-05T09:05", times: [{ start: "2024-02-05T11:00", end: "2024-02-05T12:00" }, { start: "2024-02-05T13:00", end: "2024-02-05T14:00" }] });
    expect(JSON.stringify(out)).not.toMatch(/Salary|lunch|Therapy|Asha|Rico/);
    // Before Schedule has said who they are there, every event of the team counts.
    const { [personKey(scope)]: _gone, ...unknown } = kv;
    expect((await run("schedule.time.open.v1", unknown, { minutes: 60, limit: 1 }) as { times: { start: string }[] }).times[0]?.start).toBe("2024-02-06T08:00");
  });

  it("says when a task is planned to its own app and the person, and to nobody else", async () => {
    const kv = {
      [`${MINE}/p1`]: saved({ start: at(6, 14), end: at(6, 15), about }),
      [`${MINE}/p2`]: saved({ start: at(5, 8), end: at(5, 9), about }),
      [`${MINE}/p3`]: saved({ start: at(6, 9), end: at(6, 10), about: { ...about, task: "t2" } }),
      [`${MINE}/p4`]: { tomb: true, seq: 4 },
      // A teammate cannot put a planned time on this person's task.
      [`${TEAM}/x`]: saved({ start: at(7, 9), end: at(7, 10), host: asha, about }),
    };
    const ask = { app: "dev.mini.teamboard", tasks: ["t1"] };
    const mine = { events: [{ task: "t1", eventId: "p1", start: "2024-02-06T14:00", end: "2024-02-06T15:00" }] };
    expect(await run("schedule.about.list.v1", kv, ask)).toEqual(mine);
    expect(await run("schedule.about.list.v1", kv, ask, { kind: "user" })).toEqual(mine);
    // "Time for your dates" (Labs) is on, with the dates it needs: the app may offer to set time aside.
    expect(await run("schedule.about.list.v1", kv, ask, undefined, { settings: { labsDateTime: true } })).toEqual(mine);
    expect(await run("schedule.about.list.v1", kv, ask, undefined, { settings: { labsDateTime: true, labsAppDates: true } })).toEqual({ ...mine, dates: true });
    for (const [actor, more] of [[{ kind: "app", appId: "dev.mini.notes" }], [{ kind: "agent" }], [{ kind: "external" }], [{ kind: "user" }, { task: "run_1" }]] as const) {
      await expect(run("schedule.about.list.v1", kv, ask, actor, more)).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(await run("schedule.about.list.v1", kv, { app: "dev.mini.teamboard" })).toEqual({ events: [] });
  });

  it("tells the Dashboard which Board tasks had a time today that is over: ids and times, no titles", async () => {
    const kv = {
      [`${MINE}/p1`]: saved({ start: at(5, 8), end: at(5, 9), about }),
      [`${MINE}/p2`]: saved({ title: "Therapy", start: at(5, 8), end: at(5, 9) }),
      [`${TEAM}/p3`]: saved({ start: at(5, 8), end: at(5, 9), about: { ...about, task: "t9" } }),
    };
    const dashboard = { kind: "app", appId: "dev.mini.dashboard" };
    expect(await run("schedule.about.today.v1", kv, {}, dashboard)).toEqual({ tasks: [{ task: "t1", start: "2024-02-05T08:00", end: "2024-02-05T09:00" }] });
    for (const [actor, more] of [[{ kind: "app", appId: "dev.mini.teamboard" }], [{ kind: "agent" }], [dashboard, { task: "run_1" }]] as const) {
      await expect(run("schedule.about.today.v1", kv, {}, actor, more)).rejects.toMatchObject({ code: "forbidden" });
    }
  });
});
