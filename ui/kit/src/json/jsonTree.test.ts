import { describe, expect, it } from "vitest";
import { isColour, isLink, readableTime } from "./jsonHints";
import { cellsOf, fitsTable, sortTable, tableOf } from "./jsonTable";
import { carryOpen, childrenOf, countWords, findPath, firstOpen, formatJsonPath, formatPath, isTwice, type JsonProblem, JsonScan, type JsonTree, keyOf, openAll, openLevel, parsePath, partsOf, rawOf, readJson, rowsOf, searchTree, tellingOf, textOf, valueAt } from "./jsonTree";
import { Outline, placeMarks } from "./outline";

const tree = (text: string, lines?: boolean): JsonTree => { const r = readJson(text, { lines }); if (!r.ok) throw new Error(r.empty ? "empty" : r.problem.message); return r.tree; };
const wrong = (text: string, lines?: boolean): JsonProblem => { const r = readJson(text, { lines }); if (r.ok || r.empty) throw new Error("it was read"); return r.problem; };
const at = (t: JsonTree, path: string) => { const n = findPath(t, path); if (n < 0) throw new Error(`no ${path}`); return n; };
const said = (t: JsonTree, nodes: ArrayLike<number>) => Array.from(nodes, (n) => formatPath(partsOf(t, n)) || "$");

describe("reading", () => {
  it("keeps numbers as they are written", () => {
    const t = tree('{"id": 1234567890123456789, "price": 1.10, "far": 1E+400, "z": -0}');
    expect(rawOf(t, at(t, "id"))).toBe("1234567890123456789");
    expect(rawOf(t, at(t, "price"))).toBe("1.10");
    expect(rawOf(t, at(t, "far"))).toBe("1E+400");
    expect(rawOf(t, at(t, "z"))).toBe("-0");
  });

  it("agrees with JSON.parse on what is JSON and what it holds", () => {
    const good = ["0", '"a"', "null", " [ ] ", "{}", "[1,-2.5e-3,0.1]", '{"a":{"b":[{"c":[]}]},"":1}', '["\\u00e9\\n\\"\\\\ \\/"]', "[true,false,null]", "\ufeff[1]", "\t\r\n7\n"];
    for (const text of good) expect(valueAt(tree(text), 1)).toEqual(JSON.parse(text.replace(/^\ufeff/, "")));
    const bits = ["{", "}", "[", "]", ",", ":", '"a"', '"b\\n"', "1", "-", "01", "1.", "2e", "true", "nul", " ", "\n", "'x'", "//", "\\"];
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    let ok = 0;
    for (let i = 0; i < 25_000; i++) {
      const text = Array.from({ length: 1 + next(7) }, () => bits[next(bits.length)]).join("");
      let is = true;
      try { JSON.parse(text); } catch { is = false; }
      const mine = readJson(text, { lines: false });
      if (mine.ok !== is) throw new Error(`${JSON.stringify(text)}: JSON.parse ${is}, here ${mine.ok}`);
      if (is) ok++;
      if (!mine.ok && !mine.empty && !(mine.problem.offset <= text.length && mine.problem.message.endsWith("."))) throw new Error(`${JSON.stringify(text)}: ${mine.problem.message}`);
    }
    expect(ok).toBeGreaterThan(100);
  });

  it("reads very deep text without running out of room", () => {
    const deep = 200_000, t = tree("[".repeat(deep) + "]".repeat(deep));
    expect(t.size).toBe(deep + 1);
    expect(rowsOf(t, new Uint8Array(t.size).fill(1)).length).toBe(deep);
  });

  it("in small steps gives the same as at once", () => {
    const text = JSON.stringify(Array.from({ length: 9000 }, (_, i) => ({ i, s: `n${i}` })));
    const scan = new JsonScan(text);
    let steps = 0, r = scan.run(0);
    while (!r) { r = scan.run(0); steps++; }
    expect(steps).toBeGreaterThan(5);
    expect(r).toEqual(readJson(text));
  });

  it.each([
    ['{"a": 1,}', 1, 8, "There is a comma here with nothing after it."],
    ['{\n  "a": 1\n  "b": 2\n}', 3, 3, "A comma is missing before this."],
    ["{'a': 1}", 1, 2, "Names need straight double quotes."],
    ["{name: 1}", 1, 2, "The name name needs double quotes around it."],
    ['{"a" 1}', 1, 6, "A colon is missing after the name before this."],
    ['{"a": [1, 2', 1, 12, "The text ends before this list is closed. It was opened on line 1."],
    ['{"a": [1, 2}', 1, 12, "This closes with }, but it was opened with [ on line 1."],
    ["[1] ]", 1, 5, "There is one ] too many here."],
    ["[NaN]", 1, 2, "NaN is not a JSON value. Text needs double quotes around it."],
    ["[True]", 1, 2, "True is written in small letters in JSON: true."],
    ["[007]", 1, 2, "A number can't start with 0 in JSON. Put double quotes around it to keep the 0."],
    ['["ab\n"]', 1, 2, "This text is not closed before its line ends."],
    ["// x\n1", 1, 1, "JSON has no comments."],
    ["<html>", 1, 1, "< is not expected here."],
    ["{} x", 1, 4, "There is more text after the end. A JSON file holds one value."],
  ])("%s: says what and where", (text, line, column, message) => {
    expect(wrong(text)).toMatchObject({ line, column, message });
  });

  it("shows the line it is on, cut around the place when it is long", () => {
    expect(wrong('{\r\n  "a": oops\r\n}')).toMatchObject({ line: 2, lineText: '  "a": oops', lineMark: 7 });
    const p = wrong(`[${"1,".repeat(500)}oops${",1".repeat(500)}]`);
    expect(p.lineText.length).toBeLessThan(170);
    expect(p.lineText.slice(p.lineMark, p.lineMark + 4)).toBe("oops");
  });

  it("knows an empty text from a broken one", () => {
    expect(readJson("  \n")).toEqual({ ok: false, empty: true });
    expect(readJson("\ufeff", { lines: true })).toEqual({ ok: false, empty: true });
  });
});

