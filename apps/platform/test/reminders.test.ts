// Reminders and timers as they are kept: finished, put off, passed over, paused and brought back, on a small stand-in for the host's
// timer and storage, with fixed clocks. TZ is the zone of the machine; the rules that a clock change could break take the zone as a value.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { minutesAhead, nextInDays, nextOnDays, wallAt } from "@mini/types/reminderDays";
import { goingTimer, laterAt, laterTimes, longerTimer, moved, nextOf, onward, passed, pausedTimer, readKept, turnWatch, watched, type Kept } from "../src/reminderKeep";
import { addReminder, changeTimer, doneReminder, fireReminder, moveReminder, remindersOf, removeReminder, restoreReminder, setReminder, setWatch, startTimer, waitingOf } from "../src/reminders";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const BERLIN = "Europe/Berlin", clock = (t: number, zone = BERLIN) => { const w = wallAt(t, zone); return `${w.month + 1}-${w.date} ${Math.floor(w.minute / 60)}:${String(w.minute % 60).padStart(2, "0")}`; };

describe("across a clock change and midnight", () => {
  // Berlin goes back an hour on 25 October 2026 and forward on 28 March 2027.
  const at = (s: string) => Date.parse(s);
  it("a daily time stays on the clock, and days are counted by the calendar", () => {
    const sat = at("2026-10-24T09:00:00+02:00"), k: Kept = { text: "Walk", daily: "09:00", zone: BERLIN };
    const sun = nextOf(k, sat, sat, "UTC") ?? 0;
    expect([clock(sun), sun - sat, minutesAhead(sat, BERLIN), minutesAhead(sun, BERLIN)]).toEqual(["10-25 9:00", 25 * HOUR, 120, 60]);
    expect(clock(nextOnDays(at("2027-03-27T09:00:00+01:00"), 540, BERLIN))).toBe("3-28 9:00");
    expect(clock(nextInDays(sat, 2, BERLIN, sat))).toBe("10-26 9:00");
    // Mini was closed for a week: the next one is ahead, not each of those that passed.
    expect(clock(nextInDays(sat, 2, BERLIN, sat + 7 * DAY))).toBe("11-1 9:00");
  });
  it("a time the clocks skip still comes that day, once", () => {
    const next = nextOnDays(at("2027-03-27T12:00:00+01:00"), 150, BERLIN);
    expect(wallAt(next, BERLIN).date).toBe(28);
    expect(wallAt(nextOnDays(next, 150, BERLIN), BERLIN)).toMatchObject({ date: 29, minute: 150 });
  });
  it("on days of the week it finds the next of them, also over the end of a year", () => {
    const thu = at("2026-12-31T19:00:00+01:00");
    expect(clock(nextOnDays(thu, 19 * 60, BERLIN, [4]))).toBe("1-7 19:00");
    expect(clock(nextOnDays(thu - 1, 19 * 60, BERLIN, [4]))).toBe("12-31 19:00");
  });
  it("this evening is the next one, and tomorrow morning is after the coming midnight", () => {
    const late = at("2026-12-24T23:50:00+01:00"), small = at("2026-12-25T00:10:00+01:00");
    expect([laterAt("evening", late, BERLIN), laterAt("morning", late, BERLIN), laterAt("morning", small, BERLIN)].map((t) => clock(t))).toEqual(["12-25 18:00", "12-25 9:00", "12-26 9:00"]);
    expect(clock(laterAt("morning", at("2026-10-24T20:00:00+02:00"), BERLIN))).toBe("10-25 9:00");
    expect(laterAt("hour", late, BERLIN)).toBe(late + HOUR);
  });
  it("the person's own two times count, and one that is no evening or no morning leaves the usual one", () => {
    const noon = at("2026-12-24T12:00:00+01:00"), mine = laterTimes({ reminderEvening: "20:30", reminderMorning: "7:15" });
    expect([laterAt("evening", noon, BERLIN, mine), laterAt("morning", noon, BERLIN, mine)].map((t) => clock(t))).toEqual(["12-24 20:30", "12-25 7:15"]);
    const usual = { evening: 18 * 60, morning: 9 * 60 };
    expect(laterTimes({ reminderEvening: "18:00", reminderMorning: "09:00" })).toEqual(usual);
    for (const [e, m] of [[undefined, undefined], ["", ""], ["late", "soon"], ["25:00", "9:75"], [20, null], ["06:00", "21:00"]]) expect(laterTimes({ reminderEvening: e, reminderMorning: m })).toEqual(usual);
    expect(laterTimes(undefined)).toEqual(usual);
  });
});

