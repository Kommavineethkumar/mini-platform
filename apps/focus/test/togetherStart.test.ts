// A time to focus together begins: which times a person is in, and what the worker says in the island about them, once.
import { parseActivityCall } from "@mini/sdk/activities";
import type { WorkerCtx } from "@mini/sdk/worker";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { inValue } from "../src/focusTogether";
import { answerId, seriesId, type PlansEntry } from "../src/repeatPlans";
import { START_ALARM } from "../src/togetherStart";
import { AHEAD_MS, minuteOnce, nextLook, readTimes, timesOf, TIMES_KEY, TIMES_MAX } from "../src/togetherTimes";
import worker from "../src/worker";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
// A Wednesday.
const NOW = Date.parse("2026-06-03T12:00:00Z"), THREE = NOW + 3 * HOUR;
const one = (by: string, start: number, o: { tag?: string; words?: string; minutes?: number } = {}): PlansEntry =>
  ({ id: `${o.tag ?? "p1"}:${by}`, by, at: NOW - 1000, value: inValue({ start, minutes: o.minutes ?? 45, words: o.words ?? "" }, by) });
const series = (o: { skip?: string[]; days?: number[] } = {}): PlansEntry =>
  ({ id: seriesId("s1", "asha"), by: "asha", at: NOW - DAY, value: { at: 570, days: o.days ?? [1, 2, 3, 4, 5], zone: "UTC", first: "2026-06-01", minutes: 25, skip: o.skip ?? [], words: "Writing hour", name: "Asha" } });
const says = (by: string, v: { since?: string; days?: string[] }): PlansEntry => ({ id: answerId("s1", by), by, at: NOW - 1000, value: { of: "asha", days: [], name: by, ...v } });
const days = (e: PlansEntry[]) => timesOf(e, "me", NOW).map((t) => new Date(t.start).toISOString().slice(5, 16));

describe("the times a person is in", () => {
  it("are those they said they are in for, with how many more are", () => {
    expect(timesOf([one("me", THREE, { words: "Writing" }), one("ben", THREE, { words: "Writing" }), one("ben", THREE + HOUR, { tag: "p2" })], "me", NOW)).toEqual([{ start: THREE, end: THREE + 45 * MIN, words: "Writing", others: 1 }]);
    expect(timesOf([], "me", NOW)).toEqual([]);
  });
  it("hold every time of a week of a plan that repeats, without the days they or its planner left out", () => {
    const all = ["06-04T09:30", "06-05T09:30", "06-08T09:30", "06-09T09:30", "06-10T09:30"];
    expect(days([series(), says("me", { since: "2026-06-01" })])).toEqual(all);
    expect(days([series({ skip: ["2026-06-05"] }), says("me", { since: "2026-06-01", days: ["2026-06-09"] })])).toEqual([all[0], all[2], all[4]]);
    // In once.
    expect(days([series(), says("me", { days: ["2026-06-04"] })])).toEqual([all[0]]);
    expect(days([series(), says("ben", { since: "2026-06-01" })])).toEqual([]);
  });
  it("are read with care", () => {
    const t = { start: THREE, end: THREE + 45 * MIN, words: "Writing", others: 2, place: "w:a" };
    expect(readTimes([t, null, 7, { ...t, end: t.start }, { ...t, start: "soon" }, { ...t, start: NOW - DAY, end: NOW - HOUR }, { ...t, start: NOW + 2 * AHEAD_MS, end: NOW + 2 * AHEAD_MS + HOUR }], NOW)).toEqual([t]);
    expect(readTimes([{ ...t, words: "a\u202e\n b", others: -1, place: 4 }], NOW)).toEqual([{ start: t.start, end: t.end, words: "a b", others: 0 }]);
    expect(readTimes("none", NOW)).toEqual([]);
  });
  it("are looked at again when one begins, and when one that was said is nearly over", () => {
    const t = { start: THREE, end: THREE + 45 * MIN, words: "", others: 0 };
    expect(nextLook([t], undefined, NOW)).toBe(THREE);
    expect(nextLook([t], undefined, THREE)).toBeUndefined();
    expect(nextLook([t], THREE, THREE)).toBe(THREE + 36 * MIN);
    expect(minuteOnce(THREE)).toBe("0 15 3 6 *");
    expect(minuteOnce(THREE + 1)).toBe("1 15 3 6 *");
  });
});

function fake() {
  const store = new Map<string, unknown>(), alarms = new Map<string, Record<string, unknown>>(), island: Record<string, unknown>[] = [];
  const ctx = {
    actor: { kind: "user" }, context: { workspace: "w" }, settings: {}, log() {}, invoke: async () => ({}),
    async cap(id: string, op: string, args: Record<string, unknown>) {
      const key = args.key as string;
      if (id === "notify") { if (op === "activity") island.push(args); return {}; }
      if (id === "schedule") { if (op === "set") alarms.set(args.id as string, args); else alarms.delete(args.id as string); return {}; }
      if (op === "get") return { value: structuredClone(store.get(key)) };
      if (op === "set" || op === "setGuarded") { store.set(key, structuredClone(args.value)); return {}; }
      const { expected, replacement } = args as { expected: { value?: unknown }; replacement: { value: unknown } };
      const swapped = JSON.stringify(store.get(key)) === JSON.stringify(expected.value);
      if (swapped) store.set(key, structuredClone(replacement.value));
      return { swapped };
    },
  } as unknown as WorkerCtx;
  const together = () => island.filter((a) => a.id === "together");
  return { ctx, store, together, wakes: () => alarms.get(START_ALARM)?.cron, alarm: () => alarms.get(START_ALARM) };
}
const time = (start: number, o: object = {}) => ({ start, end: start + 45 * MIN, words: "Resignation letter", others: 2, ...o });
const tell = (c: WorkerCtx, times: unknown[], place = "w:team") => worker["focus.together.times.v1"]({ times, place, expectedWorkspace: "w" }, c);
const due = (c: WorkerCtx) => worker["focus.together.due.v1"]({}, c);

