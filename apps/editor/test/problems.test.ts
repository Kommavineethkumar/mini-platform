import { describe, expect, it } from "vitest";
import { detectDelim } from "../src/grid/csv";
import { allFixes, type Change, problemsLabel } from "../src/problems/list";
import { frontProblems, jsonProblems, kindOf, problemsIn, tableProblems, yamlProblems } from "../src/problems/model";
import { worked } from "./took";

const put = (text: string, changes: readonly Change[]) => { let out = text; for (const c of [...changes].reverse()) out = out.slice(0, c.from) + c.insert + out.slice(c.to); return out; };
const words = (text: string, loose = false) => jsonProblems(text, loose).map((p) => p.words);
/** Every sure repair at once makes the text one that JSON.parse reads as `value`. */
const mends = (text: string, value: unknown) => { expect(JSON.parse(put(text, allFixes(jsonProblems(text))))).toEqual(value); };

describe("which files", () => {
  it("only those it can be sure of", () => {
    expect(["a.json", "x/site.webmanifest", "a.csv", "a.TSV", "b.yml", "notes.md", "a.jsonc", "tsconfig.base.json", ".vscode/settings.json", "app/.eslintrc.json"].map(kindOf)).toEqual(["json", "json", "csv", "tsv", "yaml", "front", "jsonc", "jsonc", "jsonc", "jsonc"]);
    expect(["a.ts", "a.json5", "a.jsonl", "a.txt", "json", "a.html"].map(kindOf)).toEqual([null, null, null, null, null, null]);
  });
});

describe("JSON", () => {
  it("says nothing of what can be read", () => {
    for (const t of ["", " \n", "{}", "[]", '"x"', "-1.5e+3", '{"a":[1,{"b":null}],"c":"\\u00e9 \\"q\\" \\\\ "}', '\uFEFF{"a":1}\r\n', "[[],{},[{}]]"]) expect(jsonProblems(t), t).toEqual([]);
  });
  it("a comma missing between lines", () => {
    const t = '{\n  "van": "Tomas"\n  "desk": "Priya",\n  "row": 3\n}';
    expect(words(t)).toEqual(["There is a comma missing between line 2 and line 3."]);
    mends(t, { van: "Tomas", desk: "Priya", row: 3 });
    mends('[1 2\n"a"\n{"b": 1}\n[2]]', [1, 2, "a", { b: 1 }, [2]]);
  });
  it("a comma too many", () => {
    expect(words('{\n  "a": 1,\n}')).toEqual(["There is a comma too many at the end of line 2."]);
    mends('{"a": [1, 2,], "b": {"c": 1,,},}', { a: [1, 2], b: { c: 1 } });
    expect(jsonProblems("[1,,2]")[0]?.fix).toBeUndefined();
  });
  it("quotes: single, curly and none", () => {
    mends(`{'a': 'it is "so"', b: “yes”, "c": True, "d": None}`, { a: 'it is "so"', b: "yes", c: true, d: null });
    mends("{'a': 'it\\'s'}", { a: "it's" });
    expect(jsonProblems("{\"a\": 'it's fine'}")[0]).toMatchObject({ words: 'JSON needs straight double quotes ("), and this starts with single quotes.' });
    expect(jsonProblems("{\"a\": 'it's fine'}")[0]?.fix).toBeUndefined();
  });
  it("a text that is never closed, or ends early", () => {
    expect(words('{\n  "a": "one,\n  "b": 2\n}')).toEqual(['This text is never closed: a " is missing on line 2.']);
    expect(words('{"a": "he said "hi" to us"}')).toEqual(['This " ends the text early. A " inside a text is written as \\".']);
  });
  it("brackets", () => {
    const t = '{\n  "days": [\n    "Friday"\n  ]\n';
    expect(words(t)).toEqual(["The file ends too early: the { on line 1 is never closed."]);
    expect(put(t, allFixes(jsonProblems(t)))).toBe('{\n  "days": [\n    "Friday"\n  ]\n}\n');
    mends('{"a": [1, {"b": 2', { a: [1, { b: 2 }] });
    // The missing one is further up: the place is not sure, so no repair.
    expect(jsonProblems('{\n  "a": {\n    "x": 1,\n  "b": 2\n}\n').map((p) => p.fix)).toEqual([undefined]);
    expect(words('{"a": [1}')).toEqual(["This closes with }, but it was opened with [ on line 1."]);
    expect(words('{"a": 1}}')).toEqual(["There is one } too many here."]);
  });
  it("comments: said once, and fine where the program reads them", () => {
    expect(words('{\n  // one\n  "a": 1, /* two */\n  "b": 2\n}')).toEqual(["JSON has no comments. Many programs can't read a file with one."]);
    expect(words('{\n  // one\n  "a": 1, /* two */\n}', true)).toEqual([]);
  });
  it("other slips, each in words, and none in what was repaired", () => {
    for (const t of ['{"a" 1}', '{"a"}', '{"a":}', "{1:2}", "[01]", "[.5]", '{"a": hello}', '["\\q"]', '{"a": 1} {"b": 2}', "[1, ", "{", '"a\tb"', "@", "{a:'b',}"]) {
      const list = jsonProblems(t);
      expect(list.length, t).toBeGreaterThan(0);
      for (const p of list) { expect(p.words).toMatch(/\S .*\.$/s); expect(p.to).toBeGreaterThan(p.from); expect(p.to).toBeLessThanOrEqual(t.length); }
    }
  });
  it("agrees with JSON.parse on texts broken one character at a time", () => {
    const good = '{\n  "name": "Bridge \\"A\\"",\n  "rows": [1, 2.5, -3e2, true, null],\n  "who": { "desk": "Priya", "van": ["Tomas"] }\n}\n';
    const reads = (t: string) => { try { JSON.parse(t); return true; } catch { return false; } };
    for (let i = 0; i < good.length; i++) for (const c of ["", ",", '"', "'", "}", "[", "x", ":", "\n"]) for (const t of [good.slice(0, i) + c + good.slice(i + 1), good.slice(0, i) + c + good.slice(i)]) {
      const list = jsonProblems(t);
      expect(list.length === 0, t).toBe(reads(t));
      if (list.length && list.every((p) => p.fix)) expect(reads(put(t, allFixes(list))), t).toBe(true);
    }
  });
  it("stays quick on a large file on one line", () => {
    const t = `[${Array.from({ length: 60_000 }, (_, i) => `{"id":${i},"at":[1,2]}`).join(",")}]`, at = worked();
    expect(jsonProblems(t)).toEqual([]);
    expect(worked() - at).toBeLessThan(1500);
  });
});

