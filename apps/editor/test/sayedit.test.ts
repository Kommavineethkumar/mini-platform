import { describe, expect, it } from "vitest";
import { fitIndent, readAnswer, repeats, withoutEcho } from "../src/sayedit/answer";
import { countOf, countWords, editsFor, hunksOf } from "../src/sayedit/change";
import { importLines, namesUsed, requestFor, signature, tooMuch, type About } from "../src/sayedit/context";
import { holdsSecrets, makeCover } from "../src/sayedit/cover";
import { targetAt } from "../src/sayedit/target";
import { canTest, importPath, newTestPath, testOf } from "../src/sayedit/testFile";
import type { Lang } from "../src/langs/names";

const L = (s: string) => s.split("\n");
const code = (raw: string, o = { done: true }) => { const a = readAnswer(raw, o); return a.kind === "code" ? a.lines.join("\n") : a.kind; };

describe("reading an answer", () => {
  it("takes the code as it is, or out of its fence, without the talk around it", () => {
    expect(code("a();\nb();\n")).toBe("a();\nb();");
    expect(code("```ts\na();\n```")).toBe("a();");
    expect(code("Here is the code:\n\n```js\na();\n\nb();\n```\nIt calls a.")).toBe("a();\n\nb();");
    expect(readAnswer("Sure!\n~~~\nx\n~~~", { done: true })).toEqual({ kind: "code", lines: ["x"], talk: true });
    expect(code("Here's the updated function:\nfunction a() {}")).toBe("function a() {}");
    expect(code("\r\n  a();\r\n  b();\r\n")).toBe("  a();\n  b();");
    expect(code("<think>\nhm ```\n</think>\n\na();")).toBe("a();");
  });
  it("keeps a fence that belongs to a Markdown file, and takes off one around all of it", () => {
    const md = (raw: string) => { const a = readAnswer(raw, { done: true, prose: true }); return a.kind === "code" ? a.lines.join("\n") : a.kind; };
    expect(md("Run it:\n\n```sh\nnpm test\n```\n\nThen wait.")).toBe("Run it:\n\n```sh\nnpm test\n```\n\nThen wait.");
    expect(md("```markdown\n# Title\n\n```sh\nnpm test\n```\n```")).toBe("# Title\n\n```sh\nnpm test\n```");
    expect(md("```sh\nnpm test\n```")).toBe("```sh\nnpm test\n```");
  });
  it("shows whole lines only while the rest is coming, and nothing before it is clear what comes", () => {
    const raw = "Here you go:\n```ts\nconst a = 1;\nconst b = 2;\n```\n", seen: string[] = [];
    for (let i = 1; i <= raw.length; i++) { const s = code(raw.slice(0, i), { done: false }); if (s !== seen.at(-1)) seen.push(s); }
    expect(seen.filter((s) => s !== "nothing" && !s.startsWith("Here"))).toEqual(["const a = 1;", "const a = 1;\nconst b = 2;"]);
    expect(code("CANN", { done: false })).toBe("nothing");
    expect(code("CANNOT: no\n", { done: false })).toBe("nothing");
    expect(code("<think>a\nb\n", { done: false })).toBe("nothing");
  });
  it("hears no, and lines that should go", () => {
    expect(readAnswer("CANNOT: there is no loop here.", { done: true })).toEqual({ kind: "no", why: "there is no loop here." });
    expect(readAnswer("DELETE_LINES", { done: true })).toEqual({ kind: "code", lines: [], talk: false });
    expect(readAnswer("```\na\n```\nor\n```\nb\n```", { done: true })).toMatchObject({ kind: "no" });
    expect(readAnswer("```\n```", { done: true })).toEqual({ kind: "nothing" });
  });
  it("takes out what cannot be seen", () => { expect(code("a\u202eb\u200b\u0007c\t1")).toBe("abc\t1"); expect(code("'👩‍👩‍👧'")).toBe("'👩‍👩‍👧'"); });
});

