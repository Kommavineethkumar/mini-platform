// Pause all routines (src/pauseAll.ts and the worker): one record holds back every kind of start, nothing of a routine is changed,
// a pause until a day ends by the clock alone, and what it kept from running is not run afterwards.
import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { KEY, type Routine, type RunRecord, nextRuns } from "../src/core";
import { recipesDryRun } from "../src/barPreview";
import { HELD_NOTE, PAUSE_KEY, type PauseAll, holds, isPaused, missedBy, pauseChoices, pausedLine, readPause, untilWords, waitsToo, withHeld } from "../src/pauseAll";
import { type SkipRoutine, dateUntil, dayStart, nextRunOf } from "../src/skip";
import { planWeek } from "../src/week";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const KOLKATA = { zone: "Asia/Kolkata", tz: 330 };
const LA = { zone: "America/Los_Angeles", tz: -480 };
/** 24 Dec 2026, 15:00 in Kolkata: a Thursday. */
const NOW = Date.UTC(2026, 11, 24, 9, 30);
const ist = (d: number, h: number, m = 0, mon = 12, y = 2026) => Date.UTC(y, mon - 1, d, h, m) - 330 * 60_000;
const YOU = { from: NOW, by: "you" as const };

afterEach(() => { vi.useRealTimers(); });

describe("whether it holds", () => {
  it("until turned back on, or until the time chosen, whatever happens in between", () => {
    expect(isPaused(YOU, NOW + 300 * 86_400_000)).toBe(true);
    const p: PauseAll = { ...YOU, until: ist(28, 0) };
    expect([isPaused(p, ist(28, 0) - 1), isPaused(p, ist(28, 0))]).toEqual([true, false]);
    expect(isPaused({ ...YOU, ended: NOW + 5 }, NOW + 5)).toBe(false);
    expect(isPaused(null, NOW)).toBe(false);
  });
  it("a time that came during it is not made up for; one before or after it is as ever", () => {
    const p: PauseAll = { ...YOU, until: ist(28, 0) }, later = ist(28, 8);
    expect(holds(p, later, ist(27, 9))).toBe(true);
    expect(holds(p, later, ist(28, 0))).toBe(false); // midnight itself is the first moment that counts
    expect(holds(p, later, NOW - 1)).toBe(false);
    expect(holds(p, later)).toBe(false);
    expect(holds({ ...YOU, ended: ist(26, 12) }, later, ist(26, 9))).toBe(true);
    expect(holds({ ...YOU, ended: ist(26, 12) }, later, ist(27, 9))).toBe(false);
  });
  it("a clock put back pauses again until the day, and one put back before the pause does not end it", () => {
    const p: PauseAll = { ...YOU, until: ist(28, 0) };
    expect([isPaused(p, ist(30, 0)), isPaused(p, ist(26, 0)), isPaused(p, NOW - 86_400_000)]).toEqual([false, true, true]);
  });
  it("reads only what can be a pause", () => {
    for (const x of [null, 1, "x", {}, { from: "now" }, { from: Number.NaN }]) expect(readPause(x)).toBeNull();
    expect(readPause({ from: 1, until: "later", by: 4 })).toEqual({ from: 1, by: "you" });
  });
});

