// What somebody new missed in the first steps, as rules: whose word counts, what still waits, and what is remembered as looked at.
import { describe, expect, it } from "vitest";
import { DONE_KEPT_MS, STEP_MAX } from "./firstSteps";
import { SEEN_ID, WAITING_MAX, missedTitle, missingId, missingValue, oldMissing, seenIn, seenValue, waitingIn } from "./stepsMissing";

const entry = (id: string, value: unknown, by = "ben", at = 5) => ({ id: missingId(id), value, seq: 1, by, at });
const said = (id: string, text: string, at = 5, name = "Ben") => entry(id, missingValue(text, name), "ben", at);

describe("what waits", () => {
  it("is what somebody wrote, oldest first, cut and cleaned, and nothing broken", () => {
    const all = waitingIn([said("b", "  The  logo\nfiles ", 9), said("a", "x".repeat(500), 2), entry("c", { v: 1, text: " " }), entry("d", "no"), entry("e", { v: 1, text: "?" }, ""), { ...said("f", "Other"), id: "steps-ben" }]);
    expect(all.map((m) => [m.id, m.text.length, m.who])).toEqual([["missing-a", STEP_MAX, { id: "ben", name: "Ben" }], ["missing-b", 14, { id: "ben", name: "Ben" }]]);
    expect(waitingIn(Array.from({ length: 50 }, (_, i) => said(String(i), "x", i)))).toHaveLength(WAITING_MAX);
  });
  it("goes when it was looked at, and comes back when that is taken back", () => {
    const room = [said("a", "Logo"), said("b", "VPN")], seen = { id: SEEN_ID, value: seenValue(room, ["missing-a"], true), seq: 4, by: "asha", at: 6 };
    expect([waitingIn([...room, seen]).map((m) => m.text), seenIn([...room, seen]).seq, seenIn(room).seq]).toEqual([["VPN"], 4, 0]);
    expect(seenValue([...room, seen], ["missing-a"], false)).toEqual({ v: 1, ids: [] });
    // What is not in the room any more is forgotten with it.
    expect(seenValue([room[1], seen], ["missing-b"], true)).toEqual({ v: 1, ids: ["missing-b"] });
  });
  it("is taken out after a long time, and what was looked at stays known", () => {
    const now = DONE_KEPT_MS * 2;
    expect(oldMissing([said("a", "Old", 1), said("b", "New", now - 1), { id: SEEN_ID, value: {}, seq: 1, by: "asha", at: 1 }], now).map((e) => e.id)).toEqual(["missing-a"]);
  });
});
it("says who missed how much", () => {
  const m = (id: string, name: string) => ({ id, who: { id: name, name }, text: "x", at: 1 });
  expect([[m("a", "Ben")], [m("a", "Ben"), m("b", "Ben")], [m("a", "Ben"), m("b", "Cal")]].map(missedTitle)).toEqual(["Ben missed something in your first steps", "Ben missed 2 things in your first steps", "2 new teammates missed something in your first steps"]);
});