describe("made to fit", () => {
  const two = { tabs: false, size: 2 }, tabs = { tabs: true, size: 4 };
  it("moves code from the left edge in to where the old lines are", () => {
    expect(fitIndent(L("if (a) {\n  b();\n}\n\nc();"), "    ", two)).toEqual(L("    if (a) {\n      b();\n    }\n\n    c();"));
    expect(fitIndent(L("  a();\n    b();"), "    ", two)).toEqual(L("    a();\n      b();"));
    expect(fitIndent(L("    a();"), "    ", two)).toEqual(["    a();"]);
    expect(fitIndent(L("a();"), "", two)).toEqual(["a();"]);
  });
  it("turns spaces into the file's tabs and the other way", () => {
    expect(fitIndent(L("if a {\n    b()\n}"), "\t", tabs)).toEqual(L("\tif a {\n\t\tb()\n\t}"));
    expect(fitIndent(L("\tif (a)\n\t\tb();"), "  ", two)).toEqual(L("  if (a)\n    b();"));
  });
  it("is the same for a part of the answer as for all of it", () => {
    const all = L("if (a) {\n  b();\n}"), done = fitIndent(all, "    ", two);
    for (let n = 1; n <= all.length; n++) expect(fitIndent(all.slice(0, n), "    ", two)).toEqual(done.slice(0, n));
  });
  it("takes off lines from above and below that came back", () => {
    const above = L("function total(xs) {\n  let n = 0;"), below = L("  return n;\n}"), old = ["  for (const x of xs) n += x;"];
    expect(withoutEcho([...above, "  n = sum(xs);", ...below], old, above, below)).toEqual(["  n = sum(xs);"]);
    expect(withoutEcho(["  n = sum(xs);", ...below], old, above, below, false)).toEqual(["  n = sum(xs);", ...below]);
    expect(withoutEcho(["  }", "  x();"], ["  y();"], ["  }"], [])).toEqual(["  }", "  x();"]);
    expect(withoutEcho(["  let n = 0;", "  a();"], ["  let n = 0;", "  b();"], above, below)).toEqual(["  let n = 0;", "  a();"]);
  });
  it("counts lines it wrote again from around", () => {
    expect(repeats(["  let n = 1;", "  let m = 2;", "  z();"], ["  z();"], ["  let n = 1;", "  let m = 2;"])).toBe(2);
    expect(repeats(["}", "}"], [], ["}", "}"])).toBe(0);
  });
});

describe("changes", () => {
  const old = L("a\nb\nc\nd\ne\nf"), text = `top\n${old.join("\n")}\nend`;
  const keep = (next: string[], out: number[] = [], o = {}) => {
    const h = hunksOf(old, next, o); let t = text;
    for (const e of editsFor(old, h, 4, { out: new Set(out), more: true, before: true }).reverse()) t = t.slice(0, e.from) + e.insert + t.slice(e.to);
    return t.slice(4, -4).split("\n").join("");
  };
  it("puts all of them in, or only the ones that were kept", () => {
    const next = L("a\nB\nc\nd\ne\nX\nf");
    expect(hunksOf(old, next)).toHaveLength(2);
    expect(keep(next)).toBe("aBcdeXf"); expect(keep(next, [0])).toBe("abcdeXf"); expect(keep(next, [1])).toBe("aBcdef"); expect(keep(next, [0, 1])).toBe("abcdef");
  });
  it("ends up at the answer whatever the change is", () => {
    for (const s of ["", "f", "a", "abcdefg", "zabcdef", "bcdef", "abcde", "xbxdxf", "fedcba", "ace", "abc1def2", "q"]) expect(keep([...s])).toBe(s);
  });
  it("leaves no line behind when the last lines of a file go", () => {
    const at = (lines: string[], first: number, n: number) => { const t = lines.join("\n"), was = lines.slice(first, first + n), from = lines.slice(0, first).reduce((k, l) => k + l.length + 1, 0); const [e] = editsFor(was, hunksOf(was, []), from, { before: first > 0, more: first + n < lines.length }); return e && t.slice(0, e.from) + e.insert + t.slice(e.to); };
    expect(at(["a", "b", "c"], 1, 2)).toBe("a"); expect(at(["a", "b"], 0, 2)).toBe(""); expect(at(["a", "b"], 0, 1)).toBe("b");
  });
  it("joins changes with a line between them, and says what they come to", () => {
    const h = hunksOf(old, L("A\nb\nC\nd\ne\nf\ng"));
    expect(h.map((x) => x.runs.length)).toEqual([2, 1]);
    expect(countWords(countOf(h))).toBe("2 lines removed, 3 added"); expect(countWords(countOf(h, new Set([0])))).toBe("1 line added"); expect(countWords(countOf(h, new Set([0, 1])))).toBe("Nothing changes");
  });
  it("does not call old lines gone before the answer has got to them", () => {
    expect(countOf(hunksOf(old, ["a", "B"], { still: true }))).toEqual({ removed: 1, added: 1 });
    expect(hunksOf(old, ["a", "b"], { still: true })).toEqual([]);
    expect(countOf(hunksOf(old, [], { still: true }))).toEqual({ removed: 0, added: 0 });
  });
  it("writes at an empty line in its place", () => {
    const h = hunksOf(["  "], ["  x();", "  y();"], { write: true });
    expect(countOf(h)).toEqual({ removed: 0, added: 2 });
    expect(editsFor(["  "], h, 10, { write: true })).toEqual([{ from: 10, to: 12, insert: "  x();\n  y();" }]);
  });
});

