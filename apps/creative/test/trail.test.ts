// Trail (Labs): what Creative reads from a hand-off's trail, by the ways back it already takes.
import { describe, expect, it } from "vitest";
import { checkBack, sessionTrail, trailLab } from "../src/trail";

const NOW = 1_700_000_000_000;
const handoff = (o: Record<string, unknown> = {}) => ({ handoff: { v: 1, id: "abc12345def", at: NOW, from: "canvas", title: "Launch board", cards: [], back: { go: "f1:2" }, ...o } });

describe("Trail in Creative", () => {
  it("is on only when Creative's own switch is", () => {
    expect(trailLab({ labsTrail: true })).toBe(true);
    expect(trailLab({ labsTrail: 1 })).toBe(false);
    expect(trailLab(undefined)).toBe(false);
  });

  it("checks each stop's way back by the rules Creative already uses", () => {
    expect(checkBack("creative", { session: "s1", title: "  Spring\\n launch ", kind: "brainstorm", votes: 4 })).toEqual({ session: "s1", title: "Spring\\n launch", kind: "brainstorm" });
    expect(checkBack("creative", { session: "S 1", title: "x", kind: "brainstorm" })).toBeUndefined();
    expect(checkBack("creative", { session: "s1", kind: "brainstorm" })).toBeUndefined();
    expect(checkBack("canvas", { go: "f1:2", board: "copy" })).toEqual({ go: "f1:2", board: "copy" });
    expect(checkBack("canvas", { go: "javascript:x" })).toBeUndefined();
    expect(checkBack("builder", { project: "p1" })).toEqual({ project: "p1" });
  });

  it("reads what arrived: unknown keys dropped, bad stops left out, never more than six, its sender last", () => {
    const t = sessionTrail(handoff({
      trail: [
        { from: "creative", title: "Spring launch", at: NOW - 10, back: { session: "s1", title: "Spring launch", kind: "brainstorm" }, people: ["Asha"] },
        { from: "creative", title: "Bad", at: NOW - 5, back: { session: "../x", title: "x", kind: "brainstorm" } },
      ],
    }));
    expect(t).toEqual([
      { from: "creative", title: "Spring launch", at: NOW - 10, back: { session: "s1", title: "Spring launch", kind: "brainstorm" } },
      { from: "canvas", title: "Launch board", at: NOW, back: { go: "f1:2" } },
    ]);
    expect(sessionTrail(handoff({ trail: Array.from({ length: 9 }, (_, i) => ({ from: "builder", title: `App ${i}`, at: i })) }))).toHaveLength(6);
    expect(sessionTrail({ session: "s1" })).toBeNull();
  });
});
