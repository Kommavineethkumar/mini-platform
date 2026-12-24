import { describe, expect, it } from "vitest";
import type { CrossHit } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import { must } from "../../testSupport";
import { NO_PICKS, PICKS_MAX, drop, extend, foundOf, pickAll, pointerRests, refreshed, spanTo, toggle, type Picks, type Rows } from "./pickState";

const hit = (id: string, o: Partial<CrossHit> = {}): CrossHit => ({ id, kind: "note", title: id, appId: "a", ref: id, ...o });
const [a, b, c, d] = ["a", "b", "c", "d"].map((x) => hit(x)) as [CrossHit, CrossHit, CrossHit, CrossHit];
/** A command stands between b and c. */
const rows: Rows = [a, b, null, c, d];
const ids = (p: Picks) => p.held.map((h) => h.id).join("");
const step = (p: Picks, at: number, dir: 1 | -1) => must(extend(p, rows, at, dir), "a range");

describe("what can be picked", () => {
  it("is what an app was found to have, never a command, an app or a setting", () => {
    const row = (kind: string, data?: unknown) => ({ id: "x", kind, title: "x", data }) as PaletteItem;
    expect(foundOf(row("note", a))).toBe(a);
    for (const no of [row("view", { command: "x" }), row("app", { appId: "a" }), row("action", { id: "x", appId: "a" }), row("setting"), undefined]) expect(foundOf(no)).toBeNull();
  });
});

describe("a range", () => {
  it("grows from the selected row, steps over what cannot be picked, and shrinks again on the way back", () => {
    let s = step(NO_PICKS, 1, 1);
    expect([ids(s.picks), s.at]).toEqual(["bc", 3]);
    s = step(s.picks, s.at, 1);
    expect(ids(s.picks)).toBe("bcd");
    s = step(s.picks, s.at, -1);
    expect([ids(s.picks), s.at]).toEqual(["bc", 3]);
    s = step(step(s.picks, s.at, -1).picks, 1, -1);
    expect(ids(s.picks)).toBe("ab");
  });
  it("keeps what was held before it began", () => {
    const s = step(toggle(NO_PICKS, d), 0, 1);
    expect(ids(s.picks)).toBe("dab");
    expect(ids(step(s.picks, s.at, -1).picks)).toBe("da");
  });
  it("at the end of the list picks the row it is on", () => {
    const s = step(NO_PICKS, 4, 1);
    expect([ids(s.picks), s.at]).toEqual(["d", 4]);
  });
  it("does not begin on a row that cannot be picked", () => { expect(extend(NO_PICKS, rows, 2, 1)).toBeNull(); });
  it("goes straight to a row with a press on it", () => { expect(ids(spanTo(toggle(NO_PICKS, d), rows, 4, 1))).toBe("dbc"); });
});

describe("what is held", () => {
  it("is taken in and let go one at a time", () => {
    const p = toggle(toggle(NO_PICKS, a), b);
    expect(ids(p)).toBe("ab");
    expect(ids(toggle(p, a))).toBe("b");
    expect(ids(drop(p, "b"))).toBe("a");
    expect(drop(p, "z")).toBe(p);
  });
  it("has a limit, and past it nothing changes", () => {
    const many = Array.from({ length: PICKS_MAX + 5 }, (_, i) => hit(`n${i}`)), full = pickAll(NO_PICKS, many);
    expect(full.held).toHaveLength(PICKS_MAX);
    expect(toggle(full, a)).toBe(full);
  });
  it("takes the newer facts of a thing found again, and keeps them when a row says less", () => {
    const moved = hit("a", { facts: { column: "done" } }), bare = hit("a");
    const p = refreshed(toggle(NO_PICKS, a), [moved]);
    expect(p.held[0]).toBe(moved);
    expect(refreshed(p, [bare])).toBe(p);
    expect(refreshed(p, [b])).toBe(p);
  });
});

describe("the pointer", () => {
  it("rests while only the list moves under it", () => {
    expect(pointerRests({ isTrusted: true, movementX: 0, movementY: 0 })).toBe(true);
    expect(pointerRests({ isTrusted: true, movementX: 0, movementY: -1 })).toBe(false);
    expect(pointerRests({ isTrusted: false, movementX: 0, movementY: 0 })).toBe(false);
  });
});
