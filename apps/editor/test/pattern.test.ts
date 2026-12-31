// Find in files by a pattern: what is wrong with one in plain words, what it finds, what goes in, and that a slow one is ended.
import { resolve } from "node:path";
import { Worker as Thread } from "node:worker_threads";
import { build } from "vite";
import { beforeAll, describe, expect, it } from "vitest";
import { compile, goesIn, lettersOf, patternIn, patternProblem } from "../src/pattern/model";
import { lookFor, PatternStop, type StartThread, TOO_SLOW } from "../src/pattern/run";
import { applyEdits, changing, planFiles } from "../src/replace/model";
import { type SearchDeps, searchWorkspace } from "../src/search";

let code = "";
beforeAll(async () => {
  const out = await build({ configFile: false, logLevel: "error", build: { write: false, minify: false, lib: { entry: resolve(import.meta.dirname, "../src/pattern/pattern.worker.ts"), formats: ["iife"], name: "w" } } });
  const [chunk] = (Array.isArray(out) ? out : [out]).flatMap((o) => ("output" in o ? o.output : []));
  code = `const { parentPort: p } = require("node:worker_threads"); globalThis.self = { postMessage: (m) => p.postMessage(m), set onmessage(f) { p.on("message", (data) => f({ data })); } };\n${chunk && "code" in chunk ? chunk.code : ""}`;
});
let ended = 0;
/** The real thread, in Node's own kind of one. */
const start: StartThread = () => {
  const t = new Thread(code, { eval: true });
  const w = { onmessage: null as ((e: { data: unknown }) => void) | null, onerror: null, postMessage: (m: unknown) => t.postMessage(m), terminate: () => { ended++; void t.terminate(); } };
  t.on("message", (data) => w.onmessage?.({ data }));
  return w as never;
};
const FILES: Record<string, string> = {
  "a.ts": "import { one } from \"./one\";\nimport { two } from \"./two\";\nconst size = 10px;\r\nconst wide = 200px;\n",
  "b.css": ".a { width: 12px }\n.b { width: 7em; height: 30px }\n",
  "px-1.txt": "nothing\n",
};
const deps = (over: Partial<SearchDeps> = {}): SearchDeps => ({ remote: async () => null, walk: async () => ({ files: Object.entries(FILES).map(([path, t]) => ({ path, size: t.length })), truncated: false }), read: async (p) => FILES[p] ?? "", buffers: new Map(), lookFor: (ask, off) => lookFor(ask, off, start, 300), ...over });

describe("a pattern", () => {
  it("says in plain words what is missing, and nothing of a whole one", () => {
    expect(["(ab", "ab)", "[a-z", "*a", "a\\", "[z-a]"].map(patternProblem)).toEqual([
      "This is not a whole pattern yet: a ( has no ).", "This is not a whole pattern yet: a ) has no (.", "This is not a whole pattern yet: a [ has no ].",
      "This is not a whole pattern yet: a *, + or ? has nothing before it to repeat.", "This is not a whole pattern yet: a \\ at the end has nothing after it.", "This is not a whole pattern yet: a range runs backwards.",
    ]);
    expect(["\\d+px", "a\\-b", "\\p{L}+", "(?<name>x)"].map(patternProblem)).toEqual([null, null, null, null]);
  });
  it("says that a line break is never found, where one would have to be", () => {
    expect(["a\\nb", "\\{\\n"].map((p) => patternProblem(p)?.split(".")[0])).toEqual(Array(2).fill("A pattern looks at one line at a time here, so \\n finds nothing"));
    expect(["[^\\n]+", "a\\n?", "a|\\n", "a\\\\new", "(?!\\n)a"].map(patternProblem)).toEqual([null, null, null, null, null]);
  });
  it("finds lines with whole letters of any script, as whole words when asked, and never a place with nothing in it", () => {
    const at = (text: string, source: string, wholeWord = false) => patternIn("f", text, compile(source, false), { wholeWord, groups: false }, 50).lines.map((l) => [l.line, ...l.places.map((p) => text.split("\n")[l.line - 1]?.slice(p.from, p.to))]);
    expect(at("Größe 12\nno\n😀😀", "\\p{L}+|.(?=😀)")).toEqual([[1, "Größe"], [2, "no"], [3, "😀"]]);
    expect(at("cat category cats", "cats?", true)).toEqual([[1, "cat", "cats"]]);
    expect(at("abc\n\n", "x*|^")).toEqual([]);
  });
  it("knows the letters that every place has, and none it is not sure of", () => {
    expect(["import\\s+\\{", "colou?r", "\\.width = \\d+", "foo|bar", "(a|b)cde+", "[abc]xyz{2}", "\\w+", "a.b", "\\u0041bcd"].map(lettersOf)).toEqual(["import", "colo", ".width =", null, "cde", null, null, null, null]);
  });
  it("puts in what the groups caught", () => {
    const place = { groups: ["a-b", "a", "b"], names: { last: "b" } };
    expect(["$2-$1", "$&!", "$$1", "$<last>", "$3", "$12", "x"].map((r) => goesIn(r, place))).toEqual(["b-a", "a-b!", "$1", "b", "$3", "a2", "x"]);
  });
});

describe("looking in files", () => {
  it("lists the lines, and Replace has each place with its own words", async () => {
    const r = await searchWorkspace("(\\d+)px", { regex: true, keepTexts: true }, deps());
    expect(r?.groups.map((g) => [g.path, g.nameOnly, ...g.hits.map((h) => [h.line, h.col])])).toEqual([["a.ts", false, [3, 14], [4, 14]], ["b.css", false, [1, 13], [2, 26]]]);
    const plan = planFiles(r?.groups ?? [], r?.texts ?? new Map(), "(\\d+)px", {}, r?.places);
    const files = changing(plan.files, "calc($1px * 2)");
    expect(files.flatMap((f) => f.matches.map((m) => m.next))).toEqual(["calc(10px * 2)", "calc(200px * 2)", "calc(12px * 2)", "calc(30px * 2)"]);
    expect(applyEdits(FILES["a.ts"] ?? "", files[0]?.matches ?? [], "")).toBe("import { one } from \"./one\";\nimport { two } from \"./two\";\nconst size = calc(10px * 2);\r\nconst wide = calc(200px * 2);\n");
    expect(changing(plan.files, "$&")).toEqual([]);
  });
  it("asks Files for the letters every place has, and finds a file by its name", async () => {
    const asked: string[] = [];
    await searchWorkspace("import\\s+\\{", { regex: true }, deps({ remote: async (q) => { asked.push(q); return { paths: ["a.ts"], truncated: false }; } }));
    expect(asked).toEqual(["import"]);
    expect((await searchWorkspace("^px-\\d", { regex: true }, deps()))?.groups).toMatchObject([{ path: "px-1.txt", nameOnly: true }]);
  });
  it("ends a pattern that takes too long, and says so", async () => {
    FILES["slow.txt"] = `${"a".repeat(60)}!`;
    try {
      const before = ended, at = Date.now();
      const said = await searchWorkspace("^(a+)+$", { regex: true }, deps()).catch((e: unknown) => e);
      expect(said).toBeInstanceOf(PatternStop); expect((said as Error).message).toBe(TOO_SLOW);
      expect([ended - before, Date.now() - at < 10_000]).toEqual([1, true]);
      // One that is not wanted any more just stops.
      let off = false;
      const gone = searchWorkspace("^(a+)+$", { regex: true }, deps(), () => off); off = true;
      expect(await gone).toBeNull();
    } finally { delete FILES["slow.txt"]; }
  });
});
