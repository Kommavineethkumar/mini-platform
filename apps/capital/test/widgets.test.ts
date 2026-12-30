// "Next hour" and "This week" (src/widgets.ts), the tick that closes an hour from a widget and takes it back, and their manifest rows.
import { readFileSync } from "node:fs";
import { checkWidgetData } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import type { WidgetData } from "@mini/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Row } from "../src/core";
import { projectChoices, projectWidget } from "../src/projectWidget";
import { focusTimer } from "../src/work/focusBlock";
import { readTimer } from "../src/work/workModel";
import { nextHourWidget, nextStart, weekWidget } from "../src/widgets";
import worker from "../src/worker";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect: string }[]; widgets: { id: string; title: string; preview: WidgetData }[] };
const NOW = new Date(2026, 11, 24, 14, 20).getTime(), DAY = "2026-12-24";
const hour = (id: string, startTime: string, over: Partial<Row> = {}): Row => ({ id, date: DAY, startTime, intention: `Do ${id}`, category: "Artifact Creation", workMode: "human", status: "planned", ...over });
const item = (id: string, minutes: number, over: Partial<Row> = {}): Row => ({ id, title: `Item ${id}`, category: "Learning", energy: "Low", minutes, status: "open", ...over });
const buttons = (w: WidgetData) => [...(w.actions ?? []), ...(w.items ?? []).flatMap((i) => i.action ?? []), ...(w.add ? [w.add] : [])];
const sound = (w: WidgetData) => {
  expect(checkWidgetData(w)).toBeNull();
  expect(w.private).toBe(true);
  expect(w.glance?.text?.length ?? 0).toBeLessThanOrEqual(24);
  for (const b of buttons(w)) expect(manifest.actions.find((a) => a.id === b.id)?.sideEffect).toBe("local");
};

it("asks Mini only whether Focus is there, never for every app's actions, each time it is drawn", async () => {
  const asked: unknown[] = [];
  const ctx = { cap: async (_c: string, op: string, args: unknown) => { asked.push([op, args]); return { actions: [] }; }, invoke: async () => { throw new Error("Focus is not here"); } };
  expect(await focusTimer(ctx as unknown as WorkerCtx)).toBeNull();
  expect(asked).toEqual([["list", { ids: ["focus.session.status.v1"] }]]);
});