describe("JSON Lines", () => {
  it("is one list, blank lines aside, and is found out without being told", () => {
    for (const lines of [true, undefined]) {
      const t = tree('{"a":1}\n\n{"a":2}\r\n{"a":3}\n', lines);
      expect(t.lines).toBe(true);
      expect(countWords(t, t.root)).toBe("3 lines");
      expect(rawOf(t, at(t, "[1].a"))).toBe("2");
      expect(valueAt(t, 0)).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
    }
    expect(tree('{"a":1}', true).root).toBe(0);
    expect(tree("1\n2", true).size).toBe(3);
  });
  it("says which line is wrong", () => {
    expect(wrong('{"a":1}\n{"a":\n{"a":3}', true)).toMatchObject({ line: 2, message: "This line ends before its value is finished. Each line holds one whole value." });
    expect(wrong("1 2", true).message).toBe("There is more on this line after its value. Each line holds one value.");
    expect(wrong("1\n2").message).toContain("one value");
  });
});

describe("paths", () => {
  it("are written as people paste them and read back", () => {
    const t = tree('{"items":[{"user":{"first name":"Ada","$ref":1,"café":2,"a\\"b":3}}],"$":4,"0":5}');
    const node = at(t, 'items[0].user["first name"]');
    expect(formatPath(partsOf(t, node))).toBe('items[0].user["first name"]');
    expect(formatJsonPath(partsOf(t, node))).toBe('$.items[0].user["first name"]');
    expect(formatJsonPath(partsOf(t, at(t, "items[0].user.$ref")))).toBe('$.items[0].user["$ref"]');
    for (let n = 1; n < t.size; n++) {
      expect(findPath(t, formatPath(partsOf(t, n)) || "$")).toBe(n);
      expect(findPath(t, formatJsonPath(partsOf(t, n)))).toBe(n);
    }
    expect(at(t, "$['items'][0]['user']['a\"b']")).toBe(at(t, 'items[0].user["a\\"b"]'));
  });
  it("lead nowhere rather than somewhere wrong", () => {
    const t = tree('{"a":[1]}');
    for (const p of ["b", "a[1]", "a.x", "a[0].b", "$.a[*]", "a..b", "a[", "$..a"]) expect(findPath(t, p)).toBe(-1);
    expect(parsePath("$.a[?(@.b)]")).toBeNull();
  });
  it("a name written twice shows twice, and its path is the one programs read", () => {
    const t = tree('{"a":1,"b":2,"a":3}');
    expect(childrenOf(t, 1).length).toBe(3);
    expect([2, 3, 4].map((n) => isTwice(t, n))).toEqual([true, false, true]);
    expect(rawOf(t, at(t, "a"))).toBe("3");
  });
});

