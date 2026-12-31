import { expect, it } from "vitest";
import { HISTORY_KEPT, earlier, pageFromScript, readHistory, remember, scriptTitle } from "../src/core/playHistory";

it("keeps each script once, the last one run first", () => {
  let list: string[] = [];
  for (const s of ["one", "two", "one ", "", "three"]) list = remember(list, s);
  expect(list).toEqual(["three", "one ", "two"]);
  expect(earlier(list, "three")).toEqual(["one ", "two"]);
  for (let i = 0; i < 40; i++) list = remember(list, `s${i}`);
  expect(list).toHaveLength(HISTORY_KEPT);
  expect(readHistory([1, null, " ", "ok"])).toEqual(["ok"]);
  expect(readHistory("x")).toEqual([]);
});

it("names a script by its first line that says something", () => {
  expect(scriptTitle("\n// Totals per customer\nconst a = 1")).toBe("Totals per customer");
  expect(scriptTitle("/* Load it */\n1")).toBe("Load it");
  expect(scriptTitle("{\n  a: 1\n}")).toBe("a: 1");
  expect(scriptTitle("  \n{}")).toBe("Script");
  expect(scriptTitle(`// ${"long ".repeat(30)}`)).toMatch(/^long .*…$/);
});

it("makes a page of the script, under a name of its own", () => {
  const page = pageFromScript([{ title: "Totals" }, { title: "totals 2" }], "// Totals\n1 + 1");
  expect(page.title).toBe("Totals 3");
  expect(page.snippets.map((s) => [s.kind, s.source])).toEqual([["script", "// Totals\n1 + 1"]]);
});

it("keeps a script with its data in it, and lets the oldest go when they are too long together", () => {
  const long = `const rows = "${"x".repeat(60_000)}";`;
  expect(remember(["old"], long)).toEqual([long, "old"]);
  const list = Array.from({ length: 6 }, (_, i) => `${i}${long}`).reduce((all, s) => remember(all, s), [] as string[]);
  expect(list.map((s) => s[0])).toEqual(["5", "4", "3", "2"]);
});
