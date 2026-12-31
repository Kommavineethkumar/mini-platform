// Skip runs (src/skip.ts and the worker): which choices a routine is offered, when it runs again after each, and that a
// scheduled run due before then does nothing while Run now, events and later runs go on.
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEY, type Routine, type RunRecord, SKIPPED_NOTE, nextRoutinesWidget } from "../src/core";
import { recipesDryRun } from "../src/barPreview";
import { routinesScreen } from "../src/launcherScreen";
import { type SkipRoutine, dateUntil, dayField, dayStart, nextRunOf, skipChoices, skipping } from "../src/skip";
import { lastRunLine } from "../src/ui/fresh";
import { planWeek } from "../src/week";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const KOLKATA = { zone: "Asia/Kolkata", tz: 330 };
const LA = { zone: "America/Los_Angeles", tz: -480 };
/** 24 Dec 2026, 15:00 in Kolkata: a Thursday. */
const NOW = Date.UTC(2026, 11, 24, 9, 30);
const ist = (d: number, h: number, m = 0, mon = 12, y = 2026) => Date.UTC(y, mon - 1, d, h, m) - 330 * 60_000;
const daily: SkipRoutine = { enabled: true, schedule: { kind: "daily", at: "09:00", timeZone: "Asia/Kolkata" }, tzOffsetMinutes: 330, host: { nextAt: ist(25, 9) } };
const weekly: SkipRoutine = { ...daily, schedule: { kind: "days", days: [1], at: "09:00", timeZone: "Asia/Kolkata" }, host: { nextAt: ist(28, 9) } };
const halfHourly: SkipRoutine = { enabled: true, schedule: { kind: "minutes", every: 30 }, tzOffsetMinutes: 330, host: { nextAt: ist(24, 15, 12) } };

afterEach(() => { vi.useRealTimers(); });

describe("what is offered", () => {
  it("a daily routine: the next run, then a week, each with when it runs again; the rest of today would skip nothing", () => {
    expect(skipChoices(daily, KOLKATA, NOW)).toEqual([
      { id: "next", until: ist(25, 9) + 1, back: ist(26, 9) },
      { id: "week", until: ist(31, 0), back: ist(31, 9) },
    ]);
  });
  it("one that repeats through the day also offers the rest of today, and keeps its own rhythm afterwards", () => {
    const c = skipChoices(halfHourly, KOLKATA, NOW);
    expect(c.map((x) => x.id)).toEqual(["next", "today", "week"]);
    expect(c.map((x) => x.back)).toEqual([ist(24, 15, 42), ist(25, 0, 12), ist(31, 0, 12)]);
  });
  it("does not name one thing twice: a week of a Monday routine is its next run", () => {
    expect(skipChoices(weekly, KOLKATA, NOW)).toEqual([{ id: "next", until: ist(28, 9) + 1, back: Date.UTC(2027, 0, 4, 3, 30) }]);
  });
  it("a custom schedule can be skipped, and says when it runs again", () => {
    const cron: SkipRoutine = { ...daily, schedule: { kind: "cron", cron: "0 9 * * *" } };
    expect(skipChoices(cron, KOLKATA, NOW)).toEqual([{ id: "next", until: ist(25, 9) + 1, back: ist(26, 9) }, { id: "week", until: ist(31, 0), back: ist(31, 9) }]);
  });
  it("nothing for a paused routine or one with no next run", () => {
    expect(skipChoices({ ...daily, enabled: false }, KOLKATA, NOW)).toEqual([]);
    expect(skipChoices({ ...daily, host: { nextAt: null } }, KOLKATA, NOW)).toEqual([]);
  });
});