describe("the days to choose", () => {
  it("tomorrow and next Monday, once each", () => {
    expect(pauseChoices(KOLKATA, NOW)).toEqual([{ id: "tomorrow", until: ist(25, 0) }, { id: "monday", until: ist(28, 0) }]);
    expect(pauseChoices(KOLKATA, ist(27, 12))).toEqual([{ id: "tomorrow", until: ist(28, 0) }]); // a Sunday
    expect(pauseChoices(KOLKATA, ist(28, 12)).at(-1)).toEqual({ id: "monday", until: ist(4, 0, 0, 1, 2027) }); // a Monday
  });
  it("begin at midnight here on days of 23 and 25 hours too, and where the clocks skip midnight", () => {
    const spring = Date.UTC(2026, 2, 7, 20); // Saturday 7 March in Los Angeles; the clocks go forward on the 8th
    expect(pauseChoices(LA, spring)).toEqual([{ id: "tomorrow", until: Date.UTC(2026, 2, 8, 8) }, { id: "monday", until: Date.UTC(2026, 2, 9, 7) }]);
    const autumn = Date.UTC(2026, 9, 31, 20); // Saturday 31 October; back on 1 November
    expect(pauseChoices(LA, autumn)[1]?.until).toBe(Date.UTC(2026, 10, 2, 8));
    const cairo = { zone: "Africa/Cairo", tz: 120 }, before = Date.UTC(2026, 3, 23, 12); // midnight of Friday 24 April 2026 is not there
    const day = dateUntil(cairo, before, "2026-04-24") as number;
    expect(day).toBe(dayStart(cairo, before, 1));
    expect(untilWords(day, cairo, before)).toMatch(/^tomorrow/);
  });
  it("in words", () => {
    expect(untilWords(ist(25, 0), KOLKATA, NOW)).toBe("tomorrow");
    expect(untilWords(ist(4, 0, 0, 1, 2027), KOLKATA, NOW)).toBe("Monday 4 January");
    expect(untilWords(ist(24, 18), KOLKATA, NOW)).toBe("today at 18:00");
    expect(untilWords(ist(1, 0, 0, 12, 2027), KOLKATA, NOW)).toBe("Wednesday 1 December 2027");
    expect(pausedLine({}, KOLKATA, NOW)).toBe("All routines are paused");
    expect(pausedLine({ until: ist(28, 0) }, KOLKATA, NOW)).toBe("All routines are paused until Monday 28 December");
    expect(waitsToo({}, KOLKATA, NOW)).toBe("All routines are paused, so this one starts when you turn them back on.");
    expect(waitsToo({ until: ist(28, 0) }, KOLKATA, NOW)).toBe("All routines are paused, so this one starts from Monday 28 December.");
  });
});

describe("what shows the next run", () => {
  const daily = { id: "rt_a", recipeId: "x", label: "Morning brief", inputs: {}, notify: "toast", allow: [], createdAt: 1, updatedAt: 1, enabled: true, schedule: { kind: "daily", at: "09:00", timeZone: "Asia/Kolkata" }, tzOffsetMinutes: 330, host: { nextAt: ist(25, 9) } } as unknown as Routine & SkipRoutine;
  const until = ist(28, 0);
  it("the first one after the pause, or none while nobody knows its end", () => {
    expect(nextRunOf(withHeld(daily, { until }), NOW)).toBe(ist(28, 9));
    expect(nextRunOf(withHeld({ ...daily, skipUntil: ist(30, 0) }, { until }), NOW)).toBe(ist(30, 9)); // its own skip goes further
    expect(nextRunOf(withHeld(daily, {}), NOW)).toBeUndefined();
    expect(nextRunOf(withHeld(daily, { until: NOW - 1 }), NOW)).toBe(ist(25, 9)); // over since it was listed
    expect(nextRunOf(withHeld({ ...daily, schedule: { kind: "minutes", every: 30 }, host: { nextAt: ist(24, 15, 12) } } as never, { until }), NOW)).toBe(ist(28, 0, 12)); // its rhythm stays
    expect(withHeld({ enabled: false }, {})).toEqual({ enabled: false });
  });
  it("the week, and the bar", () => {
    expect(planWeek([withHeld(daily, {})], KOLKATA, NOW).days.flatMap((d) => d.entries)).toEqual([]);
    expect(planWeek([withHeld(daily, { until })], KOLKATA, NOW).days.flatMap((d) => d.entries).map((e) => e.at)).toEqual([ist(28, 9), ist(29, 9), ist(30, 9)]);
    const dry = recipesDryRun({ action: "recipes.routine.pause.v1", input: { id: "rt_a" } }, { recipes: [], routines: [withHeld(daily, { until })], actions: [], openRecipeId: null, openRoutineId: null, now: NOW, tz: 330 } as never);
    expect(dry?.label).toContain("Mon 09:00");
  });
  it("names the one-time routines that miss their only day", () => {
    const once = (date: string) => ({ label: date, enabled: true, schedule: { kind: "once" as const, date, at: "09:00" }, tzOffsetMinutes: 330 });
    const at = (r: ReturnType<typeof once>) => nextRuns(r.schedule, r.tzOffsetMinutes, NOW, 1)[0];
    const rows = [once("2026-12-26"), once("2027-02-01"), { ...once("2026-12-27"), enabled: false }];
    expect(missedBy(rows, until, at).map((r) => r.label)).toEqual(["2026-12-26"]);
    expect(missedBy(rows, undefined, at).map((r) => r.label)).toEqual(["2026-12-26", "2027-02-01"]);
  });
});

