// See a value when it runs (Labs, `labsSeeValue`): where the line goes in each language, when it says why not, and that exactly the
// lines Mini added are known again. The last test runs a real program with every line it would add, one at a time.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { goLanguage } from "@codemirror/lang-go";
import { javascriptLanguage, tsxLanguage } from "@codemirror/lang-javascript";
import { phpLanguage } from "@codemirror/lang-php";
import { pythonLanguage } from "@codemirror/lang-python";
import { rustLanguage } from "@codemirror/lang-rust";
import { expect, it } from "vitest";
import type { Lang } from "../src/langs/names";
import { addedIn, familyOf, lineFor, newId, without } from "../src/seevalue/lines";
import { lineAt, SAY, whereTo } from "../src/seevalue/place";

const TREES: Partial<Record<string, { parser: { parse(t: string): unknown } }>> = { javascript: javascriptLanguage, tsx: tsxLanguage, python: pythonLanguage, go: goLanguage, rust: rustLanguage, php: phpLanguage };
/** `‸` is the cursor, `«…»` a selection. What comes back: the text with the line in it, or why not. */
function show(lang: Exclude<Lang, null>, marked: string, path = ""): string {
  const a = marked.search(/[‸«]/), b = marked.includes("«") ? marked.indexOf("»") - 1 : a, text = marked.replace(/[‸«»]/g, "");
  const tree = (TREES[lang]?.parser.parse(text) ?? null) as Parameters<typeof whereTo>[2], s = whereTo(text, lang, tree, a, b, path);
  if (!s.ok) return s.why;
  const e = lineAt(text, familyOf(lang) ?? "js", "ab2c", s), next = text.slice(0, e.from) + e.insert + text.slice(e.from), known = addedIn(next, lang);
  // Whatever goes in is known again, and comes out without a trace.
  expect(known).toHaveLength(1);
  expect(without(next, known)).toBe(text);
  return next;
}
const js = (t: string) => show("javascript", t), py = (t: string) => show("python", t), log = (v: string) => `console.log("mini:ab2c", { ${v} });`;

it("after the statement, with its indentation, also one that runs over several lines", () => {
  expect(js("function f() {\n  const ‸a = 1;\n  g();\n}\n")).toBe(`function f() {\n  const a = 1;\n  ${log("a")}\n  g();\n}\n`);
  expect(js("const big = items\n  .filter((x) => x.ok)\n  .map(‸n);\nnext();\n")).toBe(`const big = items\n  .filter((x) => x.ok)\n  .map(n);\n${log("n")}\nnext();\n`);
  expect(js("\tuser.na‸me = 1; // set\n")).toBe(`\tuser.name = 1; // set\n\t${log('"user.name": user.name')}\n`);
  expect(js("const a = 1")).toBe(SAY.pick);
  expect(js("f(1);\nconst ‸a = 1")).toBe(`f(1);\nconst a = 1\n${log("a")}`);
  expect(js("const ‸a = 1\nconst b = 2\n")).toBe(`const a = 1\n${log("a").slice(0, -1)}\nconst b = 2\n`); // as the file writes them
  expect(js("const a = 1\nif (a) {\n}\n[‸b, c] = [c, b]\n")).toBe(`const a = 1\nif (a) {\n}\n[b, c] = [c, b]\n${log("b").slice(0, -1)}\n`);
  expect(js("const a = 1\nif (a) {\n}\n[b, c] = [c, «b + 1»]\n")).toBe(`const a = 1\nif (a) {\n}\n${log('"b + 1": b + 1')}\n[b, c] = [c, b + 1]\n`); // or the next line would go on with it
});

it("before what leaves or decides, and before a value that is about to change", () => {
  expect(js("function f(a) {\n  return ‸a;\n}\n")).toBe(`function f(a) {\n  ${log("a")}\n  return a;\n}\n`);
  expect(js("function f(a) {\n  return «a + 1»;\n}\n")).toBe(`function f(a) {\n  ${log('"a + 1": a + 1')}\n  return a + 1;\n}\n`);
  expect(js("if (‸ok) {\n  go();\n}\n")).toBe(`${log("ok")}\nif (ok) {\n  go();\n}\n`);
  expect(js("x = «x + 1»;\n")).toBe(`${log('"x + 1": x + 1')}\nx = x + 1;\n`);
  expect(show("rust", "fn f(s: String) -> usize {\n    eat(‸s)\n}\n")).toBe('fn f(s: String) -> usize {\n    eprintln!("mini:ab2c s = {:?}", s);\n    eat(s)\n}\n');
  expect(show("shell", 'echo "$na‸me"\n')).toBe("printf 'mini:ab2c $name = %s\\n' \"$name\" >&2\necho \"$name\"\n");
});