describe("what a folded row says", () => {
  const told = (text: string) => { const t = tree(text); return tellingOf(t, 1).map((n) => keyOf(t, n)); };
  it("is what tells it from its neighbours", () => {
    expect(told('{"createdAt":"x","id":7,"tags":[],"name":"Ada","status":"on"}')).toEqual(["name", "id", "status"]);
    expect(told('{"lat":1,"lng":2,"alt":3}')).toEqual(["lat", "lng"]);
    expect(told('{"a":[],"b":{}}')).toEqual([]);
  });
  it("lists a few simple items and counts the rest", () => {
    expect(tellingOf(tree('["red","green"]'), 1).length).toBe(2);
    expect(tellingOf(tree("[1,2,3,4,5,6,7]"), 1)).toEqual([]);
    expect(countWords(tree("[1]"), 1)).toBe("1 item");
    expect(countWords(tree("{}"), 1)).toBe("No fields");
  });
  it("cuts a long text between signs, never inside one", () => {
    const t = tree(JSON.stringify("a\n\u0001".repeat(300)));
    for (let n = 1; n < 40; n++) expect("a\n\u0001".repeat(300).startsWith(textOf(t, 1, n))).toBe(true);
  });
});

describe("finding", () => {
  const t = tree('{"Name":"Ada","n":[{"name":"b\\u00e9 \\"q\\""},"x: name"],"num":120,"yes":true}');
  it("looks in names and values, whatever the capitals, and never in the signs between", () => {
    expect(said(t, searchTree(t, "name"))).toEqual(["Name", "n[0].name", "n[1]"]);
    expect(said(t, searchTree(t, "12"))).toEqual(["num"]);
    expect(said(t, searchTree(t, "true"))).toEqual(["yes"]);
    expect(searchTree(t, '":').length).toBe(0);
    expect(searchTree(t, "").length).toBe(0);
  });
  it("looks in what an escaped text says", () => {
    expect(said(t, searchTree(t, 'é "Q'))).toEqual(["n[0].name"]);
    expect(searchTree(t, "u00e9").length).toBe(0);
  });
  it("goes to a path that is typed", () => { expect(said(t, searchTree(t, "$.n[0]"))).toEqual(["n[0]"]); });
});

