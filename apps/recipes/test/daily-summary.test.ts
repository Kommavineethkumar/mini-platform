// The daily summary (src/dailySummary.ts, src/dailySummaryRun.ts): what is gathered, what is still told at once, and the message.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Routine, type RunRecord, KEY } from "../src/core";
import { type SummedRow, SUMMARY, addRun, needsPerson, readRow, readSince, readSummary, saysWhenWell, sinceOf, summaryEntry, summaryText } from "../src/dailySummary";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const NOW = Date.UTC(2026, 11, 24, 9);
const HOUR = 3_600_000;
const rec = (o: Partial<RunRecord> = {}): RunRecord => ({ id: "run_1", recipeId: "r", at: NOW, durationMs: 5, via: "schedule", status: "ok", summary: "2/2 steps done", steps: [], ...o });
const row = (o: Partial<SummedRow> = {}): SummedRow => ({ routineId: "a", label: "Morning notes", ok: 1, bad: 0, last: "3 notes tidied", from: NOW, at: NOW, ...o });

afterEach(() => { vi.useRealTimers(); });

describe("the message", () => {
  it("has a line for each routine that ran, in the order they ran", () => {
    expect(summaryText([row({ routineId: "b", label: "Check inbox", ok: 12, last: "Nothing new", at: NOW + 2 }), row()])).toBe(
      "Daily summary: 2 routines ran\nMorning notes: 3 notes tidied\nCheck inbox: 12 times. Nothing new");
  });
  it("counts what did not finish, so a good number does not hide it, and says nothing when nothing went well", () => {
    expect(summaryText([row(), row({ routineId: "c", ok: 0, bad: 2 })])).toBe("Daily summary: 1 routine ran\nMorning notes: 3 notes tidied\n2 runs did not finish. You were told at the time.");
    expect(summaryText([row({ ok: 0, bad: 1 })])).toBeNull();
    expect(summaryText([])).toBeNull();
  });
  it("stays within what the host takes, however many ran and whatever they said", () => {
    const text = summaryText(Array.from({ length: 30 }, (_, i) => row({ routineId: `r${i}`, label: `Routine ${i} ${"long ".repeat(20)}`, last: "x\ny ".repeat(100), at: NOW + i }))) ?? "";
    expect(text.length).toBeLessThanOrEqual(500);
    const lines = text.split("\n");
    expect(lines[0]).toBe("Daily summary: 30 routines ran");
    expect(lines.at(-1)).toBe(`and ${30 - (lines.length - 2)} more`);
  });
});

describe("what is told at once", () => {
  it("a run that failed, was not allowed, waits or was left half done; not one that went well", () => {
    for (const status of ["error", "partial", "skipped", "handoff"] as const) expect(needsPerson(rec({ status })), status).toBe(true);
    expect(needsPerson(rec({ waits: true }))).toBe(true);
    expect(needsPerson(rec())).toBe(false);
    expect(needsPerson(rec({ status: "partial", steps: [{ action: "x", status: "ok", ms: 1, times: { done: 3, of: 3 } }] }))).toBe(false);
  });
});

describe("gathering", () => {
  it("is only of routines that say when a run went well", () => {
    expect((["toast", "island", "when-needed", "none"] as const).map((notify) => saysWhenWell({ notify }))).toEqual([true, true, false, false]);
  });
  it("adds up since the last summary, and starts again after it", () => {
    const r = { id: "a", label: "Morning notes" };
    const one = addRun(null, rec(), "3 notes tidied", r, 0, NOW);
    const two = addRun(one, rec({ status: "error" }), "", r, 0, NOW + 1);
    expect(two).toMatchObject({ ok: 1, bad: 1, last: "3 notes tidied", from: NOW, at: NOW + 1 });
    expect(addRun(two, rec(), "Next day", r, NOW + 2, NOW + 3)).toMatchObject({ ok: 1, bad: 0, last: "Next day", from: NOW + 3 });
  });
  it("reads back only what is one", () => {
    expect(readRow({ routineId: "a" })).toBeNull();
    expect(readRow({ routineId: "a", at: 1, from: 1, ok: "7", last: {} })).toMatchObject({ ok: 0, last: "" });
    expect(readSummary({ at: "25:00", tzOffsetMinutes: 0 })).toBeNull();
    expect(readSummary("18:00")).toBeNull();
    expect(readSummary({ at: "18:00", tzOffsetMinutes: 9999, timeZone: "Mars/Base" })).toEqual({ at: "18:00", tzOffsetMinutes: 0 });
    for (const bad of [NOW + 1, NOW - 30 * 24 * HOUR, "x", null, Number.NaN]) expect(readSince(bad, NOW)).toBeUndefined();
    expect(readSince(NOW - HOUR, NOW)).toBe(NOW - HOUR);
    expect([sinceOf(0, NOW), sinceOf(NOW - 26 * HOUR, NOW), sinceOf(NOW - 20 * 24 * HOUR, NOW)]).toEqual([NOW - 24 * HOUR, NOW - 26 * HOUR, NOW - 24 * HOUR]);
  });
  it("is told at the same time on the clock across daylight saving", () => {
    const e = summaryEntry({ at: "18:00", tzOffsetMinutes: 0, timeZone: "America/New_York" }, Date.UTC(2027, 2, 13, 12));
    expect((e.calendarSlots as number[]).slice(0, 2)).toEqual([Date.UTC(2027, 2, 13, 23), Date.UTC(2027, 2, 14, 22)]);
  });
});

