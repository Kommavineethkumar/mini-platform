// The day with its titles for Mini's own screens (schedule.day.v1): who gets it, what is in it, and what the setting changes.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { collabScopeKey } from "@mini/types";
import worker from "../src/worker";
import { DAY_APPS, dayFor, mayReadDay, showsTitles, type DayList } from "../src/day";
import { ME_KEY } from "../src/reminders";
import type { Person, ScheduleEvent } from "../src/model";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const rico: Person = { id: "u1", name: "Rico" };
const saved = (o: Partial<ScheduleEvent> = {}) => ({ value: { title: "Standup", kind: "meeting", start: at(5, 10), end: at(5, 10, 30), host: rico, attendees: [], ...o }, seq: 1 });
const team = { account: "acc", org: "org", workspace: "ws1" };
const teamPrefix = `collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" })}/schedule`;
const dentist = saved({ title: "Dentist", start: at(5, 11), end: at(5, 11, 45), notes: "Bring the card", link: "https://meet.example.com/x", attendees: [{ id: "u9", name: "Dana" }] });
const own = { "collab/v1/p/schedule/e/m1": dentist };
const FOCUS = { kind: "app", appId: "dev.mini.focus" };
const TODAY = { from: "2024-02-05", to: "2024-02-05" };

interface Opts { actor?: unknown; task?: string; settings?: Record<string, unknown>; context?: object; kv?: Record<string, unknown>; fail?: unknown }
async function run(o: Opts = {}, input: unknown = TODAY) {
  const kv: Record<string, unknown> = o.kv ?? own;
  let touched = 0;
  const cap = async (_c: string, op: string, args: { prefix?: string; key?: string }) => {
    touched++;
    if (o.fail) throw o.fail;
    return op === "list" ? { keys: Object.keys(kv).filter((k) => k.startsWith(args.prefix ?? "")) } : { value: kv[args.key ?? ""] };
  };
  const logs: unknown[] = [];
  const ctx = { context: o.context ?? { workspace: "local:home" }, settings: o.settings ?? {}, actor: "actor" in o ? o.actor : FOCUS, ...(o.task ? { task: o.task } : {}), cap, invoke: async () => undefined, log: (...a: unknown[]) => { logs.push(a); } } as never;
  const real = Date.now;
  Date.now = () => at(5, 9, 30);
  try {
    const out: DayList | { error: unknown } = await Promise.resolve(worker["schedule.day.v1"](input as never, ctx)).catch((error: unknown) => ({ error }));
    return { out, touched, logs };
  } finally { Date.now = real; }
}

describe("who gets the day", () => {
  it("answers Focus, Capital, the Dashboard and Check-ins, with exactly the title, times, day, kind and whose it is", async () => {
    expect([...DAY_APPS].sort()).toEqual(["dev.mini.capital", "dev.mini.checkin", "dev.mini.dashboard", "dev.mini.focus"]);
    for (const appId of DAY_APPS) {
      const { out, logs } = await run({ actor: { kind: "app", appId } });
      expect(out).toEqual({
        events: [{ title: "Dentist", start: "2024-02-05T11:00", end: "2024-02-05T11:45", day: "2024-02-05", kind: "meeting", mine: true, private: true }],
        from: "2024-02-05", to: "2024-02-05", now: "2024-02-05T09:30", truncated: false,
      });
      expect(logs).toEqual([]);
    }
  });

  it.each([
    ["another app of Mini's", { kind: "app", appId: "dev.mini.notes" }],
    ["the Agent's own app", { kind: "app", appId: "dev.mini.agent" }],
    ["Schedule itself", { kind: "app", appId: "dev.mini.schedule" }],
    ["an app somebody else made", { kind: "app", appId: "com.acme.focus" }],
    ["an app whose id only starts or ends like one of them", { kind: "app", appId: "dev.mini.focus.extra" }],
    ["an app with no id", { kind: "app" }],
    ["an agent", { kind: "agent", appId: "dev.mini.agent", runId: "r1" }],
    ["an agent working through Focus", { kind: "agent", appId: "dev.mini.focus", runId: "r1" }],
    ["a guest", { kind: "external", agentId: "g1", name: "Guest" }],
    ["a guest that says it is Focus", { kind: "external", appId: "dev.mini.focus" }],
    ["a command of the person's", { kind: "user" }],
    ["the system", { kind: "system" }],
    ["nobody", undefined],
  ])("refuses %s before anything is read", async (_who, actor) => {
    const { out, touched } = await run({ actor });
    expect(out).toMatchObject({ error: { code: "forbidden" } });
    expect(touched).toBe(0);
  });

  it("refuses one of its own apps when a task is behind the ask", async () => {
    const { out, touched } = await run({ task: "run_1" });
    expect(out).toMatchObject({ error: { code: "forbidden" } });
    expect(touched).toBe(0);
    expect(mayReadDay(FOCUS, "run_1")).toBe(false);
  });

  it("takes who asks from the host, never from the input", async () => {
    expect((await run({ actor: { kind: "app", appId: "dev.mini.notes" } }, { ...TODAY, app: "dev.mini.focus", actor: FOCUS })).out).toMatchObject({ error: { code: "forbidden" } });
  });
});