it("first in the block of what the loop, the function or the catch names", () => {
  expect(js("for (const ‸i of xs) {\n  go(i);\n}\n")).toBe(`for (const i of xs) {\n  ${log("i")}\n  go(i);\n}\n`);
  expect(js("while (‸n > 0) {\n}\n")).toBe(`while (n > 0) {\n  ${log("n")}\n}\n`);
  expect(js("const f = async (‸a, b) => {\n  await b;\n};\n")).toBe(`const f = async (a, b) => {\n  ${log("a")}\n  await b;\n};\n`);
  expect(py('def f(‸a):\n    """What it does."""\n    return a\n')).toBe('def f(a):\n    """What it does."""\n    print("mini:ab2c a =", repr(a))\n    return a\n');
  expect(show("go", 'package main\n\nimport "fmt"\n\nfunc main() {\n\tif ‸err := f(); err != nil {\n\t\tfmt.Println(err)\n\t}\n}\n')).toContain('err != nil {\n\t\tfmt.Printf("mini:ab2c err = %+v\\n", err)\n\t\tfmt');
  expect(show("ruby", "xs.each do |‸x|\n  go(x)\nend\n")).toBe('xs.each do |x|\n  warn("mini:ab2c x = " + x.inspect)\n  go(x)\nend\n');
  expect(show("shell", "while read -r ‸line; do\n  go\ndone\n")).toBe("while read -r line; do\n  printf 'mini:ab2c $line = %s\\n' \"$line\" >&2\n  go\ndone\n");
});

it("in JSX, before the return it is part of", () => {
  expect(show("tsx", "function A({ n }) {\n  return (\n    <b title={‸n}>text</b>\n  );\n}\n")).toBe(`function A({ n }) {\n  ${log("n")}\n  return (\n    <b title={n}>text</b>\n  );\n}\n`);
  expect(show("tsx", "const a = <b>te‸xt</b>;\n")).toBe(SAY.words);
});

it("says why it does not go there", () => {
  expect(js("const a = \"so‸me\";\n")).toBe(SAY.words);
  expect(js("// a no‸te\n")).toBe(SAY.words);
  expect(js("const t = `one ‸two`;\n")).toBe(SAY.words);
  expect(js("const n = xs.map((x) => ‸x.id);\n")).toBe(SAY.arrow);
  expect(js("if (a) ‸b.c = 1;\n")).toBe(SAY.braces);
  expect(js("f(«next()»);\n")).toBe(SAY.twice);
  expect(js("const a = u ? «u.name» : 1;\n")).toBe(SAY.sometimes);
  expect(js("‸total(1);\n")).toBe(SAY.func);
  expect(js("class A { b = ‸c; }\n")).toBe(SAY.klass);
  expect(js("function f() { return ‸a; }\n")).toBe(SAY.same);
  expect(js("const x = «a +» 1;\n")).toBe(SAY.pick);
  expect(py("ys = [‸x for x in xs]\n")).toBe(SAY.inner);
  expect(py("if a: ‸b = 1\n")).toBe(SAY.same);
  expect(show("go", "package main\n\nfunc main() {\n\t‸x := 1\n}\n")).toBe(SAY.fmt);
  expect(show("go", 'package main\n\nimport "fmt"\n\nvar ‸x = 1\n')).toBe(SAY.outside);
  expect(show("ruby", "def last\n  ‸found = @items.last\nend\n")).toContain("what the method gives back");
  expect(show("shell", "make\nif [ $‸? -ne 0 ]; then\n  exit 1\nfi\n")).toContain("changes with every command");
  expect(show("shell", "echo '$‸name'\n")).toBe(SAY.words);
  expect(show("shell", "cat <<EOF\n$na‸me\nEOF\n")).toBe(SAY.words);
  expect(show("css", "a { col‸or: red }")).toBe(SAY.lang);
  expect(show("typescript", "declare const ‸a: string;", "x.d.ts")).toBe(SAY.types);
});

it("of a call, what it is kept in: looking does nothing twice", () => {
  expect(js("const a = «await get()»;\n")).toBe(`const a = await get();\n${log("a")}\n`);
  expect(js("«n--»;\n")).toBe(`n--;\n${log("n")}\n`);
  expect(js("‸items.push(1);\n")).toBe(`items.push(1);\n${log("items")}\n`);
  expect(js("items.pu‸sh(1);\n")).toBe(`items.push(1);\n${log("items")}\n`);
  expect(js("const a = «b.trim()» + c;\n")).toContain('"b.trim()": b.trim()'); // this only reads
});

