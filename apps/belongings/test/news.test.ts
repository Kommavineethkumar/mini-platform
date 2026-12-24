import { expect, it } from "vitest";
import type { Entry, Item, Value } from "../src/equipment";
import { newsOf, newsText } from "../src/news";

const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" }, me = { id: "me", name: "Me", manages: false };
const TODAY = "2026-12-24";
let seq = 0;
const entry = (id: string, value: Value, by: string): Entry => ({ id, value, by, seq: ++seq, at: seq });
const thing = (o: Partial<Item> = {}): Item => ({ kind: "item", name: "Drill", owner: asha, ...o });
const has = (p: { id: string; name: string }) => ({ holder: { ...p, since: TODAY } });
const told = (was: Entry[], now: Entry[]) => newsOf(was, now, me, TODAY).map((n) => n.text);

it("tells whoever answers an ask", () => {
  const mine = entry("i:1", thing({ owner: me }), "me"), ask = entry("a:1~u2", { kind: "ask", name: "Ben" }, "u2");
  expect(told([mine], [mine, ask])).toEqual(["Ben asks for Drill"]);
  expect(told([mine, ask], [mine, ask])).toEqual([]);
  const hers = entry("i:1", thing({ ask: true }), "u1");
  expect(told([hers], [hers, ask])).toEqual([]);
  // Someone else wrote it in Ben's name.
  expect(told([mine], [mine, entry("a:1~u2", { kind: "ask", name: "Ben" }, "u1")])).toEqual([]);
});
it("tells whoever asked what came of it", () => {
  const ask = entry("a:1~me", { kind: "ask", name: "Me" }, "me"), was = [entry("i:1", thing({ ask: true }), "u1"), ask], at = was[0] as Entry;
  expect(told(was, [at, entry("a:1~me", { kind: "ask", name: "Me", no: "Asha" }, "u1")])).toEqual(["Asha said not now to your ask for Drill"]);
  expect(told(was, [entry("i:1", thing({ ask: true, ...has(me) }), "u1"), ask])).toEqual(["Asha handed you Drill"]);
  expect(told([entry("i:1", thing(has(ben)), "u2"), ask], [entry("i:1", thing(), "u2"), ask])).toEqual(["Drill, which you asked for, is free now"]);
});
it("tells the owner that it does not work, and nobody what they did themselves", () => {
  const was = [entry("i:1", thing({ owner: me }), "me")], broken = thing({ owner: me, fault: { ...ben, on: TODAY } });
  expect(told(was, [entry("i:1", broken, "u2")])).toEqual(["Ben says Drill does not work"]);
  expect(told(was, [entry("i:1", { ...broken, fault: { id: "me", name: "Me", on: TODAY } }, "me")])).toEqual([]);
  expect(told(was, [entry("i:1", thing({ owner: me, ...has(me) }), "me")])).toEqual([]);
  // A thing that is new here says nothing: nobody asked me about it.
  expect(told([], [entry("i:1", broken, "u2")])).toEqual([]);
});
it("tells who is asked to look for something once, and the owner what was not found", () => {
  const was = [entry("i:1", thing({ owner: me }), "me"), entry("i:2", thing({ name: "Tent", ...has(me), holder: { ...me, since: "2026-12-01" } }), "u1"), entry("i:3", thing({ name: "Lamp" }), "u1")];
  const check = entry("c:now", { kind: "check", ...asha, on: TODAY }, "u1");
  expect(told(was, [...was, check])).toEqual(["Asha asks you to look for 2 things"]);
  expect(told([...was, check], [...was, check])).toEqual([]);
  expect(told(was, [...was, entry("c:now", { kind: "check", id: "me", name: "Me", on: TODAY }, "me")])).toEqual([]);
  expect(told(was, [...was, entry("s:1", { kind: "seen", ...ben, on: TODAY, not: true }, "u2")])).toEqual(["Ben did not find Drill"]);
  expect(told(was, [...was, entry("s:3", { kind: "seen", ...ben, on: TODAY, not: true }, "u2")])).toEqual([]);
});
it("says what came at once in one notice", () => {
  const news = [{ key: "i:1", text: "Ben asks for Drill" }, { key: "i:2", text: "Ben asks for Tent" }];
  expect(newsText(news.slice(0, 1), "Studio")).toBe("Ben asks for Drill");
  expect(newsText(news, "Studio")).toBe("Ben asks for Drill, and 1 more in Studio");
  expect(newsText([], "Studio")).toBe("");
});