async function setUp(on = true) {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  let fail = false;
  const f = fakeCtx({ actions: [{ id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" }], invoke: () => { if (fail) throw new Error("Notes is off"); return { id: "n_1" }; } });
  await worker["recipes.save.v1"]({ recipe: { title: "Tidy", mode: "ask", actions: ["notes.create.v1"], steps: [{ label: "Save a note", action: "notes.create.v1", input: { text: "x" } }] } as never }, f.ctx);
  if (on) { f.store.set(SUMMARY.key, { at: "18:00", tzOffsetMinutes: 0 }); f.store.set(SUMMARY.sent, NOW - HOUR); }
  const make = async (label: string, o: Partial<Routine> = {}) => {
    const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "tidy", label, daily: "09:00", tzOffsetMinutes: 0 }, f.ctx);
    f.store.set(KEY.routine + routine.id, { ...routine, ...o });
    vi.setSystemTime(Date.now() + 1);
    return routine.id;
  };
  const fire = (id: string, input: Record<string, unknown> = {}) => worker["recipes.routine.fire.v1"]({ routineId: id, ...input }, f.ctx);
  const tell = (input: Record<string, unknown> = {}) => fire(SUMMARY.entry, { summary: true, scheduledFor: Date.now(), ...input });
  const toasts = () => f.caps.filter((c) => c.capability === "notify" && c.op === "toast").map((c) => c.args as { text: string; view?: unknown; action?: string; deliver?: boolean });
  return { ...f, make, fire, tell, toasts, failNow: (v: boolean) => { fail = v; } };
}

describe("a day of routines", () => {
  it("says nothing for each that went well, one message at the end, and none again until there is more", async () => {
    const d = await setUp();
    const [a, b] = [await d.make("Morning notes"), await d.make("Clean up")];
    await d.fire(a);
    vi.setSystemTime(NOW + HOUR);
    await d.fire(b); await d.fire(b);
    expect(d.toasts()).toEqual([]);
    vi.setSystemTime(NOW + 9 * HOUR);
    await d.tell();
    expect(d.toasts()).toEqual([expect.objectContaining({
      text: "Daily summary: 2 routines ran\nMorning notes: Save a note.\nClean up: 2 times. Save a note.", deliver: true, action: "See the runs",
      view: { viewId: "main", params: { tab: "routines", since: NOW - HOUR } },
    })]);
    expect(d.sched.get(SUMMARY.entry)).toMatchObject({ daily: "18:00", action: "recipes.routine.fire.v1", input: { summary: true } });
    vi.setSystemTime(NOW + 33 * HOUR);
    await d.tell();
    expect(d.toasts()).toHaveLength(1);
    expect([...d.store.keys()].filter((k) => k.startsWith(SUMMARY.row))).toEqual([]);
  });
  it("still tells at once about one that failed, and counts it at the end", async () => {
    const d = await setUp();
    const a = await d.make("Morning notes"), b = await d.make("Clean up");
    await d.fire(a);
    d.failNow(true);
    await expect(d.fire(b)).rejects.toThrow();
    expect(d.toasts().map((t) => t.text)).toEqual([expect.stringMatching(/^Clean up did not finish: /)]);
    await d.tell();
    expect(d.toasts()[1]?.text).toBe("Daily summary: 1 routine ran\nMorning notes: Save a note.\n1 run did not finish. You were told at the time.");
  });
  it("leaves alone a routine that tells at once, one that keeps to its history, a Run now, and everyone when it is off", async () => {
    const d = await setUp();
    const a = await d.make("At once", { tell: "now" }), b = await d.make("Quiet", { notify: "when-needed" }), c = await d.make("By hand");
    await d.fire(a); await d.fire(b); await d.fire(c, { manual: true });
    expect(d.toasts().map((t) => t.text)).toEqual(["At once: 1/1 steps done", "By hand: 1/1 steps done"]);
    await d.tell();
    expect(d.toasts()).toHaveLength(2);
    const off = await setUp(false);
    await off.fire(await off.make("Morning notes"));
    expect(off.toasts().map((t) => t.text)).toEqual(["Morning notes: 1/1 steps done"]);
    await off.tell();
    expect(off.toasts()).toHaveLength(1);
    expect(off.sched.has(SUMMARY.entry)).toBe(false);
  });
  it("is told by the host's schedule only, and a refresh of its dates tells nothing", async () => {
    const d = await setUp();
    await d.fire(await d.make("Morning notes"));
    await d.tell({ calendarRefresh: true });
    expect(d.toasts()).toEqual([]);
    const agent = { ...d.ctx, actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" } } as typeof d.ctx;
    await expect(worker["recipes.routine.fire.v1"]({ routineId: "x", summary: true }, agent)).rejects.toThrow(/Only Recipes/);
  });
});