describe("one time of a repeating one", () => {
  const NOW = Date.UTC(2026, 11, 24, 10), THU: Kept = { text: "Water plants", daily: "19:00", days: [4], zone: "UTC" }, shown = Date.UTC(2026, 11, 24, 19);
  it("let go by, it comes the week after and then as before", () => {
    const k = passed(THU, shown, NOW, "UTC");
    expect(k).toEqual({ ...THU, at: shown + 7 * DAY, from: shown + 7 * DAY });
    expect(passed(k as Kept, shown + 7 * DAY, NOW, "UTC")?.at).toBe(shown + 14 * DAY);
    expect(onward(k as Kept, shown + 7 * DAY, shown + 7 * DAY, "UTC")).toEqual(THU);
  });
  it("moved to before its time, that time does not come as well", () => {
    const k = moved(THU, shown, NOW + HOUR);
    expect(onward(k, NOW + HOUR, NOW + HOUR, "UTC")).toEqual({ ...THU, at: shown + 7 * DAY, from: shown + 7 * DAY });
    // Moved to after it, the next is simply the next.
    expect(onward(moved(THU, shown, shown + 14 * HOUR), shown + 14 * HOUR, shown + 14 * HOUR, "UTC")).toEqual(THU);
  });
  it("on the last day of a month, moved into the next one, keeps its day", () => {
    const rent: Kept = { text: "Rent", at: Date.UTC(2026, 0, 31, 9), again: { repeats: "month", day: 31, minute: 540, zone: "UTC" } };
    const k = moved(rent, Date.UTC(2026, 0, 31, 9), Date.UTC(2026, 1, 1, 9));
    expect(onward(k, Date.UTC(2026, 1, 1, 9), Date.UTC(2026, 1, 1, 9), "UTC")).toEqual({ ...rent, at: Date.UTC(2026, 1, 28, 9) });
  });
  it("every two hours steps from the time it stood at", () => {
    const k: Kept = { text: "Drink", every: "2h" };
    expect(passed(k, NOW + MIN, NOW, "UTC")?.at).toBe(NOW + MIN + 2 * HOUR);
    expect(onward(k, NOW, NOW, "UTC")).toEqual(k);
  });
});

describe("timers and the stopwatch", () => {
  it("a pause keeps what is left however long it lasts, and more time grows the whole", () => {
    const t: Kept = { text: "Pasta", at: 10 * MIN, timer: 10 * MIN }, held = pausedTimer(t, 4 * MIN);
    expect(held).toEqual({ text: "Pasta", timer: 10 * MIN, left: 6 * MIN });
    expect(goingTimer(held, 3 * DAY)).toEqual({ text: "Pasta", timer: 10 * MIN, at: 3 * DAY + 6 * MIN });
    expect(longerTimer(held, MIN, 0)).toEqual({ text: "Pasta", timer: 11 * MIN, left: 7 * MIN });
    // Its time is up already: a minute more is a minute from now.
    expect(longerTimer(t, MIN, 12 * MIN).at).toBe(13 * MIN);
  });
  it("counts across pauses and keeps the time when started twice", () => {
    let w = turnWatch(null, "start", 1000);
    w = turnWatch(w, "start", 5000);
    w = turnWatch(turnWatch(w, "lap", 6000), "pause", 11_000);
    expect([watched(w, 90_000), w.laps]).toEqual([10_000, [5000]]);
    expect(watched(turnWatch(w, "start", 100_000), 101_000)).toBe(11_000);
    expect(turnWatch(w, "stop", 200_000)).toEqual({ on: false, from: null, kept: 0, laps: [], set: 200_000 });
  });
  it("reads only what it wrote", () => {
    for (const bad of [null, 4, {}, { text: "" }, [], { text: "x".repeat(301) }]) expect(readKept(bad)).toBeNull();
    expect(readKept({ text: "A", at: "soon", every: "often", daily: "25:00", timer: -1, junk: 1 })).toEqual({ text: "A" });
  });
});

