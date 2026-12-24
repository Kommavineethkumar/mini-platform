import { describe, expect, it } from "vitest";
import { fromFile } from "../src/core";
import { LINES_MAX, readPeople, saysOf } from "../src/typed";

describe("people from plain lines", () => {
  it("reads a name on each line, with how often, a circle and how they know them", () => {
    expect(readPeople("Maya\n- Theo, every 2 weeks, friend\n2. Ada Lindqvist weekly\nGrandma, family, from the lake house, every 3 months\n\n")).toEqual([
      { name: "Maya" }, { name: "Theo", every: "2weeks", circles: ["Friends"] }, { name: "Ada Lindqvist", every: "week" },
      { name: "Grandma", every: "3months", circles: ["Family"], how: "from the lake house" },
    ]);
  });
  it("takes names in a row on one line as people, and other words as said about the first", () => {
    expect(readPeople("Maya, Theo and Ada").map((p) => p.name)).toEqual(["Maya", "Theo", "Ada"]);
    expect(readPeople("Maya, climbing club")).toEqual([{ name: "Maya", how: "climbing club" }]);
    expect(readPeople("Maya, Family")).toEqual([{ name: "Maya", circles: ["Family"] }]);
  });
  it("names each person once, nobody for an empty line, and no more than a hundred", () => {
    expect(readPeople("Maya\nmaya, weekly")).toEqual([{ name: "maya", every: "week" }]);
    expect(readPeople(" \n , ,\nevery week")).toEqual([]);
    expect(readPeople(Array.from({ length: 150 }, (_, i) => `P${i}`).join("\n"))).toHaveLength(LINES_MAX);
  });
  it("gives people the app can keep", () => {
    for (const p of readPeople(`${"x".repeat(300)}\nTheo, ${"y".repeat(900)}, work`)) expect(fromFile("p", p, "2026-12-24", []).name).toBeTruthy();
    expect(saysOf({ name: "Theo", circles: ["Work"] }, "month")).toBe("every month · Work");
  });
});