describe("Next hour", () => {
  it("leads with the hour running now, then what is next, then the ones still to close", () => {
    const w = nextHourWidget([hour("later", "16:00"), hour("live", "14:00"), hour("early", "09:00"), hour("closed", "10:00", { status: "completed" }), hour("old", "09:00", { date: "2026-12-23" })], [item("b", 15)], NOW);
    sound(w);
    expect(w.items?.map((i) => [i.id, i.subtitle, i.action?.icon])).toEqual([["live", "Now", "check"], ["later", undefined, undefined], ["early", "Not closed", "check"]]);
    // Times go as they are, for Mini to write on the reader's own clock.
    expect([w.items?.[1]?.endsAt, w.items?.[1]?.badge, w.items?.[2]?.time]).toEqual([NOW + 100 * 60_000, "1 h 40 min", NOW - 320 * 60_000]);
    expect([w.value, w.subtitle, w.glance?.text]).toEqual([40, "min left", "40 min left"]);
    // Mini counts down by itself: to the end of this hour, or to the start of the next one when none is on.
    expect(w.endsAt).toBe(NOW + 40 * 60_000);
    expect(nextHourWidget([hour("later", "16:00")], [], NOW).endsAt).toBe(NOW + 100 * 60_000);
    expect(nextHourWidget([], [], NOW)).not.toHaveProperty("endsAt");
    expect(w.items?.[0]?.open).toEqual({ app: "dev.mini.capital", view: "main", params: { closeHourId: "live" } });
    expect(w.items?.[1]?.open).toMatchObject({ params: { hourId: "later" } });
    expect(w.footer?.open).toMatchObject({ params: { section: "Today" } });
    expect(w.add).toMatchObject({ id: "capital.hour.plan.v1", field: "intention", input: { date: DAY, startTime: "15:00", category: "Artifact Creation", workMode: "human" }, done: "Planned for after this hour" });
  });

  it("with nothing on the plan, offers what fits from the backlog, or says so and takes a line", () => {
    const w = nextHourWidget([], [item("long", 90), item("a", 30), item("gone", 10, { status: "completed" })], NOW);
    sound(w);
    expect(w.items?.map((i) => [i.title, i.subtitle, i.action?.label])).toEqual([["Item a", "From your backlog · 30 min", "Plan it"]]);
    expect(w.items?.[0]?.action?.input).toEqual({ date: DAY, startTime: "14:20", intention: "Item a", category: "Learning", workMode: "human", once: true });
    expect(w.items?.[0]?.action?.done).not.toContain("Item a");
    expect(w.items?.[0]?.open).toMatchObject({ params: { backlogId: "a" } });
    const none = nextHourWidget([], [], NOW);
    sound(none);
    expect(none).toMatchObject({ kind: "empty", empty: { text: "Nothing is planned. Say what the next hour is for." }, glance: { text: "Nothing planned" } });
    const past = [1, 2, 3].map((n) => hour(`p${n}`, "09:00", { status: "completed", category: "Learning" }));
    const doneDay = nextHourWidget(past, [], NOW);
    sound(doneDay);
    expect([doneDay.empty?.text, doneDay.glance?.text]).toEqual(["Today's plan is done: 3 hours closed.", "3 hours closed"]);
    expect(nextHourWidget(past.map((h) => ({ ...h, date: "2026-12-23" })), [], NOW).empty?.text).toContain("hour of learning");
    // One still to close is not a day that is done.
    expect(nextHourWidget([...past, hour("open", "08:00")], [], NOW).glance?.text).toBe("1 to close");
  });

  it("plans no hour that would start tomorrow", () => {
    const late = new Date(2026, 11, 24, 23, 30).getTime();
    expect(nextStart(new Date(2026, 11, 24, 23, 0).getTime(), late)).toBeNull();
    expect(nextHourWidget([hour("live", "23:00")], [], late).add).toBeUndefined();
  });
});

describe("This week", () => {
  it("draws the hours closed on each of the last seven days and says how many were worth it", () => {
    const w = weekWidget([hour("a", "09:00", { status: "completed", score: 5 }), hour("b", "10:00", { status: "completed", date: "2026-12-22", score: 2 }), hour("c", "11:00")], NOW);
    sound(w);
    expect(w).toMatchObject({ kind: "chart", value: 2, unit: "hours", glance: { text: "2 hours this week" } });
    expect(w.footer?.open).toMatchObject({ params: { section: "7-day patterns" } });
    expect(w.series?.[0]).toEqual({ name: "1 scored 4 or 5", points: [["Fri", 0], ["Sat", 0], ["Sun", 0], ["Mon", 0], ["Tue", 1], ["Wed", 0], ["Thu", 1]] });
    const none = weekWidget([], NOW);
    sound(none);
    expect(none.kind).toBe("empty");
  });
});