describe("what is open", () => {
  it("starts with what fits and can go level by level", () => {
    const t = tree(JSON.stringify({ a: { b: { c: 1 } }, list: Array.from({ length: 100 }, (_, i) => i) }));
    const open = firstOpen(t);
    expect(said(t, rowsOf(t, open))).toEqual(["$", "a", "list"]);
    expect(said(t, rowsOf(t, firstOpen(t, 0)))).toEqual(["$"]);
    openLevel(t, open);
    expect(rowsOf(t, open).length).toBe(104);
    openAll(t, open);
    expect(rowsOf(t, open).length).toBe(t.size - 1);
  });
  it("stays open when the text changes a little", () => {
    const a = tree('{"x":{"y":[1,{"z":1}]},"w":{}}'), b = tree('{"new":0,"x":{"y":[1,{"z":1},5]}}');
    const open = new Uint8Array(a.size);
    for (const p of ["$", "x", "x.y", "x.y[1]"]) open[at(a, p)] = 1;
    expect(said(b, rowsOf(b, carryOpen(a, open, b)))).toEqual(["$", "new", "x", "x.y", "x.y[0]", "x.y[1]", "x.y[1].z", "x.y[2]"]);
  });
  it("closing around the person's row takes them to what was closed", () => {
    const o = new Outline(tree('{"a":{"b":{"c":1}}}'), "all");
    o.sel = at(o.t, "a.b.c");
    o.toggle(at(o.t, "a"));
    expect(said(o.t, [o.sel])).toEqual(["a"]);
    o.show(at(o.t, "a.b.c"));
    expect(o.rows.length).toBe(4);
  });
  it("marks find their rows, and folded rows count what is wrong inside", () => {
    const t = tree('{"a":[{"b":1},{"b":2}]}');
    const { on, bad } = placeMarks(t, { "$.a[0].b": { tone: "bad", text: "no" }, "$['a'][1].b": { tone: "ok", text: "yes" }, "$.gone": { tone: "bad", text: "no" } });
    expect([...on.keys()]).toEqual([at(t, "a[0].b"), at(t, "a[1].b")]);
    expect(bad.get(at(t, "a"))).toBe(1);
    expect(bad.get(t.root)).toBe(1);
  });
});

describe("a table", () => {
  const t = tree('[{"id":2,"name":"b"},{"id":10,"name":"a","extra":{"x":1}},{"name":null,"id":1}]');
  it("is offered for a list of like objects only", () => {
    expect(fitsTable(t, 1)).toBe(true);
    for (const text of ["[]", '[{"a":1}]', "[1,2]", '[{"a":1},2]', '[{"a":1},{"b":1},{"c":1}]', '{"a":1}']) expect(fitsTable(tree(text), 1)).toBe(false);
  });
  it("has every name as a column and nothing where a row lacks it", () => {
    const table = tableOf(t, 1);
    expect(table.columns.map((c) => [c.key, c.numeric])).toEqual([["id", true], ["name", false], ["extra", false]]);
    expect(Array.from(cellsOf(t, table, table.rows[0]))).toEqual([3, 4, -1]);
    expect(Array.from(cellsOf(t, table, table.rows[2]), (c) => (c < 0 ? null : rawOf(t, c)))).toEqual(["1", "null", null]);
  });
  it("sorts numbers by size, words by the alphabet, and what is missing last", () => {
    const table = tableOf(t, 1), ids = (r: Int32Array) => Array.from(r, (n) => t.order[n]);
    expect(ids(sortTable(t, table, { column: 0, down: false }))).toEqual([2, 0, 1]);
    expect(ids(sortTable(t, table, { column: 1, down: true }))).toEqual([0, 1, 2]);
    expect(ids(sortTable(t, table, null))).toEqual([0, 1, 2]);
  });
});

describe("hints", () => {
  it("reads dates, and numbers only when their name says time", () => {
    expect(readableTime("string", "2026-03-14", null, "en-GB")).toBe("Sat, 14 Mar 2026");
    expect(readableTime("string", "2026-02-31", null, "en-GB")).toBeNull();
    expect(readableTime("string", "2026-03-14T09:30:00Z", null, "en-GB")).toMatch(/1[345] Mar 2026/);
    expect(readableTime("number", "1767225600", "createdAt", "en-GB")).toMatch(/(31 Dec 2025|1 Jan 2026)/);
    expect(readableTime("number", "1767225600000", "expires_ms", "en-GB")).toMatch(/(31 Dec 2025|1 Jan 2026)/);
    for (const key of ["id", "orderNumber", "format", null]) expect(readableTime("number", "1767225600", key)).toBeNull();
    expect(readableTime("string", "12-05-2026", "date")).toBeNull();
  });
  it("knows links and colours", () => {
    expect(isLink("https://example.com/a?b=1")).toBe(true);
    expect(isLink("see https://example.com")).toBe(false);
    expect(isColour("#0af")).toBe(true);
    expect(isColour("rgb(1 2 3 / 50%)")).toBe(true);
    for (const s of ["#12345", "red", "url(x)", "rgb(1,2,3);x:y"]) expect(isColour(s)).toBe(false);
  });
});