it("a name with quotes, braces or percent signs in it stays a line that runs", () => {
  expect(js("const a = b + «c['x\\\\'][\"y\"]»;\n")).toContain(`{ "c['x\\\\\\\\']['y']": c['x\\\\']["y"] }`);
  expect(lineFor("py", "ab2c", 'd["a"]')).toBe(`print("mini:ab2c d['a'] =", repr(d["a"]))`);
  expect(lineFor("go", "ab2c", 'm["100%"]')).toBe(`fmt.Printf("mini:ab2c m[100] = %+v\\n", m["100%"])`);
  expect(lineFor("php", "ab2c", "$a['b']")).toBe("error_log('mini:ab2c $a[b] = ' . json_encode($a['b'], 832));");
  expect(lineFor("ruby", "ab2c", 'h["#{x}"]')).toBe(`warn("mini:ab2c h['x'] = " + (h["#{x}"]).inspect)`.replace("h['x']", "h[x]"));
});

it("knows its lines again after a program tidied them, and no others", () => {
  const text = [
    'console.log("mini:aaaa", { a });', "console.log('mini:bbbb', { b })", 'console.log("mini:cccc", {', '  "a.b": a.b,', "});",
    '// console.log("mini:dddd", { d });', 'const s = `', 'console.log("mini:eeee", { e });', "`;", 'console.log("mini:ffff", { f }); go();', 'console.log("mini: hello");', 'console.log("done", { a });', "",
  ].join("\n");
  const list = addedIn(text, "javascript");
  expect(list.map((l) => [l.id, l.line, l.name])).toEqual([["aaaa", 1, "a"], ["bbbb", 2, "b"], ["cccc", 3, "a.b"]]);
  expect(without(text, list)).toBe(text.split("\n").slice(5).join("\n"));
  expect(without("a = 1\r\nprint(\"mini:aaaa a =\", repr(a))\r\nb\r\n", addedIn("a = 1\r\nprint(\"mini:aaaa a =\", repr(a))\r\nb\r\n", "python"))).toBe("a = 1\r\nb\r\n");
  expect(without('a\nconsole.log("mini:aaaa", { a });', addedIn('a\nconsole.log("mini:aaaa", { a });', "javascript"))).toBe("a");
  expect(addedIn('def f(a):\n    print("mini:aaaa a =", repr(a))\n\nf(1)\n', "python")[0]?.needed).toBe(true);
  expect(addedIn('if (a)\n  console.log("mini:aaaa", { a });\n', "javascript")[0]?.needed).toBe(true);
  expect(addedIn('if (a) {\n  console.log("mini:aaaa", { a });\n}\n', "javascript")[0]?.needed).toBeUndefined();
});

it("four letters nobody has yet", () => {
  let n = 0;
  expect(newId((id) => id === "aaaa", () => (n++ < 4 ? 0 : 0.99))).toBe("9999");
});

it("a program does and prints the same with every line it would add", { timeout: 60_000 }, () => {
  const text = [
    'const items = [{ name: "Oat", qty: 2 }, { name: "Tea", qty: 1 }];', "const user = null;", "function total(list, { rate = 2, ...rest } = {}) {", "  let sum = 0;", "  for (const item of list) {", "    sum += item.qty * rate;", "  }",
    "  let n = 2;", "  while (n > 0) {", "    n--;", "  }", "  if (sum > 30) {", "    return sum;", "  } else if (user && user.name) {", "    return user.name;", "  }", "  return sum", "    + Object.keys(rest).length;", "}",
    "const loop = { items };", "loop.self = loop;", "try { null.x; } catch (err) {", "  console.log(err.message);", "}", "switch (items.length) {", "  case 2: {", "    const deep = `in $" + "{items.length} now`;", "    console.log(deep);", "  }", "}",
    'console.log(total(items), user ? user.name : 0, items.map((i) => i.name).join());', "",
  ].join("\n");
  const dir = mkdtempSync(join(tmpdir(), "see-value-")), run = (t: string) => { writeFileSync(join(dir, "a.mjs"), t); const r = spawnSync(process.execPath, [join(dir, "a.mjs")], { encoding: "utf8" }); return { code: r.status, out: r.stdout.replace(/^mini:ab2c (?:\{\n[\s\S]*?^\}|.*)\n/gm, "") }; };
  try {
    const want = run(text), tree = javascriptLanguage.parser.parse(text), done = new Set<string>();
    expect(want.code).toBe(0);
    for (const m of text.matchAll(/[A-Za-z_$][\w$]*/g)) {
      const s = whereTo(text, "javascript", tree, m.index + 1, m.index + 1);
      if (!s.ok || done.has(`${s.at} ${s.expr}`)) continue;
      done.add(`${s.at} ${s.expr}`);
      const e = lineAt(text, "js", "ab2c", s);
      expect(run(text.slice(0, e.from) + e.insert + text.slice(e.from)), e.insert).toEqual(want);
    }
    expect(done.size).toBeGreaterThan(25);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