describe("a day chosen by hand", () => {
  it("starts at midnight on this device, on days of 23 and 25 hours too", () => {
    expect(dateUntil(KOLKATA, NOW, "2027-01-04")).toBe(ist(4, 0, 0, 1, 2027));
    const spring = Date.UTC(2026, 2, 7, 20); // 7 March in Los Angeles; the clocks go forward on the 8th
    expect(dayStart(LA, spring, 1)).toBe(Date.UTC(2026, 2, 8, 8));
    expect(dayStart(LA, spring, 2)).toBe(Date.UTC(2026, 2, 9, 7));
  });
  it("refuses today, an empty field and a slip in the year", () => {
    expect(dateUntil(KOLKATA, NOW, "2026-12-24")).toBe("Choose tomorrow or a later day.");
    expect(dateUntil(KOLKATA, NOW, "")).toBe("Choose the day it runs again from.");
    expect(dateUntil(KOLKATA, NOW, "2072-01-04")).toBe("Choose a day within a year.");
    expect(dateUntil(KOLKATA, NOW, dayField(KOLKATA, NOW, 1))).toBe(ist(25, 0));
  });
});

describe("everything that shows the next run", () => {
  const r = { ...daily, id: "rt_a", recipeId: "x", label: "Morning brief", inputs: {}, notify: "toast", allow: [], createdAt: 1, updatedAt: 1, skipUntil: ist(31, 0) } as unknown as Routine;
  const back = ist(31, 9);
  it("says the run after the skipped ones", () => {
    expect(nextRunOf(r as SkipRoutine, NOW)).toBe(back);
    expect(nextRoutinesWidget([r], () => undefined, {}, NOW).items?.[0]?.time).toBe(back);
    const tags = (list: ReturnType<typeof routinesScreen>) => ("items" in list ? list.items?.[0]?.tags : undefined);
    expect(tags(routinesScreen([r], () => undefined, NOW))).toEqual([{ text: "Thu 31 Dec 09:00" }]);
    expect(planWeek([r], KOLKATA, NOW).days.flatMap((d) => d.entries)).toEqual([]);
    const dry = recipesDryRun({ action: "recipes.routine.pause.v1", input: { id: "rt_a" } }, { recipes: [], routines: [r], actions: [], openRecipeId: null, openRoutineId: null, now: NOW, tz: 330 } as never);
    expect(dry?.label).toContain("Thu 31 Dec 09:00");
  });
  it("is the plain next run again once the day has come, and for a paused routine there is nothing being skipped", () => {
    expect(skipping({ enabled: true, skipUntil: NOW }, NOW)).toBeUndefined();
    expect(skipping({ enabled: false, skipUntil: NOW + 1 }, NOW)).toBeUndefined();
    expect(nextRunOf({ ...daily, skipUntil: NOW }, NOW)).toBe(ist(25, 9));
  });
  it("a skipped run is not when it last ran", () => {
    expect(lastRunLine([{ history: [{ at: NOW - 1000, status: "skipped" }, { at: NOW - 5 * 60_000, status: "ok" }] }], NOW)?.at).toBe(NOW - 5 * 60_000);
  });
});