describe("the hour being worked on", () => {
  const at = (min: number) => new Date(NOW + min * 60_000).toISOString();
  const block = (over: object = {}) => readTimer({ session: { title: "x", linkedHourId: "w", startedAt: at(-20), endsAt: at(25), durationMin: 45, status: "active", ...over } });
  const day = [hour("w", "11:00"), hour("live", "14:00"), hour("next", "16:00")];

  it("leads with the time Focus has left, and what is typed goes after it", () => {
    const w = nextHourWidget(day, [], NOW, block());
    sound(w);
    expect(w.items?.map((i) => [i.id, i.subtitle])).toEqual([["w", "Working on it"], ["live", "Now"], ["next", undefined]]);
    expect([w.value, w.subtitle, w.endsAt, w.glance?.text]).toEqual([25, "min left", NOW + 25 * 60_000, "25 min left"]);
    expect(w.items?.[0]).toMatchObject({ action: { id: "capital.hour.done.v1" }, open: { params: { workHourId: "w" } } });
    expect(w.add?.input).toMatchObject({ startTime: "14:45" });
  });
  it("counts nothing down while it is paused, and says when the time is up", () => {
    const w = nextHourWidget(day, [], NOW, block({ status: "paused", remainingMs: 600_000 }));
    sound(w);
    expect(w).not.toHaveProperty("endsAt");
    expect([w.value, w.glance?.text]).toEqual([10, "Paused, 10 min left"]);
    const up = nextHourWidget(day, [], NOW, block({ status: "completed", endsAt: at(-5), completedAt: at(-5) }));
    sound(up);
    expect(up.items?.[0]).toMatchObject({ subtitle: "Time is up", open: { params: { closeHourId: "w" } } });
  });
  it("is only for an hour of Capital's that is still open", () => {
    expect(nextHourWidget(day, [], NOW, block({ linkedHourId: "gone" }))).toEqual(nextHourWidget(day, [], NOW));
    expect(nextHourWidget([hour("w", "11:00", { status: "completed" })], [], NOW, block()).items?.[0]?.subtitle).not.toBe("Working on it");
  });
});

describe("Project", () => {
  const p = (id: string, over: Partial<Row> = {}): Row => ({ id, name: `Project ${id}`, color: "blue", expectedHours: null, due: "", finishedAt: "", goal: "", mark: "", createdAt: "2026-12-01T08:00:00.000Z", ...over });
  const rows = { projects: [p("a", { expectedHours: 5, due: "2026-12-30" }), p("b"), p("old", { finishedAt: "2026-12-20T08:00:00.000Z" })],
    hours: [hour("done", "09:00", { projectId: "a", status: "completed" }), hour("late", "10:00", { projectId: "a" }), hour("soon", "16:00", { projectId: "a" }), hour("bdone", "09:00", { projectId: "b", date: "2026-12-22", status: "completed" })],
    backlog: [item("t", 30, { projectId: "a" })] };
  const show = (chosen = "", r: typeof rows = rows) => { const w = projectWidget(r, chosen, NOW, 1); sound(w); return w; };

  it("shows the one that is next: how far it is, what to close, the next hour and the backlog", () => {
    const w = show();
    expect(w).toMatchObject({ kind: "progress", chosen: { text: "Project a" }, progress: { value: 1, max: 5, label: "1 of 5 hours" }, glance: { text: "1 of 5 hours" }, footer: { open: { params: { project: "a" } } } });
    expect(w.items?.map((i) => i.id)).toEqual(["late", "soon", "t"]);
    expect(w.add?.input).toMatchObject({ project: "a", startTime: "14:20" });
    // The name stands only where the card shows in full.
    expect(JSON.stringify({ ...w, chosen: undefined })).not.toContain("Project a");
  });
  it("keeps to the one chosen, finished or not, and says when that one is gone", () => {
    expect(show("b")).toMatchObject({ kind: "list", value: 1, unit: "hour", items: [{ title: "Nothing planned for it" }], chosen: { text: "Project b" }, days: { bars: [0, 0, 0, 0, 1, 0, 0] } });
    const old = show("old");
    expect([old.items?.[0]?.title, old.add]).toEqual(["Finished", undefined]);
    expect(show("lost").chosen).toEqual({ text: "Project a", gone: "project" });
  });
  it("without a project takes the name of one, and offers the open ones to choose from", () => {
    expect(show("", { projects: [], hours: [], backlog: [] })).toMatchObject({ kind: "empty", add: { id: "capital.project.add.v1", field: "name" } });
    expect(projectChoices(rows, NOW, 1).choices.map((c) => c.value)).toEqual(["a", "b"]);
    expect(projectChoices({ projects: [], hours: [], backlog: [] }, NOW, 1).none).toBeTruthy();
  });
});