/** The host's timer and storage, as far as reminders use them. */
function host() {
  const kv = new Map<string, unknown>(), rows = new Map<string, { id: string; action: string; input: { id: string }; describe: string; nextAt: number | null; tz?: number }>(), told: string[] = [];
  const cap = async (capability: string, op: string, a: Record<string, unknown>): Promise<unknown> => {
    if (capability === "notify") { told.push(String(a.text)); return {}; }
    if (capability === "storage.kv") {
      if (op === "get") return { value: structuredClone(kv.get(String(a.key)) ?? null) };
      if (op === "set") kv.set(String(a.key), structuredClone(a.value)); else kv.delete(String(a.key));
      return {};
    }
    const id = String(a.id);
    if (op === "list") return { schedules: [...rows.values()] };
    if (op === "remove") return { removed: rows.delete(id) };
    const now = Date.now(), daily = typeof a.daily === "string" ? a.daily : "", [, n = "0", unit = "m"] = /^(\d+)([mhd])?$/.exec(String(a.every ?? "")) ?? [];
    const step = Number(n) * (unit === "h" ? HOUR : unit === "d" ? DAY : MIN), minute = Number(daily.slice(0, 2)) * 60 + Number(daily.slice(3));
    const nextAt = a.enabled === false ? null : daily ? nextOnDays(now, minute, Number(a.tzOffsetMinutes ?? 0), a.days as number[] | undefined) : typeof a.every === "number" ? Math.floor(now / MIN) * MIN + step : now + step;
    const row = { id, action: String(a.action), input: a.input as { id: string }, describe: daily ? `Daily at ${daily}` : `every ${n}${unit}`, nextAt, ...(a.tzOffsetMinutes === undefined ? {} : { tz: Number(a.tzOffsetMinutes) }) };
    rows.set(id, row);
    return { schedule: row };
  };
  const as = (kind: string) => ({ actor: kind === "app" ? { kind, appId: "dev.mini.platform" } : { kind }, cap }) as unknown as WorkerCtx;
  return { kv, rows, told, ctx: as("user"), own: as("app") };
}
/** An Undo as the shell runs it. */
const back = (h: ReturnType<typeof host>, undo: { action: string; input: { id: string } } | null | undefined) => { expect(undo?.action).toBe("platform.reminder.restore.v1"); return restoreReminder(h.ctx, JSON.parse(JSON.stringify(undo?.input))); };