describe("the island says that it begins", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); });
  afterEach(() => { vi.useRealTimers(); });

  it("once, with one press that starts a block to the same end as everyone's", async () => {
    const f = fake();
    await tell(f.ctx, [time(THREE)]);
    expect(f.alarm()).toMatchObject({ cron: "0 15 3 6 *", tzOffsetMinutes: 0, action: "focus.together.due.v1", catchUp: true });
    expect(f.together()).toEqual([]);
    vi.setSystemTime(THREE + 400);
    expect(await due(f.ctx)).toEqual({ shown: true });
    const [said] = f.together();
    expect(said).toMatchObject({ op: "start", title: "Your time to focus is now", subtitle: "With 2 others", actions: [{ label: "Start", action: "focus.together.start.v1", input: { start: THREE, expectedWorkspace: "w" } }] });
    // Seen while Mini is locked: nothing of what it is for.
    expect(JSON.stringify(said)).not.toContain("Resignation");
    expect(parseActivityCall(said)).toMatchObject({ ok: true, ignored: [] });
    expect(manifest.actions.map((a) => a.id)).toEqual(expect.arrayContaining(["focus.together.start.v1", "focus.together.due.v1", "focus.together.times.v1"]));
    expect(await due(f.ctx)).toEqual({ shown: false });
    vi.setSystemTime(THREE + 10 * MIN + 400);
    await worker["focus.together.start.v1"]({ start: THREE, expectedWorkspace: "w" }, f.ctx);
    expect(f.store.get("focus.session")).toMatchObject({ title: "Resignation letter", durationMin: 35, status: "active" });
    expect(f.together().at(-1)).toMatchObject({ op: "end", dismissAfterMs: 0 });
  });
  it("later, when Mini was closed as it began, and not when it is nearly over", async () => {
    const f = fake();
    await tell(f.ctx, [time(THREE, { others: 1 })]);
    vi.setSystemTime(THREE + 20 * MIN);
    await due(f.ctx);
    expect(f.together()).toMatchObject([{ title: "Your time to focus has begun", subtitle: "With 1 other person" }]);
    expect(f.wakes()).toBe("36 15 3 6 *");
    vi.setSystemTime(THREE + 36 * MIN);
    await due(f.ctx);
    expect(f.together().at(-1)).toMatchObject({ op: "end" });
    expect(f.wakes()).toBeUndefined();
    await expect(worker["focus.together.start.v1"]({ start: THREE }, f.ctx)).rejects.toMatchObject({ code: "conflict", message: "That time is nearly over, or was called off." });
    const g = fake();
    await tell(g.ctx, [time(THREE + HOUR)]);
    vi.setSystemTime(THREE + HOUR + 40 * MIN);
    expect(await due(g.ctx)).toEqual({ shown: false });
  });
  it("not to someone whose block runs, then or when that block ends", async () => {
    const f = fake();
    vi.setSystemTime(THREE - 5 * MIN);
    await tell(f.ctx, [time(THREE)]);
    await worker["focus.session.start.v1"]({ minutes: 25 }, f.ctx);
    vi.setSystemTime(THREE + 400);
    expect(await due(f.ctx)).toEqual({ shown: false });
    await worker["focus.session.complete.v1"]({}, f.ctx);
    expect(await due(f.ctx)).toEqual({ shown: false });
    expect(f.together().filter((a) => a.op === "start")).toEqual([]);
  });
  it("and is taken away when they are out of it, or began a block in Focus", async () => {
    const f = fake();
    await tell(f.ctx, [time(THREE), time(THREE + DAY)]);
    vi.setSystemTime(THREE + 400);
    await due(f.ctx);
    await tell(f.ctx, [time(THREE), time(THREE + DAY)]);
    expect(f.together()).toHaveLength(1);
    await tell(f.ctx, [time(THREE + DAY)]);
    expect(f.together().at(-1)).toMatchObject({ op: "end" });
    expect(f.wakes()).toBe("0 15 4 6 *");
    vi.setSystemTime(THREE + DAY + 400);
    await due(f.ctx);
    expect(f.together().at(-1)).toMatchObject({ op: "start" });
    await worker["focus.session.start.v1"]({ minutes: 25, title: "Else" }, f.ctx);
    expect(f.together().at(-1)).toMatchObject({ op: "end" });
  });
  it("for each place of a workspace: one does not take the times of another", async () => {
    const f = fake();
    await tell(f.ctx, [time(THREE)], "j:launch");
    await tell(f.ctx, [time(THREE + HOUR)], "w:team");
    expect(f.store.get(TIMES_KEY)).toMatchObject({ times: [{ start: THREE, place: "j:launch" }, { start: THREE + HOUR, place: "w:team" }] });
    await tell(f.ctx, [], "j:launch");
    expect(f.wakes()).toBe("0 16 3 6 *");
    await tell(f.ctx, Array.from({ length: 60 }, (_, i) => time(THREE + i * MIN)), "w:team");
    expect((f.store.get(TIMES_KEY) as { times: unknown[] }).times).toHaveLength(TIMES_MAX);
  });
  it("refuses times for a workspace that is not in front any more", async () => {
    await expect(worker["focus.together.times.v1"]({ times: [], expectedWorkspace: "other" }, fake().ctx)).rejects.toThrow("Workspace changed");
  });
});
