import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { CALL_STANDS_MS, callTitle, parseWalkKey, stillCalling, walkCallProblem, walkCallRows, walkKey, type WalkCall } from "./walkthroughCall";
import { teamRoomProblem } from "./teamRoom";

const call = (over: Partial<WalkCall> = {}): WalkCall => ({ v: 1, room: "walkthrough-1f2e3d4c-5b6a", title: "Tour", at: 1_000, by: { id: "u1", name: "Asha" }, ...over });
const entry = (id: string, value: unknown, by: string): CollabEntry<unknown> => ({ id, value, seq: 1, by, at: 1 });

describe("a walkthrough open to the team", () => {
  it("is one entry for each presenter, in their own name", () => {
    expect(walkCallProblem("w:u1", call())).toBeNull();
    expect(teamRoomProblem("w:u1", call())).toBeNull();
    expect(walkCallProblem("p:u1", call())).toBeUndefined();
    for (const bad of [call({ room: "team-pages" }), call({ room: "walkthrough-../x" }), call({ title: "a\nb" }), call({ title: "" }), call({ by: { id: "u2", name: "Ben" } }), call({ v: 2 as 1 }), null])
      expect(walkCallProblem("w:u1", bad)).not.toBeNull();
  });
  it("counts only what its presenter wrote, and never the person's own", () => {
    const rows = walkCallRows([
      entry("w:u1", call(), "u1"), entry("w:u2", call({ by: { id: "u2", name: "Ben" } }), "u2"),
      entry("w:u3", call({ by: { id: "u3", name: "Cy" } }), "u9"), entry("w:u4", call(), "u1"), entry("p:x", call(), "u1"),
    ], "u2");
    expect(rows.map((r) => r.by.name)).toEqual(["Asha"]);
  });
  it("is not believed once nobody said it for a while", () => {
    expect(stillCalling({ at: 1_000 }, 1_000 + CALL_STANDS_MS - 1)).toBe(true);
    expect(stillCalling({ at: 1_000 }, 1_000 + CALL_STANDS_MS)).toBe(false);
    expect(stillCalling({ at: 1_000 + CALL_STANDS_MS }, 1_000)).toBe(false);
  });
  it("always has a title of one line", () => {
    expect(callTitle("  \n ")).toBe("Walkthrough");
    expect(callTitle(" The\nharbour ")).toBe("The harbour");
    expect(callTitle("x".repeat(500))).toHaveLength(120);
  });
});

describe("the key Mini names a walkthrough with", () => {
  it("comes back as it went", () => {
    const o = { room: "walkthrough-1f2e3d4c-5b6a", presenter: "acct/7 é" };
    const key = walkKey(o);
    expect(key && parseWalkKey(key)).toEqual(o);
  });
  it("holds nothing else", () => {
    for (const bad of ["", "walk/", "walk/team-pages/u1", "walk/walkthrough-a/", "walk/walkthrough-a/u1/more", "walk/walkthrough-a/%zz", "p1", `walk/walkthrough-a/${"x".repeat(200)}`])
      expect(parseWalkKey(bad)).toBeNull();
    expect(walkKey({ room: "team-pages", presenter: "u1" })).toBeNull();
    expect(walkKey({ room: "walkthrough-a", presenter: "é".repeat(60) })).toBeNull();
  });
});