it("This week leads to the review only while it is time for one", () => {
  const closed = [hour("a", "09:00", { status: "completed" })], late = new Date(2026, 11, 25, 17, 0).getTime(), look = { reviews: [], declined: [], firstDay: 1, off: [6, 7] };
  expect(weekWidget(closed, late, look).footer).toMatchObject({ text: "Look back on this week", open: { params: { review: "2026-12-21" } } });
  expect(weekWidget(closed, new Date(2026, 11, 28, 9, 0).getTime(), look).footer?.text).toBe("Look back on last week");
  expect(weekWidget(closed, NOW - 86_400_000, look).footer?.text).toBe("Open Capital");
  expect(weekWidget(closed, late, { ...look, declined: ["2026-12-21"] }).footer?.text).toBe("Open Capital");
});

describe("ticking an hour off", () => {
  const store = new Map<string, unknown>();
  const ctx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => { throw new Error("no"); },
    async cap(_c: string, op: string, a: { key: string; value?: unknown; prefix?: string }) {
      if (op === "get") return { value: structuredClone(store.get(a.key) ?? null) };
      if (op === "set") { store.set(a.key, structuredClone(a.value)); return {}; }
      if (op === "list") return { keys: [...store.keys()].filter((k) => k.startsWith(a.prefix ?? "")) };
      throw new Error(`unexpected ${op}`);
    },
  } as unknown as WorkerCtx;
  const kept = (id: string) => store.get(`capital.hours.${id}`) as Row;

  it("closes it without making up ratings, and the way back leaves it as it was", async () => {
    store.set("capital.hours.h", hour("h", "09:00", { updatedAt: "2026-12-24T08:00:00.000Z", extra: 1 }));
    await worker["capital.hour.done.v1"]({ id: "h" }, ctx);
    expect(kept("h")).toMatchObject({ status: "completed", actualActivity: "Do h", extra: 1 });
    expect(kept("h")).not.toHaveProperty("score");
    await worker["capital.hour.reopen.v1"]({ id: "h" }, ctx);
    const { updatedAt: _at, ...back } = kept("h");
    expect(back).toEqual(hour("h", "09:00", { extra: 1 }));
  });

  it("never reopens an hour closed out with ratings, and refuses one that is gone", async () => {
    store.set("capital.hours.r", hour("r", "09:00", { status: "completed", score: 4, notes: "Kept" }));
    await expect(worker["capital.hour.reopen.v1"]({ id: "r" }, ctx)).rejects.toThrow(/left as it is/);
    await worker["capital.hour.done.v1"]({ id: "r" }, ctx);
    expect(kept("r")).toMatchObject({ score: 4, notes: "Kept" });
    await expect(worker["capital.hour.done.v1"]({ id: "nope" }, ctx)).rejects.toThrow("Record not found");
    await expect(worker["capital.hour.reopen.v1"]({ id: "nope" }, ctx)).rejects.toThrow("Record not found");
  });

  it("a second tick changes nothing, so it offers no Undo that would open the hour again", async () => {
    store.set("capital.hours.t", hour("t", "09:00"));
    expect(await worker["capital.hour.done.v1"]({ id: "t" }, ctx)).toMatchObject({ undo: { action: "capital.hour.restore.v1" } });
    expect(await worker["capital.hour.done.v1"]({ id: "t" }, ctx)).toMatchObject({ undo: null });
  });

  describe("the week asked for without a day", () => {
    const zone = process.env.TZ;
    afterEach(() => { vi.useRealTimers(); if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

    it("ends on the person's own day, not on the day in London", async () => {
      process.env.TZ = "America/Los_Angeles";
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T04:00:00Z") });
      const asked = await worker["capital.analytics.weekly.v1"]({}, ctx);
      expect(asked).toEqual(await worker["capital.analytics.weekly.v1"]({ date: "2026-12-24" }, ctx));
      expect(asked).not.toEqual(await worker["capital.analytics.weekly.v1"]({ date: "2026-12-25" }, ctx));
    });
  });

  it("the widgets read the store through the worker", async () => {
    expect(checkWidgetData(await worker["capital.widget.next.v1"]({}, ctx))).toBeNull();
    expect(checkWidgetData(await worker["capital.widget.weekly.v1"]({}, ctx))).toBeNull();
  });
});

it("the manifest's samples are sound", () => {
  expect(manifest.widgets.map((w) => w.title)).toEqual(["Next hour", "This week", "Project"]);
  for (const w of manifest.widgets) sound(w.preview);
});

it("nothing a person reads says \"opportunity\": it is a backlog item, as on the page", () => {
  const read = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(read) : []);
  expect(read(manifest).filter((s) => /opportunit/i.test(s) && !s.includes("Opportunity Development"))).toEqual([]);
  const w = nextHourWidget([], [item("x", 30, { title: "" })], NOW);
  expect(w.items?.[0]?.title).toBe("Backlog item");
});