describe("tables", () => {
  const T = "name,day,stall\nPriya,Friday,Desk\nTomas,Friday,Bread\nAiko,Saturday\nLena,Sunday,Plants\n";
  it("a row with another number of cells", () => {
    expect(tableProblems(T, ",").map((p) => [p.words, T.slice(p.from, p.to)])).toEqual([["Row 4 has 2 cells, the others have 3.", "Aiko,Saturday"]]);
    expect(tableProblems(T.replace("Aiko,Saturday", 'Aiko,"Saturday, or ""later""\nSunday",Till'), ",")).toEqual([]);
    expect(tableProblems(T.replaceAll("\n", "\r\n"), ",").map((p) => p.to - p.from)).toEqual([13]);
  });
  it("quotes", () => {
    expect(tableProblems(T.replace("Aiko,", 'Aiko,"'), ",")[0]?.words).toBe('This text is never closed: a " is missing. It starts in row 4.');
    expect(tableProblems('a,b\n"5" pipe",2\n', ",")[0]?.words).toBe('This " ends the cell early, in row 2. A " inside a cell in quotes is written twice.');
  });
  it("says nothing where rows do not agree anyway, or there are too few", () => {
    expect(tableProblems("a,b\n1\n", ",")).toEqual([]);
    expect(tableProblems("Report\n\na,b,c\n1,2\n1,2,3\n1,2,3\n1,2,3\n", ",")).toEqual([]);
    expect(tableProblems("one\ntwo\nthree\nfour,five\n", ",")).toEqual([]);
    expect(problemsIn("csv", "a;b\n1,5;2\n2,5;3\n3;4\n", (t) => detectDelim(t))).toEqual([]);
  });
});

describe("indentation", () => {
  const y = (t: string) => yamlProblems(t).map((p) => p.words);
  it("says nothing of what can be read", () => {
    for (const t of ["a: 1\nb:\n  - x\n  - y: 1\n    z: 2\nc: |\n  a: 1\n    b: 2\n\t\nd: 3\n", "k:\n- a: 1\n  b: 2\n- c\nz: 1\n", "a: # why\n  b: 1\n", "- - a: 1\n  - b: 2\n", "a: long text\n  goes on\n  c: 1\n", "a: {x: 1,\n  y: 2}\n  z: 1\n", "a: 'one\n  b: two'\n", "a: {{ x }}\n   b: 1\n", "---\n  a: 1\n---\nb: 2\n"]) expect(y(t), t).toEqual([]);
  });
  it("a line that stands wrong", () => {
    expect(y("title: Plan\n  owner: Priya\n")).toEqual(["This line is set further in than the one above it, which already has a value."]);
    expect(y("a:\n    b: 1\n  c: 2\n")).toEqual(["This line does not line up with any line above it."]);
    expect(yamlProblems("a:\n    b: 1\n  c: 2\n")[0]?.fix).toBeUndefined();
  });
  it("tabs, repaired only when every line has them", () => {
    const t = "a:\n\tb: 1\n\tc:\n\t\t- d\n";
    expect(y(t)).toEqual(["3 lines are set in with a tab. YAML needs spaces."]);
    expect(put(t, allFixes(yamlProblems(t)))).toBe("a:\n  b: 1\n  c:\n    - d\n");
    expect(yamlProblems("a:\n  b: 1\n\tc: 2\n")[0]?.fix).toBeUndefined();
  });
  it("only the details at the top of a Markdown file", () => {
    expect(frontProblems("# Title\n\ta: 1\n")).toEqual([]);
    expect(frontProblems("---\ntitle: Plan\n  owner: Priya\n---\n\nBody:\n   x: 1\n")).toHaveLength(1);
    expect(frontProblems("---\ntitle: Plan\n---\n\ta: 1\n  b: 2\n")).toEqual([]);
    expect(frontProblems("---\ntitle: Plan\n\n# Body\n")[0]?.words).toContain("never closed");
    expect(frontProblems("---\n\nA rule at the top.\n")).toEqual([]);
  });
});

it("counts in words", () => { expect([1, 3, 100].map(problemsLabel)).toEqual(["1 problem", "3 problems", "100+ problems"]); });