describe("what is in it", () => {
  it("never holds notes, links, people, a host or an id", async () => {
    expect(JSON.stringify((await run()).out)).not.toMatch(/Bring the card|meet\.example|Dana|Rico|m1/);
  });

  it("on a team's schedule marks the Only me events, and says whose the others are only when Schedule knows", async () => {
    const kv = { [`${teamPrefix}/e/t1`]: saved(), [`${teamPrefix}/e/t2`]: saved({ title: "Sales sync", start: at(5, 12), end: at(5, 13), host: { id: "u2", name: "Sam" } }), "collab/v1/p/schedule-private/e/m1": dentist };
    const of = async (more = {}) => { const { out } = await run({ context: team, kv: { ...kv, ...more } }); return "events" in out ? out.events.map((e) => [e.title, e.mine, e.private]) : []; };
    expect(await of()).toEqual([["Standup", undefined, undefined], ["Dentist", true, true], ["Sales sync", undefined, undefined]]);
    expect(await of({ [ME_KEY]: ["u1"] })).toEqual([["Standup", true, undefined], ["Dentist", true, true], ["Sales sync", false, undefined]]);
  });

  it("keeps the list action's days and limits", () => {
    const o = { titles: true, incomplete: false };
    const many = Array.from({ length: 120 }, (_, i) => ({ id: `e${i}`, value: saved().value as ScheduleEvent, private: true, readOnly: true }));
    expect(dayFor(many, TODAY, at(5, 9), o)).toMatchObject({ truncated: true });
    expect(dayFor(many, TODAY, at(5, 9), o).events).toHaveLength(40);
    expect(dayFor(many, { ...TODAY, limit: 5000 }, at(5, 9), o).events).toHaveLength(100);
    expect(dayFor(many, { from: "2024-02-05", to: "2024-03-20" }, at(5, 9), o)).toMatchObject({ events: [], problem: "Ask for at most 31 days at a time." });
    expect(dayFor(many, { from: "soon" }, at(5, 9), o).events).toEqual([]);
    expect(dayFor(many, null, at(5, 9), { ...o, incomplete: true })).toMatchObject({ from: "2024-02-05", to: "2024-02-11", incomplete: true });
  });
});

it("says when the team keeps its time free of meetings, as times alone, and nothing when it keeps none", () => {
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone, kept = [{ id: "t", days: [1], from: 540, to: 720, zone, words: "Deep work" }];
  const o = { titles: true, incomplete: false };
  expect(dayFor([], TODAY, at(5, 9), { ...o, kept }).keptFree).toEqual([{ start: "2024-02-05T09:00", end: "2024-02-05T12:00" }]);
  expect(dayFor([], { from: "2024-02-06", to: "2024-02-06" }, at(5, 9), { ...o, kept })).not.toHaveProperty("keptFree");
  expect(dayFor([], TODAY, at(5, 9), o)).not.toHaveProperty("keptFree");
});

