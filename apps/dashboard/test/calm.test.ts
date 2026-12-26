import { describe, expect, it } from "vitest";
import { baseFor, calmLine, digestOf, marksOf, parseCalm } from "../src/core/calm";
import type { WidgetData, WidgetRef } from "../src/core/types";

const APP: WidgetRef = { t: "app", app: "a", widget: "w" };
const at = (h: number, m = 0, day = 14) => new Date(2026, 0, day, h, m).getTime();
const same = (a: WidgetData, b: WidgetData) => digestOf(APP, a) === digestOf(APP, b);
const list = (o: Partial<NonNullable<WidgetData["items"]>[number]>, top: Partial<WidgetData> = {}): WidgetData => ({ kind: "list", items: [{ title: "Report", ...o }], ...top });

describe("what counts as the same", () => {
  it("not the time it was read, nor words that only move with the clock", () => {
    expect(same(list({}, { updatedAt: 1 }), list({}, { updatedAt: 2 }))).toBe(true);
    expect(same(list({ subtitle: "Synced 5 min ago" }), list({ subtitle: "Synced 1 h 20 min ago" }))).toBe(true);
    expect(same(list({ subtitle: "Synced just now" }), list({ subtitle: "Synced 2m ago" }))).toBe(true);
    expect(same(list({ badge: "in 25 min", time: 100 }), list({ badge: "in 5 min", time: 100 }))).toBe(true);
    expect(same(list({ title: "x", glance: 1 } as never, { glance: { text: "Next in 5 min" } }), list({ title: "x" }))).toBe(true);
  });

  it("errs toward changed: a new row, a moved time, a number, a count of minutes, days, a colour", () => {
    expect(same(list({}), list({ title: "Report 2" }))).toBe(false);
    expect(same(list({ badge: "in 25 min", time: 100 }), list({ badge: "in 5 min", time: 200 }))).toBe(false);
    expect(same(list({ badge: "in 25 min" }), list({ badge: "in 5 min" }))).toBe(false);
    expect(same(list({ badge: "in 3 days", time: 1 }), list({ badge: "in 5 days", time: 1 }))).toBe(false);
    expect(same(list({ subtitle: "25 min of focus" }), list({ subtitle: "50 min of focus" }))).toBe(false);
    expect(same(list({ tint: "ok" }), list({ tint: "danger" }))).toBe(false);
    expect(same({ kind: "metric", value: "5 min ago" }, { kind: "metric", value: "9 min ago" })).toBe(false);
    expect(same({ kind: "table", columns: ["a"], rows: [[1]] }, { kind: "table", columns: ["a"], rows: [[2]] })).toBe(false);
    expect(same({ kind: "chart", series: [{ name: "a", points: [[1, 1]] }] }, { kind: "chart", series: [{ name: "a", points: [[1, 2]] }] })).toBe(false);
    expect(same({ kind: "progress", progress: { value: 1, max: 4 } }, { kind: "progress", progress: { value: 2, max: 4 } })).toBe(false);
  });

  it("built-ins by what they hold; none for those with nothing of their own, or a part that failed", () => {
    const b = (id: string, d: unknown) => digestOf({ t: "builtin", id }, d);
    for (const id of ["greeting", "links", "clock"]) expect(b(id, {})).toBeNull();
    expect(digestOf({ t: "action", app: "a", action: "b", label: "c" }, {})).toBeNull();
    expect(b("activity", { rows: [{ id: "1", at: 1 }] })).toBe(b("activity", { rows: [{ id: "1", at: 2 }] }));
    expect(b("activity", { rows: [{ id: "2" }, { id: "1" }] })).not.toBe(b("activity", { rows: [{ id: "1" }] }));
    expect(b("needs-you", { ok: false, runs: [] })).toBeNull();
    expect(b("needs-you", { ok: true, requests: [], runs: [{ id: "r", status: "running" }] })).not.toBe(b("needs-you", { ok: true, requests: [], runs: [{ id: "r", status: "done" }] }));
    const src = (error?: string) => ({ requests: { ok: true, requests: [] }, runs: [], bots: { installed: true, ...(error ? { error } : {}) }, now: at(9) });
    expect(b("today", src())).not.toBeNull();
    expect(b("today", src("It failed."))).toBeNull();
  });
});

describe("what a look is compared with", () => {
  const seen = { at: at(10), tiles: { a: "1" } }, base = { at: at(8), tiles: { a: "0" } };
  it("the last one today; a short absence is the same look; yesterday never counts", () => {
    expect(baseFor({ on: true, base, seen }, at(10, 5))).toEqual(seen);
    expect(baseFor({ on: true, base, seen }, at(10) + 5000)).toEqual(base);
    expect(baseFor({ on: true, base, seen }, at(9, 0, 15))).toBeNull();
    expect(baseFor({ on: true, base, seen: { ...seen, at: at(23, 59) } }, at(0, 0, 15) + 1000)).toBeNull();
    expect(baseFor({ on: true, base: null, seen: { ...seen, at: at(12) } }, at(11))).toBeNull();
  });

  it("marks only tiles that were there, and the line says no more than that", () => {
    const m = marksOf(seen, new Map([["a", "1"], ["b", "2"]]));
    expect([...m]).toEqual([["a", "same"]]);
    expect(marksOf(null, new Map([["a", "1"]])).size).toBe(0);
    expect(marksOf(seen, new Map([["constructor", "1"]])).size).toBe(0);
    expect(calmLine(null, m, false)).toBe("First look today, so nothing to compare with yet");
    expect(calmLine(seen, m, false)).toMatch(/^No changes seen since you looked at 10/);
    expect(calmLine(seen, m, true)).toMatch(/^Comparing with/);
    expect(calmLine(seen, new Map([["a", "changed"]]), true)).toMatch(/^1 changed since/);
  });

  it("reads storage strictly", () => {
    expect(parseCalm(7)).toEqual({ on: false, base: null, seen: null });
    expect(parseCalm({ on: 1, base: { at: "x" }, seen: { at: 5, tiles: { a: "ok1", b: "<b>", c: 4 } } })).toEqual({ on: false, base: null, seen: { at: 5, tiles: { a: "ok1" } } });
  });
});
