// What the team left, as sentences to hear: said as a person would, bounded, and nothing in it read letter by letter.
import { describe, expect, it } from "vitest";
import { handoffToHear, inOrder, isNews, messageToHear, withHeard, type ToHear } from "../src/core/listenNew";
import { readHandoffs, type RoomEntry } from "../src/core/teamHandoff";
import type { TeamMessage } from "../src/core/teamSay";

const message = (text: string, more: Partial<TeamMessage> = {}): TeamMessage => ({ key: "t~kim~a", by: "Kim", mine: false, at: 1, text, to: "", forMe: false, waiting: false, answers: [], ...more });
const says = (h: ToHear) => h.sentences.map((s) => s.say).filter(Boolean);
const heard = (text: string) => says(messageToHear(message(text))).join(" ");
const entry = (id: string, value: unknown, by = "kim", seq = 1): RoomEntry => ({ id, value, by, seq, at: 1000 + seq });
const handoff = (value: object, ...more: RoomEntry[]) => { const [h] = readHandoffs([entry("h~kim~k1", { v: 1, by: "Kim", title: "Friday notes", summary: [], questions: [], tasks: [], ...value }), ...more], "sam", 5000); if (!h) throw new Error("no handoff"); return h; };

describe("words no voice should spell out", () => {
  it.each([
    ["See https://docs.example.com/a/b?c=d#e, then call me.", "See a link to docs.example.com, then call me."],
    ["Open mini://open?app=x&item=y now", "Open a link now"],
    ["It is on www.example.com.", "It is on a link to example.com."],
    ["Read [the plan](https://example.com/x) first", "Read the plan first"],
    ["Run `npm run build -- --all` and tell `Lee`", "Run some code and tell Lee"],
    ["```const a = 1; b(a)``` broke", "some code broke"],
    ["Fixed in a577868e5 today", "Fixed in an ID today"],
    ["Order 550e8400-e29b-41d4-a716-446655440000 is late", "Order an ID is late"],
    ["Ticket 123456789012345", "Ticket a long number"],
    [`Key ${"ab/".repeat(20)}`, "Key something long"],
    ["Look at apps/voice/src/ui/useListen.ts again", "Look at useListen.ts again"],
    ["On 24/12/2026 at 10:30, launch2026 and and/or, call 044-1234-5678", "On 24/12/2026 at 10:30, launch2026 and and/or, call 044-1234-5678"],
    ["**Bold** <b>words</b> stay", "Bold words stay"],
    ["விடுமுறை நாளை தொடங்குகிறது", "விடுமுறை நாளை தொடங்குகிறது"],
  ])("%s", (text, want) => { expect(heard(text)).toBe(want); });

  it("says that there are no words where there are only pictures, and whose it is", () => {
    const h = messageToHear(message("👍👍", { by: "https://evil.example/x", forMe: true }));
    expect(says(h)).toEqual(["There are no words in it to read aloud."]); expect(h.lead).toBe("From a link to evil.example, for you. ");
  });
  it("takes no longer for a hostile text", () => {
    const t = Date.now();
    for (const x of ["a/".repeat(1000), "`".repeat(2000), "a1".repeat(1000), "[".repeat(2000), "www.".repeat(500)]) messageToHear(message(x));
    expect(Date.now() - t).toBeLessThan(500);
  });
});

describe("a handoff, told", () => {
  it("leaves out what is answered and taken, and says so when nothing is left", () => {
    const value = { questions: [{ id: "q1", text: "Who?" }, { id: "q2", text: "When?" }], tasks: [{ id: "t1", text: "Write it", for: "Priya" }, { id: "t2", text: "Send it" }] };
    const answered = entry("a~kim~k1~q1~lee", { v: 1, by: "Lee", text: "Me" }, "lee", 2), taken = entry("c~kim~k1~t2", { v: 1, by: "Lee" }, "lee", 3);
    const h = handoffToHear(handoff(value, answered, taken));
    expect([h.lead, ...says(h)]).toEqual(["Kim shared a handoff: ", "Friday notes.", "One question is still open.", "When?", "Nobody has taken this task yet.", "For Priya: Write it."]);
    expect(h.parts).toEqual(["title", "", "question~q2", "", "task~t1"]);
    expect(says(handoffToHear(handoff({ questions: [{ id: "q1", text: "Who?" }] }, answered))).at(-1)).toBe("Everything in it is answered and done.");
  });
  it("is told whole, however long it is, and is quick to prepare at its longest", () => {
    const summary = Array.from({ length: 16 }, (_, i) => `Line ${i} ${"word ".repeat(380)}`.trim()), t = performance.now();
    const all = says(handoffToHear(handoff({ summary, questions: [{ id: "q1", text: "Who owns it?" }] })));
    expect(performance.now() - t).toBeLessThan(200);
    expect(all.join(" ").match(/word/g)).toHaveLength(16 * 380); expect(all).toContain("Who owns it?"); expect(all.join(" ")).not.toContain("on the screen");
  });
});

it("orders messages for this person, other messages, handoffs, each the oldest first; and forgets what is gone", () => {
  const m = (key: string, at: number, forMe = false) => message("x", { key, at, forMe });
  expect(inOrder([m("d", 4), m("c", 3, true), m("b", 2), m("a", 1, true)], [{ ...handoff({}), key: "z", at: 9 }, { ...handoff({}), key: "y", at: 0 }])).toEqual(["a", "c", "b", "d", "y", "z"]);
  expect(withHeard(["a", "b"], "c", [{ key: "b" }, { key: "c" }])).toEqual(["b", "c"]); expect(withHeard(["a"], "c", null)).toEqual(["a", "c"]);
  expect([m("a", 1), message("x", { mine: true }), message("x", { waiting: true })].map((x) => isNews(x, new Set(), 2))).toEqual([true, false, false]); expect(isNews(m("a", 1), new Set(["a"]), 2)).toBe(false);
});