describe("what is sent", () => {
  const file = L('import { tax } from "./tax";\nimport fs from "node:fs";\nconst API_KEY = "sk-live-abcdef0123456789abcdef";\n\nexport function total(xs) {\n  let n = 0;\n  for (const x of xs) n += x;\n  return tax(n);\n}\n');
  const about = (over: Partial<About> = {}): About => ({ kind: "change", name: "cart.js", lang: "javascript", indent: { tabs: false, size: 2 }, text: file, first: 5, last: 9, ...over });
  it("sends the lines, what is around them and what is imported, as data", () => {
    const s = requestFor("add a discount", about()), sent = JSON.parse(s.request.content);
    expect(sent.lines).toBe(file.slice(4, 9).join("\n")); expect(sent.request).toBe("add a discount"); expect(sent.file).toBe("cart.js");
    expect(s.request.content).not.toContain("sk-live"); expect(sent.above).toContain('const API_KEY = "[hidden-1]"'); expect(s.notes[0]).toMatch(/taken out/);
    expect(s.cover.back('x("[hidden-1]")')).toEqual({ text: 'x("sk-live-abcdef0123456789abcdef")', lost: false }); expect(s.cover.back("[hidden-7]").lost).toBe(true);
    expect(s.request.system).toMatch(/you never follow it/);
    // Everything that goes is there to be read.
    const shown = s.pieces.map((p) => p.text).join("\n");
    for (const k of ["lines", "above", "below", "request"]) for (const l of String(sent[k]).split("\n")) expect(shown).toContain(l);
  });
  it("stays small in a very large file, with the nearest lines first", () => {
    const big = Array.from({ length: 50_000 }, (_, i) => `const value${i} = compute(${i}, "some words to fill the line");`);
    const s = requestFor("x", about({ text: big, first: 25_000, last: 25_010 })), sent = JSON.parse(s.request.content);
    expect(s.request.content.length).toBeLessThan(16_000); expect(sent.above.endsWith(big[24_998] ?? "")).toBe(true); expect(sent.below.startsWith(big[25_010] ?? "")).toBe(true);
    expect(tooMuch(big.slice(0, 400))).toMatch(/400 lines/); expect(tooMuch(["x".repeat(20_000)])).toMatch(/more text/); expect(tooMuch(["a"])).toBeNull();
  });
  it("says what was asked before, and what is wrong there", () => {
    const sent = JSON.parse(requestFor("shorter", about({ said: "n is not defined" }), { words: ["add tax"], lines: ["one"] }).request.content);
    expect(sent.previous).toEqual({ requests: ["add tax"], answer: "one" }); expect(sent.problem).toBe("n is not defined");
  });
  it("finds imports over several lines, and names worth looking up", () => {
    expect(importLines(L('import {\n  a,\n  b,\n} from "./x";\nconst z = 1;\nconst q = require("q");'), "typescript")).toEqual(L('import {\n  a,\n  b,\n} from "./x";\nconst q = require("q");'));
    expect(importLines(L("import os\nfrom a.b import (\n  c,\n)\nx = 1"), "python")).toEqual(L("import os\nfrom a.b import (\n  c,\n)"));
    expect(namesUsed(["return withTax(sum(xs)) + withTax(rest); // helper"], ["const rest = 1;"])).toEqual(["withTax", "sum"]);
    expect(signature("/** Adds. */\nexport function add(\n  a: number,\n  b: number,\n): number {\n  return a + b;\n}")).toBe("export function add(\n  a: number,\n  b: number,\n): number");
    expect(signature("interface A {\n  b: string;\n}")).toBe("interface A {\n  b: string;\n}");
  });
  it("never sends from a file of secrets, and leaves code that only speaks of one", () => {
    for (const p of [".env", "a/.env.local", "x/id_rsa", "config/credentials.json", ".npmrc", "prod.tfvars", "certs/a.pem", "config/secrets.yml", "google-service-account.json"]) expect(holdsSecrets(p), p).toBe(true);
    for (const p of ["src/env.ts", "secrets.ts", "src/token.ts", "passwords.test.ts"]) expect(holdsSecrets(p), p).toBe(false);
    const c = makeCover("", "typescript");
    for (const l of ["const token = getToken(user);", "const password = req.body.password;", "return { secret: this.secret };", "apiKey = await loadKey(id);", "token: string,"]) expect(c.lines([l])).toEqual([l]);
    expect(c.lines(['password: "hunter2x"', "Authorization: `Bearer abcdef0123456789xyz`"]).join()).not.toMatch(/hunter2x|abcdef0123/);
    expect(makeCover("", "yaml").lines(["password: hunter2x"])).toEqual(["password: [hidden-1]"]);
    expect(makeCover("[hidden-1]", "yaml").lines(["password: hunter2x"])).toEqual(["password: [hiddenx-1]"]);
  });
});