describe("through the actions", () => {
  const T0 = Date.UTC(2026, 11, 24, 10);
  let h: ReturnType<typeof host>;
  beforeEach(() => { vi.useFakeTimers({ now: T0 }); h = host(); });
  afterEach(() => { vi.useRealTimers(); });
  const list = async () => (await remindersOf(h.ctx)).map((r) => [r.id, r.when, r.nextAt] as const);

  it("a typed line is set with its time, and Undo takes it off again", async () => {
    const once = await addReminder(h.ctx, { text: "Call mum", when: { at: "2026-12-24T18:00:00.000Z", timeZone: "UTC" } });
    expect(once).toMatchObject({ text: "Call mum", when: "Once", nextAt: Date.UTC(2026, 11, 24, 18) });
    vi.setSystemTime(T0 + 1);
    const weekly = await addReminder(h.ctx, { text: "Water plants", when: { at: "2026-12-31T09:00:00.000Z", daily: "09:00", days: [4] } });
    expect(weekly).toMatchObject({ daily: "09:00", days: [4], nextAt: Date.UTC(2026, 11, 31, 9) });
    vi.setSystemTime(T0 + 2);
    const timer = await addReminder(h.ctx, { text: "Tea", when: { at: "2026-12-24T10:04:00.000Z", minutes: 4 } });
    expect(timer).toMatchObject({ timer: 4, nextAt: T0 + 2 + 4 * MIN });
    await back(h, weekly.undo); await back(h, timer.undo);
    expect((await list()).map(([id]) => id)).toEqual([once.id]);
    await expect(addReminder(h.ctx, { text: "Call mum" })).rejects.toThrow("Say when too");
  });

  it("done is done everywhere: a one-time one is off, one that repeats goes on and says when, and both come back", async () => {
    await setReminder(h.ctx, { id: "mum", text: "Call mum", at: "2026-12-24T18:00Z" });
    await setReminder(h.ctx, { id: "plants", text: "Water plants", daily: "19:00", days: [4], tzOffsetMinutes: 0 });
    await setReminder(h.ctx, { id: "drink", text: "Drink water", every: "2h" });
    const was = await list();
    const mum = await doneReminder(h.ctx, { id: "mum" }), plants = await doneReminder(h.ctx, { id: "plants" }), drink = await doneReminder(h.ctx, { id: "drink" });
    expect([mum.next, plants.next?.at, drink.next?.at]).toEqual([undefined, Date.UTC(2026, 11, 31, 19), T0 + 4 * HOUR]);
    expect(await list()).toEqual([["plants", "Daily at 19:00", Date.UTC(2026, 11, 31, 19)], ["drink", "2h", T0 + 4 * HOUR]]);
    vi.setSystemTime(T0 + MIN);
    for (const u of [mum.undo, plants.undo, drink.undo]) await back(h, u);
    expect(Object.fromEntries((await list()).map(([id, , at]) => [id, at]))).toEqual(Object.fromEntries(was.map(([id, , at]) => [id, at])));
    expect(await doneReminder(h.ctx, { id: "nothing" })).toEqual({ done: false, undo: null });
  });

  it("one that has come waits to be answered, also after a reload, and then no more", async () => {
    await setReminder(h.ctx, { id: "mum", text: "Call mum", at: "2026-12-24T18:00Z" });
    vi.setSystemTime(Date.UTC(2026, 11, 24, 18));
    expect(await fireReminder(h.ctx, { id: "mum", due: true })).toEqual({ shown: true });
    // The host's own timer comes for it too: it was shown already.
    expect(await fireReminder(h.own, { id: "mum" })).toEqual({ shown: false });
    expect([h.told, await list()]).toEqual([["Reminder: Call mum"], []]);
    expect(await waitingOf(h.ctx)).toEqual([{ id: "mum", text: "Call mum", at: Date.now() }]);
    const done = await doneReminder(h.ctx, { id: "mum" });
    expect(await waitingOf(h.ctx)).toEqual([]);
    await back(h, done.undo);
    expect(await waitingOf(h.ctx)).toHaveLength(1);
    // Put off instead, it is set again and waits no more.
    const later = await moveReminder(h.ctx, { id: "mum", to: "hour" });
    expect([await waitingOf(h.ctx), await list()]).toEqual([[], [["mum", "Once", Date.now() + HOUR]]]);
    await back(h, later.undo);
    expect([(await waitingOf(h.ctx)).length, await list()]).toEqual([1, []]);
    vi.setSystemTime(Date.now() + 13 * HOUR);
    expect(await waitingOf(h.ctx)).toEqual([]);
  });

  it("put off, it comes at the time the person set for this evening or tomorrow morning", async () => {
    await setReminder(h.ctx, { id: "mum", text: "Call mum", at: "2026-12-24T12:00Z" });
    const ctx = Object.assign(h.ctx, { settings: { reminderEvening: "20:30", reminderMorning: "07:15" } });
    expect((await moveReminder(ctx, { id: "mum", to: "evening" })).next.at).toBe(Date.UTC(2026, 11, 24, 20, 30));
    expect((await moveReminder(ctx, { id: "mum", to: "morning" })).next.at).toBe(Date.UTC(2026, 11, 25, 7, 15));
  });

  it("a habit never waits; a weekly one does, and put off it comes once more without losing its next", async () => {
    await setReminder(h.ctx, { id: "drink", text: "Drink water", every: "2h" });
    await setReminder(h.ctx, { id: "plants", text: "Water plants", daily: "19:00", days: [4], tzOffsetMinutes: 0 });
    vi.setSystemTime(Date.UTC(2026, 11, 24, 19));
    // As the host does: it moves its own repeat on, then runs it.
    const row = h.rows.get("reminder-plants"); if (row) row.nextAt = Date.UTC(2026, 11, 31, 19);
    await fireReminder(h.own, { id: "drink" }); await fireReminder(h.own, { id: "plants" });
    expect((await waitingOf(h.ctx)).map((c) => c.id)).toEqual(["plants"]);
    await moveReminder(h.ctx, { id: "plants", to: "hour" });
    vi.setSystemTime(Date.UTC(2026, 11, 24, 20));
    await fireReminder(h.own, { id: "plants" });
    expect(h.told.at(-1)).toBe("Reminder: Water plants");
    expect((await list()).find(([id]) => id === "plants")).toEqual(["plants", "Daily at 19:00", Date.UTC(2026, 11, 31, 19)]);
  });

  it("a computer that slept over one shows it once, and passes over a daily one from days ago", async () => {
    await setReminder(h.ctx, { id: "mum", text: "Call mum", at: "2026-12-24T18:00Z" });
    await setReminder(h.ctx, { id: "plants", text: "Water plants", daily: "19:00", tzOffsetMinutes: 0 });
    await doneReminder(h.ctx, { id: "plants" }); // stands at the 25th by itself now
    vi.setSystemTime(Date.UTC(2026, 11, 28, 8));
    expect(await fireReminder(h.ctx, { id: "mum", due: true })).toEqual({ shown: true });
    expect(await fireReminder(h.ctx, { id: "plants", due: true })).toEqual({ shown: false });
    expect(h.told).toEqual(["Reminder: Call mum"]);
    expect(await list()).toEqual([["plants", "Daily at 19:00", Date.UTC(2026, 11, 28, 19)]]);
  });

  it("several timers by name, each paused and made longer by itself, and stopped with a way back", async () => {
    const pasta = await startTimer(h.ctx, { name: "Pasta", minutes: 9 }) as { id: string };
    vi.setSystemTime(T0 + 1);
    const tea = await startTimer(h.ctx, { minutes: 3 }) as { id: string; text: string };
    expect(tea.text).toBe("3-minute timer is up");
    vi.setSystemTime(T0 + 4 * MIN);
    expect(await changeTimer(h.ctx, { id: pasta.id, do: "pause" })).toMatchObject({ nextAt: null, leftMs: 5 * MIN, timer: 9 });
    // Paused, nothing shows it, whoever asks.
    expect([await fireReminder(h.own, { id: pasta.id }), await fireReminder(h.ctx, { id: pasta.id, due: true })]).toEqual([{ shown: false }, { shown: false }]);
    vi.setSystemTime(T0 + 60 * MIN);
    await changeTimer(h.ctx, { id: pasta.id, do: "add", minutes: 1 });
    expect(await changeTimer(h.ctx, { id: pasta.id, do: "resume" })).toMatchObject({ nextAt: T0 + 66 * MIN, timer: 10 });
    const stopped = await removeReminder(h.ctx, { id: pasta.id });
    expect(stopped.removed).toBe(true);
    await back(h, stopped.undo);
    expect((await list()).find(([id]) => id === pasta.id)?.[2]).toBe(T0 + 66 * MIN);
    // Rung, it is started again with its whole length.
    await fireReminder(h.ctx, { id: tea.id, due: true });
    expect(await waitingOf(h.ctx)).toMatchObject([{ id: tea.id, timer: 3 * MIN }]);
    expect(await changeTimer(h.ctx, { id: tea.id, do: "again" })).toMatchObject({ nextAt: T0 + 63 * MIN });
    expect(await waitingOf(h.ctx)).toEqual([]);
    await expect(startTimer(h.ctx, { name: "Pasta" })).rejects.toThrow("Say how long");
  });

  it("the newer of two stopwatches counts, and a stopped one stays stopped", async () => {
    await startTimer(h.ctx, { name: "stopwatch" });
    vi.setSystemTime(T0 + 5_000);
    expect(await setWatch(h.ctx, { state: { on: true, from: T0 - 9_000, kept: 0, laps: [], set: T0 - 9_000 } })).toMatchObject({ from: T0 });
    await setWatch(h.ctx, { do: "stop" });
    expect(await setWatch(h.ctx, { state: { on: true, from: T0, kept: 0, laps: [], set: T0 } })).toMatchObject({ on: false });
    vi.setSystemTime(T0 + 9_000);
    expect(await setWatch(h.ctx, { state: { on: true, from: T0 + 8_000, kept: 0, laps: [], set: T0 + 8_000 } })).toMatchObject({ on: true, from: T0 + 8_000 });
  });
});