// ---------------------------------------------------------------- the worker

const history = (store: Map<string, unknown>, id: string) => (store.get(KEY.history + id) ?? []) as RunRecord[];
type Any = Record<string, unknown>;
const call = (id: string, input: unknown, ctx: unknown) => (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<Any>>)[id]?.(input, ctx) ?? Promise.reject(new Error(id));
const pause = (ctx: unknown, until?: number) => call("recipes.routines.pause.v1", until === undefined ? {} : { until }, ctx);
const turnOn = (ctx: unknown) => call("recipes.routines.resume.v1", {}, ctx);

async function made(when: Any = { daily: "09:00" }) {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  const f = fakeCtx({ invoke: () => ({ text: "Hello", status: "ok" }) });
  f.store.set(KEY.device, { timeZone: "Asia/Kolkata", tzOffsetMinutes: 330 });
  const make = async (w: Any) => (await worker["recipes.routine.create.v1"]({ conversationId: "c", prompt: "Check in", timeZone: "Asia/Kolkata", ...w } as never, f.ctx)).routine;
  const routine = await make(when);
  const fire = (at: number, input: Any = { scheduledFor: at }, id = routine.id) => { vi.setSystemTime(at); return worker["recipes.routine.fire.v1"]({ routineId: id, ...input }, f.ctx); };
  return { ...f, make, id: routine.id, fire, ran: () => f.invoked.filter((i) => i.action === "agent.ask.v1").length, said: () => f.caps.filter((c) => c.capability === "notify").length, stored: (id = routine.id) => f.store.get(KEY.routine + id) as Routine };
}