describe("the worker", () => {
  const history = (store: Map<string, unknown>, id: string) => (store.get(KEY.history + id) ?? []) as RunRecord[];
  async function made(when: Record<string, unknown> = { daily: "09:00" }) {
    vi.useFakeTimers({ now: NOW });
    const f = fakeCtx({ invoke: () => ({ text: "Hello", status: "ok" }) });
    const { routine } = await worker["recipes.routine.create.v1"]({ conversationId: "c", prompt: "Check in", timeZone: "Asia/Kolkata", ...when } as never, f.ctx);
    const put = (skipUntil?: number) => f.store.set(KEY.routine + routine.id, { ...(f.store.get(KEY.routine + routine.id) as Routine), ...(skipUntil === undefined ? {} : { skipUntil }) });
    const fire = (at: number) => { vi.setSystemTime(at); return worker["recipes.routine.fire.v1"]({ routineId: routine.id, scheduledFor: at }, f.ctx); };
    return { ...f, id: routine.id, put, fire, said: () => f.caps.filter((c) => c.capability === "notify").length };
  }
  it("a scheduled run due before then does nothing and says nothing; the first one after runs", async () => {
    const m = await made();
    m.put(ist(27, 0));
    expect(await m.fire(ist(25, 9))).toMatchObject({ status: "skipped", summary: SKIPPED_NOTE });
    expect(m.invoked).toEqual([]);
    expect(m.said()).toBe(0);
    expect(m.sched.get(m.id)?.enabled).toBe(true);
    expect(await m.fire(ist(27, 9))).toMatchObject({ status: "ok" });
    expect(m.invoked).toHaveLength(1);
    expect(m.store.get(KEY.routine + m.id)).toMatchObject({ enabled: true });
  });
  it("the widget's row skips the next run once, however often it is pressed, and its answer takes that back", async () => {
    const m = await made();
    const row = async () => (await worker["recipes.widget.next.v1"](undefined, m.ctx)).items?.[0];
    const was = await row(), skip = was?.more?.find((a) => a.label === "Skip the next run");
    expect(was?.more?.map((a) => a.label)).toEqual(["Run now", "Skip the next run", "Pause"]);
    expect(was?.time).toBe(ist(25, 9));
    const press = (input: unknown) => worker["recipes.routine.skip.v1"](input as { id: string }, m.ctx);
    vi.setSystemTime(NOW + 1000);
    const out = await press(skip?.input);
    expect(out.routine.skipUntil).toBe(ist(25, 9) + 1);
    expect(out.undo.title).toMatch(/as planned$/);
    await expect(press(skip?.input)).rejects.toThrow("changed since");
    const now = await row();
    expect([now?.time, now?.more?.[1]?.label]).toEqual([ist(26, 9), "Do not skip"]);
    await press(out.undo.input);
    expect((await row())?.time).toBe(ist(25, 9));
    expect(m.sched.get(m.id)?.enabled).toBe(true);
  });
  it("skips until a time, puts back a skip that was taken away, and refuses a paused routine and a time that is no use", async () => {
    const m = await made(), press = (x: object) => worker["recipes.routine.skip.v1"]({ id: m.id, ...x }, m.ctx);
    await press({ until: ist(31, 0) });
    const off = await press({ skip: false });
    expect(off.routine).not.toHaveProperty("skipUntil");
    expect((await press(off.undo.input)).routine.skipUntil).toBe(ist(31, 0));
    for (const until of [NOW, NOW + 400 * 86_400_000, "soon"]) await expect(press({ until })).rejects.toThrow('"until"');
    await worker["recipes.routine.pause.v1"]({ id: m.id }, m.ctx);
    await expect(press({})).rejects.toThrow("paused");
  });
  it("many skipped runs keep one line in the history, so the real ones stay", async () => {
    const m = await made({ every: "30m" });
    await m.fire(ist(24, 15, 30));
    m.put(ist(25, 0));
    for (let i = 0; i < 30; i++) await m.fire(ist(24, 16) + i * 60_000);
    expect(history(m.store, m.id).map((h) => h.status)).toEqual(["skipped", "ok"]);
  });
  it("a late run is judged by when it was due, not by when Mini got to it", async () => {
    const m = await made();
    m.put(ist(25, 9) + 1);
    vi.setSystemTime(ist(25, 14));
    const late = await worker["recipes.routine.fire.v1"]({ routineId: m.id, scheduledFor: ist(25, 9) }, m.ctx);
    expect(late.status).toBe("skipped");
  });
  it("Run now still runs", async () => {
    const m = await made();
    m.put(ist(27, 0));
    expect(await worker["recipes.routine.fire.v1"]({ routineId: m.id, manual: true }, m.ctx)).toMatchObject({ status: "ok", via: "manual" });
  });
  it("turning a paused routine on again ends the skipping", async () => {
    const m = await made();
    m.put(ist(27, 0));
    await worker["recipes.routine.pause.v1"]({ id: m.id }, m.ctx);
    expect(m.store.get(KEY.routine + m.id)).toHaveProperty("skipUntil");
    await worker["recipes.routine.resume.v1"]({ id: m.id }, m.ctx);
    expect(m.store.get(KEY.routine + m.id)).not.toHaveProperty("skipUntil");
  });
});
