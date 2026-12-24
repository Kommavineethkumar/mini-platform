import { describe, expect, it } from "vitest";
import { admit, BACKGROUND_LIMITS as L, current, dayOf, emptyLedger, finished, nextCheckAt, overLimit, restBefore, started, type Conditions, type Ledger } from "./backgroundLimits";

const NOW = new Date(2026, 11, 24, 10, 2, 0).getTime();
const MIN = 60_000;
const calm: Conditions = { power: "plugged", pressure: "normal", availableMemoryBytes: 8 * 1024 ** 3, cpuUsedPct: 10 };
const ask = { dueAt: NOW };
const why = (l: Ledger, c: Conditions, a = ask, now = NOW) => { const v = admit(l, a, now, c); return v.go ? "go" : v.why; };

describe("admit", () => {
  it("lets a page load on a calm computer, and when nothing is known about it", () => {
    expect(admit(emptyLedger(NOW), ask, NOW, calm)).toEqual({ go: true, loadMs: L.loadMs, loadBytes: L.loadBytes });
    expect(admit(emptyLedger(NOW), ask, NOW).go).toBe(true);
    expect(admit(emptyLedger(NOW), ask, NOW, { availableMemoryBytes: Number.NaN, cpuUsedPct: Number.NaN }).go).toBe(true);
  });

  it("keeps to one page at a time until that page is closed", () => {
    const open = started(emptyLedger(NOW), "a", NOW);
    expect(why(open, calm)).toBe("open");
    expect(why(finished(open, "a", NOW, 1000), calm)).toBe("go");
  });

  it("lets go of a page left open by a Mini that quit", () => {
    const open = started(emptyLedger(NOW), "a", NOW);
    expect(why(open, calm, ask, NOW + 2 * MIN)).toBe("open");
    expect(why(open, calm, ask, NOW + 3 * MIN)).toBe("go");
  });

  it("waits while memory is short, also for a check the person asked for", () => {
    for (const c of [{ ...calm, pressure: "warning" as const }, { ...calm, pressure: "critical" as const }, { ...calm, availableMemoryBytes: L.freeMemoryBytes - 1 }]) {
      expect(why(emptyLedger(NOW), c)).toBe("memory");
      expect(admit(emptyLedger(NOW), { dueAt: NOW, byPerson: true }, NOW, c).go).toBe(false);
    }
  });

  it("waits while background work is paused or the battery is being saved, but not for the person", () => {
    for (const [c, reason] of [[{ ...calm, paused: true }, "paused"], [{ ...calm, power: "saving" as const }, "saving"]] as const) {
      expect(why(emptyLedger(NOW), c)).toBe(reason);
      expect(admit(emptyLedger(NOW), { dueAt: NOW, byPerson: true }, NOW, c).go).toBe(true);
    }
    expect(why(emptyLedger(NOW), { ...calm, power: "battery" })).toBe("go");
  });

  it("waits for a busy processor, but not for ever", () => {
    const busy = { ...calm, cpuUsedPct: 95 };
    expect(why(emptyLedger(NOW), busy)).toBe("busy");
    expect(why(emptyLedger(NOW), busy, { dueAt: NOW - L.lateMs })).toBe("go");
  });

  it("stops for the day once the day's data is used, and starts again the next day", () => {
    const l = { ...emptyLedger(NOW), bytes: L.dayBytes };
    const v = admit(l, ask, NOW, calm);
    expect(v).toEqual({ go: false, why: "data", retryAt: new Date(2026, 11, 25).getTime() });
    if (!v.go) expect(admit(l, ask, v.retryAt, calm).go).toBe(true);
  });

  it("gives the last load of the day only what is left", () => {
    expect(admit({ ...emptyLedger(NOW), bytes: L.dayBytes - 500 }, ask, NOW, calm)).toMatchObject({ go: true, loadBytes: 500 });
  });

  it("always names a later moment to ask again", () => {
    const holds = [{ paused: true }, { power: "saving" }, { pressure: "warning" }, { cpuUsedPct: 99 }] as Conditions[];
    for (const c of holds) { const v = admit(emptyLedger(NOW), ask, NOW, c); expect(!v.go && v.retryAt > NOW).toBe(true); }
  });
});

