import { expect, it } from "vitest";
import { agoText, askedText, asksFirst, asksUse, mayAsk, questionOf, questionsFor } from "../src/asking";
import { newsOf } from "../src/news";
import { type Entry, entryProblem, leftOver, type Me, type Row, rowsOf, type Sub, type Value } from "../src/teamSubs";

const TODAY = "2026-12-24", at = (day: string) => Date.parse(`${day}T09:00:00`);
const asha = { id: "u1", name: "Asha" }, me: Me = { id: "me", name: "Me", manages: false }, boss: Me = { ...me, manages: true };
let seq = 0;
const entry = (id: string, value: Value, by: string, on = TODAY): Entry => ({ id, value, by, seq: ++seq, at: at(on) });
const sub = (o: Partial<Sub> = {}) => entry("s:1", { kind: "sub", name: "Figma", amount: 240000, currency: "INR", every: 1, unit: "year", start: "2027-01-10", owner: asha, ...o }, "u1");
const ask = (on = TODAY, by = asha) => entry("q:1", { kind: "question", by, on }, by.id, on);
const use = (id: string, uses: boolean, on = TODAY) => entry(`u:1~${id}`, { kind: "use", name: id === "me" ? "Me" : "Ben", uses }, id, on);
const row = (...all: Entry[]) => rowsOf(all, TODAY)[0] as Row;

it("takes who asked and when, and nothing else", () => {
  const ok = { kind: "question", by: asha, on: TODAY };
  expect(entryProblem("q:1", ok)).toBeNull();
  for (const [id, bad] of [["q:", ok], ["q:1~2", ok], ["s:1", ok], ["q:1", { ...ok, why: "x" }], ["q:1", { ...ok, on: "soon" }], ["q:1", { ...ok, by: "Asha" }]] as const) expect(entryProblem(id, bad)).not.toBeNull();
});
it("asks everyone but who asked, and those who said so lately", () => {
  expect(asksUse(row(sub(), ask()), me, TODAY)).toBe(true);
  expect(asksUse(row(sub(), ask()), { ...me, ...asha }, TODAY)).toBe(false);
  expect(asksUse(row(sub(), ask()), { ...me, looks: true }, TODAY)).toBe(false);
  expect(asksUse(row(sub()), me, TODAY)).toBe(false);
  // What was said last week counts, what was said in spring is asked again, and an answer is an answer whatever the clocks say.
  expect(asksUse(row(sub(), use("me", true, "2026-12-17"), ask()), me, TODAY)).toBe(false);
  expect(asksUse(row(sub(), use("me", true, "2026-03-03"), ask()), me, TODAY)).toBe(true);
  expect(asksUse(row(sub(), ask(), use("me", true, "2026-03-03")), me, TODAY)).toBe(false);
});
it("is over once it is decided, cancelled or a month old", () => {
  const decided = (say: "keep" | "cancel") => ({ plan: { say, for: "2027-01-10", name: "Asha" } });
  for (const x of [decided("keep"), decided("cancel"), { over: TODAY }]) expect(questionOf(row(sub(x), ask()), TODAY)).toBeUndefined();
  expect([questionOf(row(sub(), ask("2026-11-24")), TODAY), questionOf(row(sub(), ask("2026-11-23")), TODAY)]).toEqual([expect.objectContaining({ by: asha }), undefined]);
});
it("is asked by who looks after it or after the workspace, once, while there is something to decide", () => {
  expect([me, boss, { ...me, ...asha }].map((p) => mayAsk(row(sub()), p, TODAY))).toEqual([false, true, true]);
  expect([row(sub(), ask()), row(sub({ over: TODAY })), row(sub({ plan: { say: "keep", for: "2027-01-10", name: "Asha" } }))].map((r) => mayAsk(r, boss, TODAY))).toEqual([false, false, false]);
  expect(mayAsk(row(sub(), ask("2026-11-01")), boss, TODAY)).toBe(true);
});
it("stands on top for me, unless the decision is mine and it is on top already", () => {
  const ben = { id: "u2", name: "Ben" };
  expect(asksFirst(row(sub(), ask()), me, TODAY)).toBe(true);
  expect([asksUse(row(sub({ owner: me }), ask(TODAY, ben)), me, TODAY), asksFirst(row(sub({ owner: me }), ask(TODAY, ben)), me, TODAY)]).toEqual([true, false]);
});
it("says who asked, how many answered, and which answers are old", () => {
  const all = [sub(), use("u2", true, "2026-03-03"), ask()], r = row(...all), old = r.users[0];
  expect(askedText(r, me, TODAY)).toBe("Asha asked everyone today. Nobody has answered yet.");
  expect(old && agoText(old, r, TODAY)).toBe(", said 3 Mar");
  const now = row(...all, use("me", false));
  expect(askedText(now, asha, TODAY)).toBe("You asked everyone today. 1 has answered.");
  expect(now.users.map((u) => agoText(u, now, TODAY))).toEqual([", said 3 Mar", ""]);
  expect(askedText(row(sub()), me, TODAY)).toBe("");
});
it("is told at once to who is asked, and counted for the morning", () => {
  const was = [sub()], now = [...was, ask()], told = (from: Entry[], to: Entry[], who = me) => newsOf(from, to, who, TODAY).map((n) => n.text);
  expect(told(was, now)).toEqual(["Asha asks if you use Figma"]);
  expect([told(now, now), told(was, now, { ...me, ...asha }), told([...was, use("me", true)], [...now, use("me", true)])]).toEqual([[], [], []]);
  expect([questionsFor(now, me, TODAY), questionsFor(now, { id: "u1" }, TODAY), questionsFor(now, { id: "me", looks: true }, TODAY)]).toEqual([1, 0, 0]);
});
it("goes with its subscription, cleared away by who asked", () => {
  expect([leftOver([ask()], "u1"), leftOver([ask()], "me"), leftOver([sub(), ask()], "u1")]).toEqual([["q:1"], [], []]);
});