describe("Plan it, pressed twice", () => {
  const ctx = () => {
    const kv = new Map<string, unknown>();
    const cap = async (_c: string, op: string, a: { key: string; prefix: string; value?: unknown }) => {
      if (op.endsWith("Guarded")) throw new Error(`Unknown capability op storage.kv/${op}`);
      if (op === "get") return { value: kv.get(a.key) ?? null };
      if (op === "set") { kv.set(a.key, structuredClone(a.value)); return {}; }
      if (op === "delete") { kv.delete(a.key); return {}; }
      return { entries: [...kv].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value })) };
    };
    return { cap, context: { workspace: "local:one" } } as unknown as WorkerCtx;
  };
  const planIt = (at = NOW) => nextHourWidget([], [item("a", 30)], at).items?.[0]?.action?.input as Record<string, unknown>;
  type Planned = { hour: { id: string }; undo?: { action: string; input: Record<string, unknown> } | null };
  const plan = (c: WorkerCtx, input: Record<string, unknown>) => worker["capital.hour.plan.v1"](input, c) as Promise<Planned>;
  const hours = async (c: WorkerCtx) => (await worker["capital.hour.list.v1"]({}, c) as { hours: Row[] }).hours;

  it("plans the hour once, on an old card and on two cards at once", async () => {
    const c = ctx(), first = await plan(c, planIt());
    expect(first.undo?.action).toBe("capital.hour.delete.v1");
    expect(await plan(c, planIt())).toMatchObject({ hour: { id: first.hour.id }, undo: null });
    // The same card drawn a minute later.
    expect((await plan(c, planIt(NOW + 60_000))).undo).toBeNull();
    expect(await hours(c)).toHaveLength(1);
    const both = ctx();
    await Promise.all([plan(both, planIt()), plan(both, planIt())]);
    expect(await hours(both)).toHaveLength(1);
  });
  it("plans it again once it was taken back, and another at the same time", async () => {
    const c = ctx(), first = await plan(c, planIt());
    await worker["capital.hour.delete.v1"](first.undo?.input ?? {}, c);
    expect(await hours(c)).toHaveLength(0);
    await plan(c, planIt());
    await plan(c, { ...planIt(), intention: "Something else" });
    expect(await hours(c)).toHaveLength(2);
  });
});