describe("the ledger", () => {
  it("counts loads and data, and an unknown size as a full load", () => {
    let l = finished(started(emptyLedger(NOW), "a", NOW), "a", NOW, 1234);
    expect(l).toEqual({ day: "2026-12-24", bytes: 1234, loads: 1, open: [] });
    l = finished(started(l, "b", NOW), "b", NOW);
    expect(l.bytes).toBe(1234 + L.loadBytes);
    expect(l.loads).toBe(2);
  });

  it("starts at zero on a new day but still knows the page that is open over midnight", () => {
    const late = new Date(2026, 11, 24, 23, 59, 55).getTime();
    const l = current(started({ ...emptyLedger(late), bytes: 99 }, "a", late), late + 10_000);
    expect(l).toEqual({ day: "2026-12-25", bytes: 0, loads: 0, open: [{ id: "a", startedAt: late }] });
  });

  it("lets go of a load that seems to start in the future (the clock was set back)", () => {
    expect(current(started(emptyLedger(NOW), "a", NOW + 3_600_000), NOW).open).toEqual([]);
  });

  it("names the person's own day", () => { expect(dayOf(new Date(2026, 0, 5, 0, 0, 1).getTime())).toBe("2026-01-05"); });
});

describe("overLimit", () => {
  it("closes a page that takes too long or brings too much", () => {
    expect(overLimit({ startedAt: NOW, bytes: L.loadBytes }, NOW + L.loadMs - 1)).toBeUndefined();
    expect(overLimit({ startedAt: NOW }, NOW + L.loadMs)).toBe("time");
    expect(overLimit({ startedAt: NOW, bytes: L.loadBytes + 1 }, NOW)).toBe("data");
    expect(overLimit({ startedAt: NOW, bytes: 600 }, NOW, { loadMs: 1000, loadBytes: 500 })).toBe("data");
  });
});

describe("restBefore", () => {
  it("leaves the last page time to give its memory back", () => {
    expect(restBefore(NOW, NOW)).toBe(L.restMs);
    expect(restBefore(NOW, NOW + 5_000)).toBe(L.restMs - 5_000);
    expect(restBefore(NOW, NOW + L.restMs)).toBe(0);
  });
  it("waits for nothing when no page was closed, or the clock was set back", () => {
    expect(restBefore(undefined, NOW)).toBe(0);
    expect(restBefore(NOW + 60_000, NOW)).toBe(0);
  });
});

describe("nextCheckAt", () => {
  const gap = (every: number, opts = {}) => nextCheckAt(NOW, every, opts) - NOW;

  it("never comes sooner than allowed, and less often on the battery", () => {
    expect(gap(MIN)).toBeGreaterThanOrEqual(L.everyMs);
    expect(gap(Number.NaN)).toBeGreaterThanOrEqual(L.everyMs);
    expect(gap(MIN, { power: "battery" })).toBeGreaterThanOrEqual(L.everyOnBatteryMs);
    expect(gap(24 * 60 * MIN, { power: "battery" })).toBeLessThan(24 * 60 * MIN + L.slotMs);
  });

  it("puts pages checked at different minutes on shared marks", () => {
    const due = Array.from({ length: 60 }, (_, i) => nextCheckAt(NOW + i * 5_000, 60 * MIN));
    expect(due.every((d) => d % L.slotMs === 0)).toBe(true);
    expect(new Set(due).size).toBeLessThanOrEqual(2);
  });

  it("asks a failing page less often, up to once a day, and never makes a weekly page come sooner", () => {
    expect(gap(60 * MIN, { failures: 1 })).toBeGreaterThanOrEqual(120 * MIN);
    expect(gap(60 * MIN, { failures: 50 })).toBeLessThan(L.backOffMs + L.slotMs);
    const week = 7 * 24 * 60 * MIN;
    expect(gap(week, { failures: 3 })).toBeGreaterThanOrEqual(week);
  });
});

describe("many watches together", () => {
  it("200 hourly watches stay within one page at a time and the day's data", () => {
    let l = emptyLedger(NOW), now = NOW, most = 0;
    const queue = Array.from({ length: 200 }, (_, i) => ({ id: `w${i}`, dueAt: NOW }));
    const end = new Date(2026, 11, 25).getTime();
    for (;;) {
      const next = queue.sort((a, b) => a.dueAt - b.dueAt)[0];
      if (!next) break;
      now = Math.max(now, next.dueAt);
      if (now >= end) break;
      const v = admit(l, next, now, calm);
      if (!v.go) { next.dueAt = v.retryAt; continue; }
      l = started(l, next.id, now);
      most = Math.max(most, l.open.length);
      now += 6_000;
      l = finished(l, next.id, now, 2_000_000);
      next.dueAt = nextCheckAt(now, 60 * MIN);
      expect(l.bytes).toBeLessThanOrEqual(L.dayBytes);
    }
    expect(most).toBe(1);
    expect(l.loads).toBe(250);
  });
});