describe("the setting", () => {
  it("off gives busy blocks, and Chat's own setting does not turn the titles back on", async () => {
    const { out } = await run({ settings: { titlesInApps: false, chatReadsPrivate: true } });
    expect(out).toMatchObject({ events: [{ title: "A private event", start: "2024-02-05T11:00", end: "2024-02-05T11:45", day: "2024-02-05", busy: true }] });
    expect(JSON.stringify(out)).not.toMatch(/Dentist|"private"/);
  });

  it("does not let Chat or any app read more through the list action", async () => {
    const ctx = { context: { workspace: "local:home" }, settings: { titlesInApps: true }, actor: { kind: "agent" }, cap: async (_c: string, op: string, a: { key: string }) => (op === "list" ? { keys: Object.keys(own) } : { value: (own as Record<string, unknown>)[a.key] }), log: () => {} } as never;
    expect(JSON.stringify(await worker["schedule.events.list.v1"](TODAY, ctx))).not.toContain("Dentist");
  });

  it("is on unless it is turned off, as the manifest says, in one short sentence about where the titles stay", () => {
    expect([{}, undefined, { titlesInApps: true }, { titlesInApps: null }].map(showsTitles)).toEqual([true, true, true, true]);
    expect(showsTitles({ titlesInApps: false })).toBe(false);
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { settings: { key: string; type: string; title: string; description: string; default: unknown }[]; actions: { id: string; sideEffect: string; handler: string; input: { properties: object } }[] };
    const s = manifest.settings.find((x) => x.key === "titlesInApps");
    expect(s).toMatchObject({ type: "boolean", default: true, title: "Show my event titles in Focus, Capital, Check-ins, People and the Dashboard" });
    expect(s?.description).toMatch(/^They stay on this device\./);
    expect(manifest.actions.find((a) => a.id === "schedule.day.v1")).toMatchObject({ sideEffect: "none", handler: "worker", input: { properties: { from: {}, to: {}, limit: {} } } });
  });
});

it("tells Focus alone, and only while Move the rest of the day is on, which events are time set aside", async () => {
  const kv = { ...own,
    "collab/v1/p/schedule/e/b1": saved({ title: "Budget sheet", kind: "build", start: at(5, 14), end: at(5, 15), about: { app: "dev.mini.teamboard", task: "t1", title: "Budget sheet" } }),
    "collab/v1/p/schedule/e/w1": saved({ title: "Weekly", kind: "build", start: at(5, 16), end: at(5, 17), repeat: "weekly", about: { app: "dev.mini.teamboard", task: "t2", title: "Weekly" } }) };
  const marked = async (o: Opts) => (await run({ kv, settings: { labsRestOfDay: true }, ...o })).out;
  const titles = (out: unknown) => (out as DayList).events.filter((e) => e.movable).map((e) => e.title);
  expect(titles(await marked({ actor: FOCUS }))).toEqual(["Budget sheet"]);
  expect(titles(await marked({ actor: FOCUS, settings: {} }))).toEqual([]);
  expect(titles(await marked({ actor: { kind: "app", appId: "dev.mini.capital" } }))).toEqual([]);
  expect(titles(await marked({ actor: FOCUS, settings: { labsRestOfDay: true, titlesInApps: false } }))).toEqual([]);
});

it("while Mini is locked, or when the read fails, gives no event and one plain sentence", async () => {
  const locked = await run({ fail: Object.assign(new Error("sealed: Dentist"), { detail: { reason: "sealed_locked" } }) });
  expect(locked.out).toMatchObject({ events: [], problem: "Mini is locked. Unlock it, then ask again." });
  const failed = await run({ fail: new Error("/Users/me/x") });
  expect(failed.out).toMatchObject({ events: [], problem: "Could not read your schedule. Try again." });
  expect(JSON.stringify([locked, failed].map((r) => r.out))).not.toMatch(/Dentist|Users/);
});