describe("the worker", () => {
  it("holds a routine at its time without a word, keeps one line, and runs it again after Turn back on", async () => {
    const m = await made();
    const before = m.stored();
    expect(await pause(m.ctx)).toMatchObject({ paused: { since: NOW }, on: 1, undo: { action: "recipes.routines.resume.v1" } });
    expect(m.stored()).toEqual(before); // nothing of it was changed
    for (const d of [25, 26, 27]) expect(await m.fire(ist(d, 9))).toMatchObject({ status: "skipped", summary: HELD_NOTE });
    expect([m.ran(), m.said(), history(m.store, m.id).length]).toEqual([0, 0, 1]);
    expect(m.sched.get(m.id)?.enabled).toBe(true);
    expect((await call("recipes.routines.list.v1", {}, m.ctx)) as Any).toMatchObject({ paused: { since: NOW }, routines: [{ enabled: true, held: {} }] });
    vi.setSystemTime(ist(27, 12));
    expect(await turnOn(m.ctx)).toMatchObject({ on: 1 });
    expect(m.ran()).toBe(0); // nothing it missed runs now
    expect(await call("recipes.routines.list.v1", {}, m.ctx)).not.toHaveProperty("paused");
    expect(await m.fire(ist(28, 9))).toMatchObject({ status: "ok" });
    expect(m.ran()).toBe(1);
    expect(m.stored()).toMatchObject({ enabled: true });
  });

  it("a pause until a day ends by itself, and what came due while Mini was closed is not made up for", async () => {
    const m = await made();
    await pause(m.ctx, ist(28, 0));
    // Mini was closed from here to the 28th: the host brings the last window it kept, late.
    expect(await m.fire(ist(28, 8), { scheduledFor: ist(27, 9) })).toMatchObject({ status: "skipped", summary: HELD_NOTE });
    expect(m.ran()).toBe(0);
    expect(await m.fire(ist(28, 9))).toMatchObject({ status: "ok" });
    expect(m.ran()).toBe(1);
  });

  it("an interval goes on in its rhythm afterwards, with no stale time to hold it back", async () => {
    const m = await made({ every: 30 });
    await pause(m.ctx, ist(25, 0));
    expect(await m.fire(ist(24, 15, 30), {})).toMatchObject({ status: "skipped" });
    expect(await m.fire(ist(25, 0, 0), {})).toMatchObject({ status: "ok" });
    expect(await m.fire(ist(25, 0, 30), {})).toMatchObject({ status: "ok" });
  });

  it("brings back only what it stopped: one off before, or paused by Mini, stays off", async () => {
    const m = await made();
    const off = await m.make({ daily: "10:00", label: "Off" }), failed = await m.make({ daily: "11:00", label: "Failed" });
    await worker["recipes.routine.pause.v1"]({ id: off.id }, m.ctx);
    m.store.set(KEY.routine + failed.id, { ...m.stored(failed.id), enabled: false, pausedReason: "Paused after 5 failed runs in a row" });
    await pause(m.ctx);
    expect(await turnOn(m.ctx)).toMatchObject({ on: 1 });
    expect([m.stored().enabled, m.stored(off.id).enabled, m.stored(failed.id).enabled]).toEqual([true, false, false]);
    expect(m.stored(failed.id).pausedReason).toMatch(/5 failed runs/);
    expect(await m.fire(ist(25, 10), { scheduledFor: ist(25, 10) }, off.id)).toMatchObject({ summary: "The routine is paused." });
  });

  it("the person's Run now runs, by the host's tick as well; an agent's does not", async () => {
    const m = await made();
    await pause(m.ctx);
    await worker["recipes.routine.run.v1"]({ id: m.id }, { ...m.ctx, actor: { kind: "user" } } as never);
    expect(await m.fire(NOW + 1000, {})).toMatchObject({ status: "ok" });
    await worker["recipes.routine.run.v1"]({ id: m.id }, { ...m.ctx, actor: { kind: "agent" } } as never);
    expect(await m.fire(NOW + 2000, {})).toMatchObject({ status: "skipped", summary: HELD_NOTE });
    expect(m.ran()).toBe(1);
  });

  it("an app's event, a download and a file start nothing, count toward nothing, and say so in one line each", async () => {
    const m = await made({ triggerOnEvent: "browser.page.bookmarked" });
    const base = m.stored();
    const put = (id: string, when: Any) => { const { triggerOnEvent: _t, ...r } = base; m.store.set(KEY.routine + id, { ...r, id, schedule: { kind: "event" }, when }); return id; };
    const dl = put("rt_dl", { on: "download" }), file = put("rt_file", { on: "file", folder: "In" });
    await pause(m.ctx);
    const browser = { ...m.ctx, actor: { kind: "app", appId: "dev.mini.browser" }, settings: { labsWhen: true } };
    for (let i = 0; i < 20; i++) {
      expect(await call("recipes.trigger.event.v1", { event: "browser.page.bookmarked", payload: { url: "https://example.com" } }, browser)).toEqual({ records: [], started: 0 });
      expect(await call("recipes.trigger.event.v1", { event: "browser.download.finished", payload: { name: "a.pdf" } }, browser)).toEqual({ records: [], started: 0 });
      expect(await m.fire(NOW + i * 1000, { event: { type: "file", at: NOW, files: [{ name: "a.pdf", path: "In/a.pdf" }], count: 1 } }, file)).toMatchObject({ status: "skipped", summary: HELD_NOTE });
    }
    expect(m.ran()).toBe(0);
    for (const id of [m.id, dl, file]) { expect(history(m.store, id)).toHaveLength(1); expect(m.stored(id).enabled).toBe(true); }
    await turnOn(m.ctx);
    expect(await call("recipes.trigger.event.v1", { event: "browser.download.finished", payload: { name: "b.pdf" } }, browser)).toMatchObject({ started: 1 });
    expect(m.ran()).toBe(1);
  });

  it("a file watch the host stopped for starting too often during the pause goes on, since nothing started", async () => {
    const m = await made();
    m.store.set(`${KEY.routine}rt_file`, { ...m.stored(), id: "rt_file", schedule: { kind: "event" }, when: { on: "file", folder: "In" } });
    await pause(m.ctx);
    const reason = "It started 12 times in 10 minutes, so Mini paused it. It may be starting itself.";
    m.sched.set("rt_file", { id: "rt_file", enabled: false, pausedReason: reason, lastAt: NOW + 1000 });
    vi.setSystemTime(NOW + 5000);
    await turnOn(m.ctx);
    expect(m.stored("rt_file")).toMatchObject({ enabled: true });
    expect(m.sched.get("rt_file")).toMatchObject({ enabled: true });
  });

  it("a folder is watched afresh after each file the pause keeps back, so that the host never counts them to too many", async () => {
    const m = await made();
    m.store.set(`${KEY.routine}rt_file`, { ...m.stored(), id: "rt_file", schedule: { kind: "event" }, when: { on: "file", folder: "In" } });
    const arrive = (n: number) => m.fire(NOW + n * 1000, { event: { type: "file", at: NOW, files: [{ name: "a.pdf", path: "In/a.pdf" }], count: 1 } }, "rt_file");
    const sets = () => m.caps.filter((c) => c.capability === "schedule" && c.op === "set" && c.args.id === "rt_file").map((c) => c.args.enabled);
    await pause(m.ctx);
    m.caps.length = 0;
    await arrive(1); await arrive(2);
    expect(sets()).toEqual([false, true, false, true]);
    // When that did not go through, the next look at the routines puts it right: nobody turned it off.
    m.sched.set("rt_file", { ...m.sched.get("rt_file"), enabled: false, pausedReason: null });
    await call("recipes.routines.list.v1", {}, m.ctx);
    expect(m.sched.get("rt_file")).toMatchObject({ enabled: true });
    // Outside a pause the count is the host's own.
    await turnOn(m.ctx);
    m.caps.length = 0;
    await arrive(3);
    expect(sets()).toEqual([]);
  });

  it("an event on Schedule starts nothing, says so once, and is not made up for after the pause though it has not begun", async () => {
    vi.useFakeTimers({ now: NOW });
    const start = NOW + 10 * 60_000;
    /** As Schedule writes a time: this device's clock, with no zone. */
    const local = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    const f = fakeCtx({ invoke: (a) => (a === "schedule.events.list.v1" ? { events: [{ id: "e1", title: "Review", start: local(start), end: local(start + 3_600_000), day: local(start).slice(0, 10) }] } : { text: "Hello", status: "ok" }) });
    const r = { id: "rt_m", kind: "heartbeat", recipeId: "", heartbeat: { conversationId: "c", prompt: "Get ready" }, label: "Before a meeting", inputs: {}, schedule: { kind: "event" }, when: { on: "meeting", before: 10 }, tzOffsetMinutes: 330, notify: "none", allow: [], enabled: true, createdAt: 1, updatedAt: 1 };
    f.store.set(`${KEY.routine}rt_m`, r);
    await pause(f.ctx);
    await call("recipes.routine.fire.v1", { routineId: "rt_m", scheduledFor: NOW }, f.ctx);
    expect(f.invoked.map((i) => i.action)).toEqual(["schedule.events.list.v1"]);
    await call("recipes.routine.fire.v1", { routineId: "rt_m", scheduledFor: NOW }, f.ctx);
    expect(history(f.store, "rt_m").map((h) => [h.summary, h.event])).toEqual([[HELD_NOTE, "schedule.event.soon"]]);
    vi.setSystemTime(NOW + 30_000);
    await turnOn(f.ctx);
    vi.setSystemTime(NOW + 60_000);
    await call("recipes.routine.fire.v1", { routineId: "rt_m", scheduledFor: NOW + 60_000 }, f.ctx);
    expect(f.invoked.some((i) => i.action.startsWith("agent."))).toBe(false);
    // Nor when Mini was closed all through it, and is opened before the event begins.
    f.store.delete("when-told:rt_m"); f.store.delete(`${KEY.history}rt_m`);
    await call("recipes.routine.fire.v1", { routineId: "rt_m", scheduledFor: NOW + 60_000 }, f.ctx);
    expect(history(f.store, "rt_m").map((h) => h.summary)).toEqual([HELD_NOTE]);
  });

  it("what waits for another recipe does not start after a run by hand, and does again afterwards", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const due: string[] = [];
    const f = fakeCtx({ actions: [{ id: "notes.append.v1", appId: "dev.mini.notes", sideEffect: "local" }], invoke: () => ({ id: "n_1" }), schedule: { onRun: (a: { id: string }) => { due.push(a.id); return { started: true }; } } });
    for (const id of ["a", "b"]) await call("recipes.save.v1", { recipe: { id, title: id, description: "", icon: "note", category: "notes", mode: "ask", apps: ["dev.mini.notes"], prompt: "", inputs: [], actions: ["notes.append.v1"], steps: [{ action: "notes.append.v1", input: { title: "Log", text: id } }] } }, f.ctx);
    const b = (await call("recipes.routine.create.v1", { recipeId: "b", triggerOnEvent: "recipes.recipe.finished", after: { recipeId: "a" }, cooldownSec: 0 }, f.ctx)).routine as Routine;
    await pause(f.ctx);
    expect(await call("recipes.run.v1", { id: "a" }, f.ctx)).toMatchObject({ status: "ok" });
    expect(due).toEqual([]);
    await turnOn(f.ctx);
    await call("recipes.run.v1", { id: "a" }, f.ctx);
    expect(due).toEqual([b.id]);
  });

  it("a one-time routine whose day comes during it is off then and says why, with no pop-up", async () => {
    const m = await made({ once: "2026-12-26", at: "09:00" });
    await pause(m.ctx, ist(28, 0));
    expect(await m.fire(ist(26, 9))).toMatchObject({ status: "skipped" });
    expect(m.stored()).toMatchObject({ enabled: false, pausedReason: "Missed: all routines were paused on Saturday 26 December 2026 at 09:00. Choose a new date to run it." });
    expect(m.said()).toBe(0);
    // Mini was closed on its day: the host only says that its dates are used up.
    const late = await made({ once: "2026-12-26", at: "09:00" });
    await pause(late.ctx, ist(28, 0));
    await late.fire(ist(29, 9), { scheduledFor: ist(29, 9), calendarRefresh: true });
    expect(late.stored()).toMatchObject({ enabled: false, pausedReason: expect.stringMatching(/^Missed: all routines were paused/) });
    expect(late.said()).toBe(0);
  });

  it("a run Focus held back does not come during it", async () => {
    const m = await made();
    m.store.set(KEY.deferral + m.id, { slot: ist(24, 9), retryAt: NOW });
    await pause(m.ctx);
    expect(await m.fire(NOW + 60_000, { deferred: true })).toMatchObject({ status: "skipped", summary: HELD_NOTE });
    expect(m.store.has(KEY.deferral + m.id)).toBe(false);
  });

  it("one made while paused waits too, and the answer says so", async () => {
    const m = await made();
    await pause(m.ctx, ist(28, 0));
    const out = await worker["recipes.routine.create.v1"]({ conversationId: "c", prompt: "New", daily: "08:00", timeZone: "Asia/Kolkata" } as never, m.ctx);
    expect(out.note).toBe("All routines are paused, so this one starts from Monday 28 December.");
    expect(out.routine).toMatchObject({ enabled: true });
    expect(await m.fire(ist(25, 8), { scheduledFor: ist(25, 8) }, out.routine.id)).toMatchObject({ summary: HELD_NOTE });
    expect(await m.fire(ist(28, 8), { scheduledFor: ist(28, 8) }, out.routine.id)).toMatchObject({ status: "ok" });
  });

  it("changing the day keeps when it began; each change has an undo that leaves a later one alone", async () => {
    const m = await made();
    const first = (await pause(m.ctx)) as { undo: { action: string; input: Any } };
    vi.setSystemTime(NOW + 1000);
    const second = (await pause(m.ctx, ist(28, 0))) as typeof first;
    expect(m.store.get(PAUSE_KEY)).toEqual({ from: NOW, until: ist(28, 0), by: "you" });
    await expect(call(first.undo.action, first.undo.input, m.ctx)).rejects.toThrow("changed since");
    await call(second.undo.action, second.undo.input, m.ctx);
    expect(m.store.get(PAUSE_KEY)).toEqual({ from: NOW, by: "you" });
    const back = (await turnOn(m.ctx)) as typeof first;
    await call(back.undo.action, back.undo.input, m.ctx);
    expect(isPaused(readPause(m.store.get(PAUSE_KEY)), Date.now())).toBe(true);
    await expect(pause(m.ctx, NOW - 5)).rejects.toThrow("a year ahead");
    await turnOn(m.ctx);
    expect(await turnOn(m.ctx)).toEqual({ on: 1 }); // again: nothing to do, nothing to undo
  });

  it("an agent can pause, but neither ends nor changes a pause the person made", async () => {
    const m = await made(), agent = { ...m.ctx, actor: { kind: "agent" } };
    await pause(m.ctx);
    await expect(turnOn(agent)).rejects.toThrow("Only the person");
    await expect(pause(agent, ist(25, 0))).rejects.toThrow("Only the person");
    await turnOn(m.ctx);
    await pause(agent);
    expect(await turnOn(agent)).toMatchObject({ on: 1 });
    await pause(agent);
    expect(await turnOn(m.ctx)).toMatchObject({ on: 1 });
  });

  it("the widget and the launcher say so and offer the way back", async () => {
    const m = await made();
    await pause(m.ctx, ist(28, 0));
    const w = await worker["recipes.widget.next.v1"](undefined, m.ctx);
    expect(w).toMatchObject({ value: 1, subtitle: "routine paused until Monday 28 December", glance: { text: "All paused" }, actions: [{ id: "recipes.routines.resume.v1", label: "Turn back on" }], items: [{ time: ist(28, 9) }] });
    const l = (await worker["recipes.launcher.routines.v1"](undefined, m.ctx)) as { items: { title: string; tags?: { text: string }[] }[] };
    expect(l.items.map((i) => i.title)).toEqual(["Turn all routines back on", "Check in"]);
    await turnOn(m.ctx);
    expect(((await worker["recipes.launcher.routines.v1"](undefined, m.ctx)) as typeof l).items).toHaveLength(1);
  });

  it("both are declared as a change in Mini", () => {
    for (const id of ["recipes.routines.pause.v1", "recipes.routines.resume.v1"]) expect(manifest.actions.find((a) => a.id === id)).toMatchObject({ sideEffect: "local", handler: "worker" });
  });
});
