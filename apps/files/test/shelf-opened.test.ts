import { describe, expect, it } from "vitest";
import { checkOpening, clock, namesOf, openedWords, openings, type Who } from "../src/shelf/opened";
import type { Row, SharedFile } from "../src/shelf/shelf";

const file = { id: "f".repeat(20), name: "Plan.md", version: 2, by: { id: "u-amy", name: "Amy" } } as SharedFile;
const row = (id: string, version: number, at: number, over: Partial<Row> = {}): Row => ({ id, value: { v: 1, by: { id, name: id.slice(2) }, version, at }, by: id, at, seq: 1, ...over });
const who = (...ids: string[]): Who[] => ids.map((id, at) => ({ id: `u-${id}`, name: id, at }));

describe("who has opened a shared file", () => {
  it("believes only what a person says of themselves, and never counts who shared it", () => {
    const rows = [row("u-ben", 2, 20), row("u-priya", 2, 10), row("u-cleo", 1, 5), row("u-amy", 2, 1), row("u-dan", 2, 3, { by: "u-ben" }), row("u-eve", 3, 3), { ...row("u-f", 2, 3), value: { v: 1, by: { id: "u-ben", name: "Ben" }, version: 2, at: 3 } }];
    const out = openings(rows, file);
    expect([out.now.map((w) => w.name), out.before.map((w) => w.name)]).toEqual([["priya", "ben"], ["cleo"]]);
  });
  it("refuses what is no opening, and takes one a later Files says more in", () => {
    const good = { v: 1, by: { id: "u-ben", name: "Ben" }, version: 1, at: 5 };
    expect(checkOpening("u-ben", good)).toBeNull();
    expect(checkOpening("u-ben", { ...good, how: "saved" })).toBeNull();
    for (const bad of [null, { ...good, v: 2 }, { ...good, version: 0 }, { ...good, version: 1.5 }, { ...good, at: "now" }, { ...good, by: { id: "u-ben", name: "B\u202e" } }, { ...good, by: { id: "u-ben", name: " " } }]) expect(checkOpening("u-ben", bad)).not.toBeNull();
    expect(checkOpening("u-dan", good)).not.toBeNull();
  });
  it("goes by when Mini received it, not by the writer's clock", () => {
    expect(openings([row("u-ben", 2, 0, { at: 50, value: { v: 1, by: { id: "u-ben", name: "Ben" }, version: 2, at: 7_000_000_000_000 } })], file).now[0]?.at).toBe(50);
  });
  it("names three at most, and the person themselves last", () => {
    expect(namesOf(who("Ben"), undefined)).toBe("Ben");
    expect(namesOf(who("Ben", "Priya"), undefined)).toBe("Ben and Priya");
    expect(namesOf(who("Amy", "Ben", "Priya"), "u-Amy")).toBe("Ben, Priya and you");
    expect(namesOf(who("Amy", "Ben", "Priya", "Cleo", "Dan"), "u-Amy")).toBe("Ben, Priya and 3 others");
  });
  it("says nobody only to the person who shared it, and only once it is sure", () => {
    const none = { now: [], before: [] }, first = { ...file, version: 1 };
    expect(openedWords(none, first, "u-amy", true)).toBe("Nobody has opened it yet");
    expect(openedWords(none, first, "u-amy", false)).toBe("");
    expect(openedWords(none, first, "u-ben", true)).toBe("");
    expect(openedWords({ now: who("ben"), before: [] }, first, "u-ben", true)).toBe("");
    expect(openedWords({ now: who("ben"), before: who("cleo") }, file, "u-amy", true)).toBe("Opened by ben");
    expect(openedWords({ now: [], before: who("cleo") }, file, "u-amy", true)).toBe("Nobody has opened this version yet. Opened before the last update by cleo");
    expect(openedWords(none, file, "u-amy", true)).toBe("Nobody has opened this version yet");
    expect(openedWords({ now: who("ben"), before: who("cleo") }, file, "u-ben", true)).toBe("Opened before the last update by cleo");
  });
  it("gives the time today, and the day before that", () => {
    const now = new Date(2026, 11, 24, 18, 0).getTime();
    expect(clock(new Date(2026, 11, 24, 10, 42).getTime(), now)).toMatch(/^10[:.]42/);
    expect(clock(new Date(2026, 11, 20, 10, 42).getTime(), now)).toMatch(/Dec.*20.*10[:.]42|20.*Dec.*10[:.]42/);
    expect(clock(new Date(2025, 11, 20, 10, 42).getTime(), now)).toContain("2025");
  });
});
