// Thanks: how one reads, who is named and in which order, and the months it stands under.
import { expect, it } from "vitest";
import { byMonth, giverName, parseThanks, seenWords, thankedNames, thanksParam, thanksProblem } from "./thanks";

const p = (id: string, name = id) => ({ id, name });
it("names the reader first and as you, and does not run on", () => {
  expect(giverName({ from: p("amy") }, "acct/amy")).toBe("You");
  const to = (...ids: string[]) => thankedNames({ to: ids.map((x) => p(x)) }, "amy");
  expect([to("bea"), to("bea", "amy"), to("bea", "cal", "dee"), to("a", "b", "c", "d"), to("a", "b", "c", "d", "e")]).toEqual(["bea", "you and bea", "bea, cal and dee", "a, b, c and d", "a, b, c and 2 others"]);
});
it("says who can see it", () => {
  expect([seenWords({ kind: "org" }, "Acme"), seenWords({ kind: "workspace", name: "Research" }, "Acme"), seenWords({ kind: "conversation" }, "Acme"), seenWords({ kind: "conversation", name: "launch" }, "Acme")])
    .toEqual(["Everyone in Acme", "Research", "People in the conversation", "People in launch"]);
});
it("stands under this week, then the months", () => {
  const now = new Date(2026, 11, 26, 12).getTime(), at = (y: number, m: number, d: number) => ({ at: new Date(y, m, d).getTime() });
  expect(byMonth([at(2026, 11, 25), at(2026, 11, 22), at(2026, 11, 2), at(2026, 10, 2), at(2025, 11, 2)], now).map((g) => [g.title, g.rows.length])).toEqual([["This week", 2], ["December", 1], ["November", 1], ["December 2025", 1]]);
});
it("needs people and words, and reads only what is whole", () => {
  expect([thanksProblem({ to: [], words: "x" }), thanksProblem({ to: ["b"], words: " " }), thanksProblem({ to: ["b"], words: "👍".repeat(400) }), thanksProblem({ to: ["b"], words: "x".repeat(401) })]).toEqual(["Choose who you thank.", "Say what you thank them for.", undefined, "Keep it to 400 characters."]);
  expect(parseThanks({ id: "t", from: p("a"), to: [p("b"), null], words: "Hi", look: "crown", seenBy: { kind: "org" }, at: 1 })).toEqual({ id: "t", from: p("a"), to: [p("b")], words: "Hi", look: "thanks", seenBy: { kind: "org" }, at: 1, canRemove: false });
  expect([parseThanks(null), parseThanks({ id: "t", words: "x", at: 1 })]).toEqual([null, null]);
  expect([thanksParam({ section: "thanks", thanks: "thx_1" }), thanksParam({ section: "thanks", thanks: "<x>" }), thanksParam({ section: "home", thanks: "a" })]).toEqual([{ thanks: "thx_1" }, {}, undefined]);
});
