import { describe, expect, it } from "vitest";
import { calmRows, exactFirst } from "./calmRows";
import type { CrossHit } from "./crossSearch";
import { rankItems, type PaletteItem } from "./rank";

const row = (id: string, title: string, keywords?: string[]): PaletteItem => ({ id, kind: "action", title, keywords });
const hit = (title: string, close?: string): CrossHit => ({ id: title, kind: "tab", title, appId: "b", ...(close ? { close } : {}) });
const mine = [row("a", "Open settings"), row("b", "Plan an hour", ["Puts an hour on the day, with a budget for each part of it."])];
const others = [row("c", "Budget app"), row("d", "Settle the bill")];
const calm = (q: string, found: CrossHit[] = [], sure = false) => {
  const r = calmRows([rankItems(mine, q), rankItems(others, q)], q, found, sure);
  return { lists: r.lists.map((l) => l.map((i) => i.id)), found: r.found.map((h) => h.title), instead: r.instead };
};

describe("calmRows", () => {
  it("lists a row that only mentions the word when nothing has it by name", () => {
    expect(calmRows([rankItems(mine, "budget")], "budget", []).lists[0]?.map((i) => i.id)).toEqual(["b"]);
  });
  it("drops it once another list, or an app, has it by name", () => {
    expect(calm("budget")).toEqual({ lists: [[], ["c"]], found: [], instead: null });
    expect(calmRows([rankItems(mine, "budget")], "budget", [hit("Budget 2027")]).lists).toEqual([[]]);
  });
  it("says what it looked for instead when a slip is all there is", () => {
    expect(calm("setings")).toEqual({ lists: [["a"], []], found: [], instead: "settings" });
    expect(calm("budgte", [hit("Budget 2027", "budget")])).toEqual({ lists: [[], ["c"]], found: ["Budget 2027"], instead: "budget" });
  });
  it("drops the guesses when anything has the words as typed, or they are answered already", () => {
    expect(calm("setings", [hit("Setings.txt")])).toEqual({ lists: [[], []], found: ["Setings.txt"], instead: null });
    expect(calm("setings", [], true)).toEqual({ lists: [[], []], found: [], instead: null });
    expect(calm("settings", [hit("Settling", "settling")])).toEqual({ lists: [["a"], []], found: [], instead: null });
  });
  it("changes nothing with nothing typed", () => { expect(calm("")).toEqual({ lists: [["a", "b"], ["c", "d"]], found: [], instead: null }); });
  it("keeps what an app found by a slip only when no app found the words", () => {
    expect(exactFirst([hit("Budgets", "budget"), hit("Budgte notes")]).map((h) => h.title)).toEqual(["Budgte notes"]);
    expect(exactFirst([hit("Budgets", "budget")])).toHaveLength(1);
  });
});