/** The Dashboard and the sidebar ask for "Next hour" every two minutes, and Mini stops a widget that works more than 50 ms on that. So what it asks the host for is counted here. */
describe("what Next hour reads", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  /** The host's own limits: at most 2,000 rows in one read, 500 keys in the next. Focus answers only when it is here. */
  const host = (rows: Record<string, Row[]>, focus?: unknown) => {
    const kv = new Map<string, Row>(Object.entries(rows).flatMap(([list, all]) => all.map((r) => [`capital.${list}.${r.id}`, r] as const))), asked: string[] = [];
    const cap = async (name: string, op: string, a: { prefix?: string; limit?: number; keys?: string[] }) => {
      asked.push(`${name}/${op} ${a.prefix ?? a.keys?.length ?? ""}`.trim());
      const keys = [...kv.keys()].filter((k) => k.startsWith(a.prefix ?? "")).sort();
      if (op === "getPrefix") return { entries: keys.slice(0, Math.min(a.limit ?? 500, 2000)).map((key) => ({ key, value: kv.get(key) })) };
      if (op === "list") return name === "storage.kv" ? { keys } : { actions: focus ? [{ id: "focus.session.status.v1" }] : [] };
      if (op === "getMany") return { values: Object.fromEntries((a.keys ?? []).map((k) => [k, kv.get(k)])) };
      throw new Error(`unexpected ${op}`);
    };
    const invoke = async (id: string) => { asked.push(id); if (!focus) throw Object.assign(new Error("No such action"), { code: "not_found" }); return focus; };
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    return { asked, read: () => worker["capital.widget.next.v1"]({}, { cap, invoke, context: { workspace: "local:one" } } as unknown as WorkerCtx) as Promise<WidgetData> };
  };

  it("reads the hours once, and beside them only how Focus stands", async () => {
    const session = { title: "x", linkedHourId: "w", startedAt: new Date(NOW - 20 * 60_000).toISOString(), endsAt: new Date(NOW + 25 * 60_000).toISOString(), durationMin: 45, status: "active" };
    const here = host({ hours: [hour("w", "11:00")] }, { session });
    expect((await here.read()).items?.[0]).toMatchObject({ id: "w", subtitle: "Working on it" });
    expect(here.asked.sort()).toEqual(["actions.invoke/list", "focus.session.status.v1", "storage.kv/getPrefix capital.hours."]);
    const without = host({ hours: [hour("w", "11:00")] });
    expect((await without.read()).items?.[0]).toMatchObject({ id: "w", subtitle: "Not closed" });
    expect(without.asked.sort()).toEqual(["actions.invoke/list", "storage.kv/getPrefix capital.hours."]);
  });

  it("reads the backlog only when it has something to offer from it", async () => {
    for (const [hours, reads] of [[[], true], [[hour("early", "09:00")], true], [[hour("live", "14:00")], false], [[hour("later", "16:00")], false]] as const) {
      const h = host({ hours: [...hours], backlog: [item("a", 30)] }), w = await h.read();
      expect(h.asked.includes("storage.kv/getPrefix capital.backlog.")).toBe(reads);
      expect(w.items?.some((i) => i.id === "a") ?? false).toBe(reads);
    }
  });

  it("with three years of hours reads each once, and puts them in no order", async () => {
    const past = Array.from({ length: 4400 }, (_, i) => { const d = new Date(2026, 11, 23 - Math.floor(i / 4)); return hour(`p${i}`, `${10 + (i % 4)}:00`, { date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, status: "completed", category: i === 3 ? "Learning" : "Artifact Creation" }); });
    const h = host({ hours: [...past, hour("later", "16:00", { category: "Something of an old backup" })] }), compared = vi.spyOn(String.prototype, "localeCompare"), sorted = vi.spyOn(Array.prototype, "sort");
    const w = await h.read();
    // The one used last, which Capital still knows, is what the next hour starts with.
    expect(w.add?.input).toMatchObject({ category: "Learning" });
    // One full page, the names of all, then the rest of them.
    expect(h.asked.filter((x) => x.startsWith("storage.kv"))).toEqual(["storage.kv/getPrefix capital.hours.", "storage.kv/list capital.hours.", ...Array<string>(4).fill("storage.kv/getMany 500"), "storage.kv/getMany 401"]);
    expect(compared).not.toHaveBeenCalled();
    expect(sorted.mock.contexts.filter((c) => (c as unknown[]).length > 10 && typeof (c as unknown[])[0] === "object")).toEqual([]);
  });
});
