import { describe, expect, it } from "vitest";
import { makeAppRequest, parseIntentBack } from "@mini/sdk";
import { flatRows, listIn, makeAppFrom, type ReadTable } from "../src/makeAppFrom";
import { normalizePath } from "../src/policy";
import { makeTable } from "../src/tables/table";

const columns = (rows: string[][]) => makeAppFrom({ path: "a.csv", table: makeTable(rows) }).table?.columns;

describe("a table", () => {
  it("says what each column holds, and shows the first rows of all it counts", () => {
    const rows = Array.from({ length: 8 }, (_, i) => [`Person ${i}`, `${i}.50`, `2026-03-0${i + 1}`, i % 2 ? "Yes" : "no", ["To do", "Doing", "Done"][i % 3], `https://a.example/${i}`, `p${i}@a.example`]);
    const seed = makeAppFrom({ path: "work/people.csv", table: makeTable([["Name", "Cost", "Due", "Paid", "Status", "Site", "Mail"], ...rows]) });
    expect(seed).toMatchObject({ kind: "file", title: "people.csv", back: { view: "main", params: { path: "work/people.csv", show: true } } });
    expect(seed.table?.columns).toEqual([
      { name: "Name", type: "text" }, { name: "Cost", type: "number" }, { name: "Due", type: "date" }, { name: "Paid", type: "yesno" },
      { name: "Status", type: "choice", choices: ["To do", "Doing", "Done"] }, { name: "Site", type: "link" }, { name: "Mail", type: "email" },
    ]);
    expect(seed.table?.rows).toEqual(rows.slice(0, 5));
    expect(seed.table?.count).toBe(8);
    expect(seed.text).toBeUndefined();
  });
  it("calls a column a choice only when its few values come again and again", () => {
    expect(columns([["Name"], ["Ann"], ["Bo"], ["Ann"], ["Cy"]])).toEqual([{ name: "Name", type: "text" }]);
    expect(columns([["Kind"], ["fruit"], ["fruit"]])).toEqual([{ name: "Kind", type: "text" }]);
    expect(columns([["Kind", "Empty"], ...Array.from({ length: 27 }, (_, i) => [`kind ${i % 9}`, ""])])).toEqual([{ name: "Kind", type: "text" }, { name: "Empty", type: "text" }]);
  });
  it("fills the cells a short row leaves out", () => {
    const table: ReadTable = { columns: [{ name: "A", kind: "text" }, { name: "B", kind: "text" }], rows: [["x"]] };
    expect(makeAppFrom({ path: "a.csv", table }).table).toMatchObject({ rows: [["x", ""]], count: 1 });
  });
});

describe("JSON", () => {
  it("is a table when it is a list of flat objects, with every field they have", () => {
    expect(flatRows('[{"id":1,"ok":true},{"id":2,"note":null,"constructor":"x"}]')).toEqual({ names: ["id", "ok", "note", "constructor"], rows: [["1", "true", "", ""], ["2", "", "", "x"]] });
  });
  it("is not one otherwise", () => {
    for (const other of ["{}", "[]", "[{}]", "[1,2]", "[null]", "[[1]]", '[{"a":{"b":1}}]', '[{"a":[1]}]', "not json"]) expect(flatRows(other)).toBeNull();
  });
});

describe("a list", () => {
  it("keeps what is ticked, and leaves the marks out", () => {
    expect(listIn("# Trip\n\n- [x] Book **train**\n- [ ] Pack [the bag](https://a.example)\n  with the blue strap\n\n---\n")).toEqual([{ text: "Book train", done: true }, { text: "Pack the bag", done: false }]);
    expect(listIn("1. Mix\r\n2) Bake\r\n• Eat")).toEqual([{ text: "Mix" }, { text: "Bake" }, { text: "Eat" }]);
  });
  it("is not there for words that only hold a few bullets, one item, or code", () => {
    expect(listIn("Some words.\nMore words.\n- one\n- two\nAnd an end.")).toEqual([]);
    expect(listIn("- one")).toEqual([]);
    expect(listIn("```\n- a\n- b\n```")).toEqual([]);
    expect(listIn("**Bold** start\nand on")).toEqual([]);
  });
  it("goes with the words it came from", () => {
    expect(makeAppFrom({ path: "todo.md", text: "- a\n- b" })).toMatchObject({ title: "todo.md", text: "- a\n- b", list: [{ text: "a" }, { text: "b" }] });
    expect(makeAppFrom({ path: "todo.md", text: "words" }).list).toBeUndefined();
  });
});

it("is a request Builder takes, with a way back Files reads", () => {
  const { data } = makeAppRequest(makeAppFrom({ path: "work/plan.md", text: "words" }));
  expect(data).toMatchObject({ kind: "file", title: "plan.md", text: "words" });
  expect(normalizePath(parseIntentBack(data.back)?.params.path)).toBe("work/plan.md");
});