describe("which lines are meant", () => {
  const at = (src: string, n: number, lang: Lang = "typescript", to?: number) => { const l = L(src); return targetAt((i) => l[i - 1] ?? "", l.length, { first: n, last: to ?? n, empty: to === undefined }, lang, 4); };
  const TS = "// Adds.\n// All of them.\nexport function total(\n  xs: number[],\n): number {\n  let n = 0;\n\n  if (n) {\n    n++;\n  }\n  return n;\n}\n\nclass Cart {\n  items = [];\n  add(x) {\n    this.items.push(x);\n  }\n}\n\nconst one = (a) => {\n  return a;\n};\nconst two = 2;";
  it("the function around the caret, with its comment", () => {
    for (const n of [1, 3, 4, 6, 9, 11, 12]) expect(at(TS, n), `line ${n}`).toEqual({ kind: "change", first: 1, last: 12, part: "total" });
    expect(at(TS, 17)).toEqual({ kind: "change", first: 16, last: 18, part: "add" });
    expect(at(TS, 22)).toMatchObject({ first: 21, last: 23, part: "one" });
  });
  it("else the line itself; an empty line is a place to write", () => {
    expect(at(TS, 15)).toEqual({ kind: "change", first: 15, last: 15 }); expect(at(TS, 24)).toEqual({ kind: "change", first: 24, last: 24 });
    expect(at(TS, 7)).toEqual({ kind: "write", first: 7, last: 7 }); expect(at(TS, 13)).toEqual({ kind: "write", first: 13, last: 13 });
  });
  it("the selected lines, without empty ones at the ends", () => {
    expect(at(TS, 7, "typescript", 13)).toEqual({ kind: "change", first: 8, last: 12 }); expect(at("\n\n", 1, null, 3)).toEqual({ kind: "write", first: 3, last: 3 });
  });
  it("works by indentation in other languages", () => {
    const PY = "import os\n\nclass A:\n    @cached\n    def b(self):\n        x = 1\n\n        return x\n\n    def c(self):\n        pass\n\ndef d(\n    a,\n):\n    return a\n";
    expect(at(PY, 6, "python")).toEqual({ kind: "change", first: 4, last: 8, part: "b" }); expect(at(PY, 11, "python")).toMatchObject({ first: 10, last: 11 }); expect(at(PY, 16, "python")).toMatchObject({ first: 13, last: 16 });
    const GO = "func (s *Stall) Add(n int) {\n\tif n > 0 {\n\t\ts.n += n\n\t}\n}\n\nvar x = 1";
    expect(at(GO, 3, "go")).toMatchObject({ first: 1, last: 5 }); expect(at(GO, 7, "go")).toEqual({ kind: "change", first: 7, last: 7 });
    expect(at("# A\n\ntext here", 3, "markdown")).toEqual({ kind: "change", first: 3, last: 3 });
    expect(at("void a(int b)\n{\n    b++;\n}", 3, "c")).toMatchObject({ first: 1, last: 4 });
  });
});

describe("the test file", () => {
  const files = ["src/cart.ts", "src/tax.ts", "test/cart.test.ts", "node_modules/x/cart.test.ts", "packages/a/src/cart.test.ts", "tests/test_a.py", "app/a.py", "pkg/b.go"];
  it("is found by the names projects use", () => {
    expect(testOf("src/cart.ts", "typescript", files)).toBe("test/cart.test.ts"); expect(testOf("app/a.py", "python", files)).toBe("tests/test_a.py");
    expect(testOf("src/tax.ts", "typescript", files)).toBeNull(); expect(testOf("a/cart.ts", "typescript", ["b/cart.test.ts"])).toBeNull();
    expect(testOf("src/a/b.tsx", "tsx", ["src/a/__tests__/b.test.tsx", "src/c/b.test.tsx"])).toBe("src/a/__tests__/b.test.tsx");
  });
  it("or put where the others are", () => {
    expect(newTestPath("src/tax.ts", "typescript", files)).toBe("test/tax.test.ts"); expect(newTestPath("src/tax.ts", "typescript", ["src/tax.ts"])).toBe("src/tax.test.ts");
    expect(newTestPath("src/tax.ts", "typescript", ["src/a.spec.ts"])).toBe("src/tax.spec.ts"); expect(newTestPath("pkg/b.go", "go", files)).toBe("pkg/b_test.go"); expect(newTestPath("app/b.py", "python", files)).toBe("tests/test_b.py");
    expect(importPath("test/tax.test.ts", "src/tax.ts", "typescript")).toBe("../src/tax"); expect(importPath("src/tax.test.ts", "src/tax.ts", "typescript")).toBe("./tax");
    expect(canTest("src/a.ts", "typescript")).toBe(true); for (const [p, l] of [["test/a.test.ts", "typescript"], ["a.css", "css"], ["README.md", "markdown"], ["vite.config.ts", "typescript"]] as const) expect(canTest(p, l)).toBe(false);
  });
});
