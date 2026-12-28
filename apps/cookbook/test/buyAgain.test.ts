import { expect, it } from "vitest";
import { BOUGHT_MAX, type Bought, boughtKey, boughtText, isBought, keepOf, needAgain, toOffer } from "../src/buyAgain";
import type { Line } from "../src/shopping";

const line = (name: string, more: Partial<Line> = {}): Line => ({ id: name, name, group: "other", at: 1, ticked: 2, parts: [{ text: name }], ...more });
const old = (name: string, day = "2026-12-01", times = 1): Bought => ({ id: boughtKey(name), name, group: "other", day, times });

it("counts a thing once a day, however it was written and whoever cleared it", () => {
  expect(boughtKey("Onions")).toBe(boughtKey("onion"));
  const first = keepOf([line("Onions"), line("Onion")], [old("onion", "2026-12-01", 3)], "2026-12-24").set;
  expect(first).toMatchObject([{ name: "Onion", times: 4, day: "2026-12-24" }]);
  expect(keepOf([line("Onions")], first, "2026-12-24").set[0]?.times).toBe(4);
});
it("keeps nothing that was not bought, or that only a dish asked for", () => {
  expect(keepOf([line("Milk", { ticked: undefined }), line("Paneer", { parts: [{ text: "paneer", dish: "Palak paneer" }] })], [], "2026-12-24").set).toEqual([]);
  // Of a thing that both asked for, the amount is the one that was written.
  expect(keepOf([line("Rice", { parts: [{ text: "200 g rice", n: 200, unit: "g", dish: "Dal" }, { text: "a big bag of rice", free: "a big bag" }] })], [], "2026-12-24").set).toMatchObject([{ amount: "a big bag" }]);
});
it("lets go of what was bought longest ago when it is full", () => {
  const kept = Array.from({ length: BOUGHT_MAX }, (_, i) => old(`thing ${String.fromCharCode(97 + (i % 26))}${i}`, i === 7 ? "2025-01-01" : "2026-12-01"));
  expect(keepOf([line("Milk")], kept, "2026-12-24").drop).toEqual([kept[7]?.id]);
  expect(keepOf([line("Milk")], kept.slice(1), "2026-12-24").drop).toEqual([]);
});
it("leaves out what is still to buy, and offers again what is ticked", () => {
  const s = { lines: { a: line("Milk", { id: "a", ticked: undefined }), b: line("Bread", { id: "b" }) }, meals: {}, groups: {}, known: {} };
  expect(toOffer([old("milk"), old("bread")], s).map((b) => b.name)).toEqual(["bread"]);
});
it("reads the amount it had, as a number or in the words it was written in", () => {
  expect(needAgain({ ...old("Milk"), amount: "2 l" })).toMatchObject({ name: "Milk", n: 2, unit: "l", text: "2 l milk" });
  expect(needAgain({ ...old("Milk"), amount: "the blue one" })).toMatchObject({ free: "the blue one" });
  expect(needAgain(old("Milk"))).toEqual({ name: "Milk", key: "milk", group: "other", text: "milk" });
});
it("says when it was last bought", () => {
  const on = (day: string) => boughtText(old("Milk", day), "2026-12-24");
  expect(["2026-12-24", "2026-12-23", "2026-12-20", "2026-12-10", "2026-11-24"].map(on)).toEqual(["Last bought today", "Last bought yesterday", "Last bought 4 days ago", "Last bought 2 weeks ago", "Last bought 4 weeks ago"]);
});
it("takes no value that is not one of ours", () => {
  const { id: _id, ...ok } = old("Milk");
  expect(isBought(ok)).toBe(true);
  for (const bad of [null, {}, { ...ok, name: " " }, { ...ok, group: "x" }, { ...ok, day: "soon" }, { ...ok, times: 0 }, { ...ok, amount: "" }, { ...ok, amount: "x".repeat(61) }]) expect(isBought(bad)).toBe(false);
});
