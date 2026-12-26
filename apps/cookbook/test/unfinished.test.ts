import { describe, expect, it } from "vitest";
import { placesOut, readPlaces, readWritten, WRITTEN_MS, writtenKey } from "../src/unfinished";

const NOW = Date.UTC(2026, 11, 25), start = { name: "", serves: 4, minutes: null, ingredients: "", steps: "", tags: "", notes: "", source: "" };
const dal = { at: NOW - 1000, start, d: { ...start, name: "Dal", ingredients: "200 g lentils\n2 on" }, text: "", reading: false, wasPasted: false };

describe("a dish that is being written", () => {
  it("comes back as it was typed", () => {
    const { at: _, ...rest } = dal;
    expect(readWritten(dal, NOW)).toEqual(rest);
    expect(readWritten({ ...dal, d: start, text: "Dal\n200 g lentils", reading: true }, NOW)).toMatchObject({ text: "Dal\n200 g lentils", reading: true });
  });
  it("is nothing when nothing was typed, when it is two weeks old, or when it cannot be understood", () => {
    expect(readWritten({ ...dal, d: start }, NOW)).toBeNull();
    expect(readWritten(dal, NOW + WRITTEN_MS)).toBeNull();
    for (const raw of [null, 5, "x", [], {}, { at: NOW }, { ...dal, d: null }, { ...dal, at: "now" }]) expect(readWritten(raw, NOW)).toBeNull();
    expect(readWritten({ ...dal, d: { name: 5, serves: "4" } }, NOW)?.d).toEqual({ ...start, serves: null });
  });
  it("is kept for each dish on its own", () => { expect([writtenKey(), writtenKey("a1")]).toEqual(["open:dish:new", "open:dish:a1"]); });
});

describe("the place while cooking", () => {
  const place = { day: "2026-12-25", ticked: new Set([0, 2]), step: 1, all: false, timers: [{ id: "t1", step: 1, minutes: 10, at: NOW }, { id: "t2", step: 0, minutes: 5, at: NOW, left: 90_000 }], servings: 6, name: "Dal", steps: 3 };
  it("goes out and comes back the same", () => {
    const out = JSON.parse(JSON.stringify(placesOut(new Map([["a1", place]]), "2026-12-25")));
    expect(readPlaces(out, "2026-12-25")).toEqual(new Map([["a1", place]]));
  });
  it("is only today's", () => {
    expect(placesOut(new Map([["a1", place]]), "2026-12-26")).toEqual({});
    expect(readPlaces({ a1: { ...place, ticked: [0] } }, "2026-12-26").size).toBe(0);
  });
  it("reads the timers of a place kept before they had a name in Mini", () => {
    expect(readPlaces({ a1: { day: "2026-12-25", ticked: [], step: 1, all: false, timers: { 1: { 10: NOW } } } }, "2026-12-25").get("a1")?.timers).toEqual([{ id: "", step: 1, minutes: 10, at: NOW }]);
  });
  it("leaves out what makes no sense", () => {
    expect(readPlaces({ a: 5, b: { day: "2026-12-25", ticked: [1, "2", -1, 1.5], step: -3, timers: { 0: { 5: "soon" } }, servings: 0.5, name: 7 }, c: { day: "2026-12-25", timers: [{ step: 1 }, 5] } }, "2026-12-25")).toEqual(new Map([["b", { day: "2026-12-25", ticked: new Set([1]), step: 0, all: false, timers: [] }], ["c", { day: "2026-12-25", ticked: new Set(), step: 0, all: false, timers: [] }]]));
    for (const raw of [null, 5, [], "x"]) expect(readPlaces(raw, "2026-12-25").size).toBe(0);
  });
});
