// Trail (Labs): what Creative reads from a hand-off's trail, by the ways back it already takes.
import { describe, expect, it } from "vitest";
import { checkBack, sessionHere, sessionTrail, trailLab, type HereRoom } from "../src/trail";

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

describe("Who is in a session now (work.here.creative)", () => {
  const peer = (id: string, hue: number, session = `${id}-1`) => ({ id, name: id, role: "member" as const, hue, session, at: NOW });
  const room = (o: Partial<HereRoom> = {}): HereRoom => ({
    status: "live", presence: () => [], freshPresence: () => [peer("u1", 1), peer("me", 3), peer("u2", 6), peer("u3", 0), peer("u4", 2)],
    scope: { self: { id: "me", name: "Me" } } as HereRoom["scope"], ...o,
  });
  const BACK = { session: "s1", title: "Spring launch", kind: "brainstorm" };

  it("counts the other people in a session open here, with the colours of the first three", () => {
    expect(sessionHere(BACK, new Map([["s1", room()]]), NOW)).toEqual({ count: 4, hues: [1, 6, 0], at: NOW });
  });
  it("answers nothing for a bad way back, a session not open here, or a room not ready", () => {
    const open = new Map([["s1", room()]]);
    expect(sessionHere({ ...BACK, kind: "party" }, open, NOW)).toBeNull();
    expect(sessionHere({ ...BACK, session: "s2" }, open, NOW)).toBeNull();
    expect(sessionHere(BACK, new Map([["s1", room({ status: "loading" })]]), NOW)).toBeNull();
  });
});
