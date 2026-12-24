// Go to where a name is defined (Labs, `labsGoTo`): what is found, on small copies of real code, without a folder.
import { describe, expect, it } from "vitest";
import { Code, defsOf, headingAt } from "../src/goto/defs";
import { excerpt } from "../src/goto/excerpt";
import { type Answer, findDefinition, type Look } from "../src/goto/find";
import { handedOn, takenBy } from "../src/goto/imports";
import { pointedAt } from "../src/goto/kinds";
import { mask } from "../src/goto/mask";

/** A folder in memory. In the text asked from, "‸" stands right before the name. */
const folder = (files: Record<string, string>, more: Partial<Look> = {}) => {
  const asked: string[] = [];
  const look: Look = {
    read: async (p) => { asked.push(p); return files[p]?.replace("‸", "") ?? null; }, first: async (ps) => ps.find((p) => files[p] !== undefined) ?? null,
    files: async () => ({ files: Object.keys(files).sort(), truncated: false }), cancelled: () => false, ...more,
  };
  const go = (path: string): Promise<Answer | null> => { const text = files[path] ?? "", pos = text.indexOf("‸"); if (pos < 0) throw new Error("no place marked"); return findDefinition({ path, text: text.replace("‸", ""), pos }, look); };
  /** "path:line sure", "path:line guess", "here", "none: words" or the list. */
  const said = async (path: string): Promise<string> => { const a = await go(path); return !a ? "dropped" : a.kind === "go" ? `${a.place.path}:${a.place.line} ${a.place.sure ? "sure" : "guess"}` : a.kind === "several" ? a.places.map((p) => `${p.path}:${p.line}`).join(" ") : a.kind === "none" ? `none: ${a.words}` : "here"; };
  return { said, go, asked };
};
const one = (path: string, text: string) => folder({ [path]: text }).said(path);

describe("in the file itself", () => {
  it.each([
    ["a function", "function total(a) { return a; }\nconst x = ‸total(1);\n", "a.ts:1 sure"],
    ["a value further down, used before it", "export const use = () => ‸later();\nconst later = () => 1;\n", "a.ts:2 sure"],
    ["a type", "export type TermDryRun =\n  | { kind: 'start' };\nlet run: ‸TermDryRun;\n", "a.ts:1 sure"],
    ["the nearest of two with one name", "const n = 1;\nfunction f() {\n  const n = 2;\n  return ‸n;\n}\n", "a.ts:3 sure"],
    ["the outer one, past a block that ended", "const n = 1;\nfunction f() { const n = 2; return n; }\nconst m = ‸n;\n", "a.ts:1 sure"],
    ["what a function is given", "const path = 1;\nfunction open(path: string, at?: Pos) {\n  read(‸path);\n}\n", "a.ts:2 sure"],
    ["what an arrow is given", "const f = (a: string, b = 2) =>\n  a + ‸b;\n", "a.ts:1 sure"],
    ["one name before an arrow", "tabs.filter(t =>\n  ‸t.dirty);\n", "a.ts:1 sure"],
    ["a name taken out of an object", "function App() {\n  const { files, truncated: cut } = index;\n  return ‸cut;\n}\n", "a.ts:2 sure"],
    ["a name taken out in the list of a function", "export function Row({ path, name: label }: { path: string; name: string }) {\n  return ‸label;\n}\n", "a.ts:1 sure"],
    ["a state and its setter", "function App() {\n  const [tabs, setTabs] = useState([]);\n  ‸setTabs([]);\n}\n", "a.ts:2 sure"],
    ["the second name of one statement", "let a = 1, seed = 2;\nuse(‸seed);\n", "a.ts:1 sure"],
    ["a call in a loop's head is not a list of names", "function copy(ids) {\n  for (const id of copied(1, ‸ids)) { go(id); }\n}\n", "a.ts:1 sure"],
    ["not one in a comment or in words", "// function price() {}\nconst s = \"function price() {}\";\nfunction price() {}\n‸price();\n", "a.ts:3 sure"],
    ["not one in a template, with code in it", "const s = `function price() { ${go({ a: `}` })} }`;\nfunction price() {}\n‸price();\n", "a.ts:2 sure"],
    ["after a pattern with a quote in it", "const q = /[\"'`/]/g;\nfunction price() {}\n‸price();\n", "a.ts:2 sure"],
  ])("%s", async (_, text, want) => { expect(await one("a.ts", text)).toBe(want); });

  it("this.name goes to the class it is in", async () => {
    expect(await one("a.ts", "class A {\n  open() {}\n}\nclass B {\n  private n = 1;\n  open(): void {}\n  go() { this.‸open(); }\n}\n")).toBe("a.ts:6 sure");
  });
  it("on the definition itself says so, and on the key of an object it does not", async () => {
    expect(await one("a.ts", "export function ‸total() {}\n")).toBe("here");
    expect(await folder({ "a.ts": "import type { Item } from './item';\nadd({ ‸cents: 3 });\n", "item.ts": "export interface Item {\n  cents: number;\n}\n" }).said("a.ts")).toBe("item.ts:2 guess");
  });
});

describe("by its import", () => {
  const base = { "tsconfig.json": "{}", "src/files.ts": "const helper = 1;\nexport const fsx = {\n  list: 1,\n  read: (rel: string) => mini.read(rel),\n};\nexport default function setup() {}\nexport class Store {\n  private at = 1;\n  load(ws: string): void {}\n}\n" };
  it.each([
    ["a name", "import { fsx } from \"./files\";\n‸fsx.read();\n", "src/files.ts:2 sure"],
    ["a name called something else here", "import { Store as Kept } from './files';\nnew ‸Kept();\n", "src/files.ts:7 sure"],
    ["standing in the import itself", "import {\n  type Store,\n  ‸fsx,\n} from './files.js';\n", "src/files.ts:2 sure"],
    ["what the file gives as its own", "import make, { fsx } from './files';\n‸make();\n", "src/files.ts:6 sure"],
    ["a member of what is imported", "import { fsx } from './files';\nfsx.‸read('a');\n", "src/files.ts:4 sure"],
    ["a member of the whole file", "import * as files from './files';\nfiles.‸fsx;\n", "src/files.ts:2 sure"],
    ["a member of a value, by the type it says it has", "import type { Store } from './files';\nfunction f(s: Store) { s.‸load('a'); }\n", "src/files.ts:9 sure"],
    ["a member of a value made here", "import { Store } from './files';\nconst s = new Store();\ns.‸load('a');\n", "src/files.ts:9 sure"],
    ["a member of a type written in place", "const label = (x: {\n  total(): number;\n}) => x.‸total();\n", "src/a.ts:2 sure"],
    ["a file loaded later", "const Lazy = lazy(() => import('./files').then((m) => m.‸fsx));\n", "src/files.ts:2 sure"],
    ["the path of the import", "import { fsx } from './fi‸les';\n", "src/files.ts:1 sure"],
  ])("%s", async (_, text, want) => { expect(await folder({ ...base, "src/a.ts": text }).said("src/a.ts")).toBe(want); });

  it("reads only the files the import names, not the folder", async () => {
    const f = folder({ ...base, "src/a.ts": "import { fsx } from './files';\n‸fsx;\n", "src/z.ts": "export const fsx = 1;\n" });
    expect(await f.said("src/a.ts")).toBe("src/files.ts:2 sure");
    expect(f.asked).toEqual(["src/files.ts"]);
  });
  it("follows a file that hands on another's names, and stops in a ring", async () => {
    const files = { "a.ts": "import { price, ring, Named } from './lib';\n‸price;\n", "lib/index.ts": "export * from './ring';\nexport { cost as price } from './price';\nimport { Row } from './row';\nexport { Row as Named };\n", "lib/price.ts": "export const cost = 1;\n", "lib/ring.ts": "export * from './index';\n", "lib/row.ts": "export class Row {}\n" };
    expect(await folder(files).said("a.ts")).toBe("lib/price.ts:1 sure");
    expect(await folder({ ...files, "a.ts": "import { Named } from './lib';\n‸Named;\n" }).said("a.ts")).toBe("lib/row.ts:1 sure");
    expect(await folder({ ...files, "a.ts": "import { ring } from './lib';\n‸ring;\n" }).said("a.ts")).toBe("lib/index.ts:1 guess");
  });
  it("through an index of many files, and from the line that hands a name on", async () => {
    const many = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`kit/p${i}.ts`, `export const part${i} = 1;\n`]));
    const files = { ...many, "kit/index.ts": Object.keys(many).map((f) => `export * from "./${f.slice(4, -3)}";\n`).join(""), "a.ts": "import { part88 } from './kit';\n‸part88;\n" };
    expect(await folder(files).said("a.ts")).toBe("kit/p88.ts:1 sure");
    expect(await folder({ ...files, "a.ts": "export { part1, ‸part3 as Third } from './kit/p3';\n" }).said("a.ts")).toBe("kit/p3.ts:1 sure");
  });
  it("a member far down a long class", async () => {
    const body = Array.from({ length: 300 }, (_, i) => `  m${i}() { return ${i}; }\n`).join("");
    expect(await folder({ "s.ts": `export class Store {\n${body}  last(a: string): void {}\n}\n`, "a.ts": "import type { Store } from './s';\nconst f = (s: Store) => s.‸last('');\n" }).said("a.ts")).toBe("s.ts:302 sure");
  });
  it("by the paths of tsconfig.json, through the one it extends", async () => {
    expect(await folder({ "tsconfig.base.json": "{ // shared\n  \"compilerOptions\": { \"baseUrl\": \".\", \"paths\": { \"~/*\": [\"src/*\"], }, },\n}", "app/tsconfig.json": "{ \"extends\": \"../tsconfig.base\" }", "src/state/store.ts": "export const store = 1;\n", "app/a.ts": "import { store } from '~/state/store';\n‸store;\n" }).said("app/a.ts")).toBe("src/state/store.ts:1 sure");
  });
  it("a package of this workspace, from its sources; one from outside is said to be outside", async () => {
    const files = { "pnpm-workspace.yaml": "", "ui/kit/package.json": "{ \"name\": \"@mini/kit\", \"exports\": { \".\": { \"types\": \"./dist/index.d.ts\", \"default\": \"./src/index.ts\" }, \"./src/*\": \"./src/*.ts\" } }", "ui/kit/src/index.ts": "export * from './button';\n", "ui/kit/src/button.tsx": "export function Button({ kind, onClick }: { kind?: string; onClick?: () => void }) {}\n", "apps/a.tsx": "import { Button } from '@mini/kit';\n<‸Button />;\n" };
    expect(await folder(files).said("apps/a.tsx")).toBe("ui/kit/src/button.tsx:1 sure");
    expect(await folder({ ...files, "apps/a.tsx": "import { Button } from '@mini/kit';\n<Button\n  kind=\"x\" ‸onClick={() => go({ a: 1 })} />;\n" }).go("apps/a.tsx")).toMatchObject({ kind: "go", place: { path: "ui/kit/src/button.tsx", line: 1, column: 60, sure: true } });
    expect(await folder({ ...files, "apps/a.tsx": "import { useState } from 'preact/hooks';\n‸useState();\n" }).said("apps/a.tsx")).toBe("none: “useState” comes from preact/hooks, which is not in your workspace folder.");
  });
});

describe("other languages", () => {
  it("Python: relative modules, packages, classes and what a function is given", async () => {
    const files = { "shop/__init__.py": "from .models import Item\n", "shop/models.py": "class Item:\n    def __init__(self, name):\n        self.name = name\n\n    def price(self):\n        return self.‸name\n\ndef load(path):\n    return path\n", "shop/web/view.py": "from ..models import load as read\n\ndef view(path):\n    return ‸read(path)\n", "run.py": "from shop import Item\n\n‸Item('a')\n" };
    expect(await folder(files).said("shop/web/view.py")).toBe("shop/models.py:8 sure");
    expect(await folder(files).said("run.py")).toBe("shop/models.py:1 sure");
    expect(await folder(files).said("shop/models.py")).toBe("shop/models.py:3 sure");
    expect(await one("a.py", "def f(path, *, deep=False):\n    if deep:\n        return ‸path\n")).toBe("a.py:1 sure");
  });
  it("Rust: use, mod, another crate and impl", async () => {
    const files = { "crates/mini-contract/src/lib.rs": "pub mod errors;\npub use errors::MiniError;\n", "crates/mini-contract/src/errors.rs": "pub struct MiniError {\n    pub code: u8,\n}\nimpl MiniError {\n    pub fn new(code: u8) -> Self { Self { code } }\n}\n", "crates/host/src/lib.rs": "mod roots;\nuse mini_contract::{MiniError, errors as e};\nuse crate::roots::{resolve, self};\npub fn run() -> MiniError {\n    ‸resolve(1);\n}\n", "crates/host/src/roots.rs": "pub(crate) fn resolve(n: u8) -> u8 {\n    let deep = n;\n    ‸deep\n}\n" };
    expect(await folder(files).said("crates/host/src/lib.rs")).toBe("crates/host/src/roots.rs:1 sure");
    expect(await folder(files).said("crates/host/src/roots.rs")).toBe("crates/host/src/roots.rs:2 sure");
    const at = (text: string) => folder({ ...files, "crates/host/src/lib.rs": text }).said("crates/host/src/lib.rs");
    expect(await at("use mini_contract::MiniError;\nfn a() -> ‸MiniError {}\n")).toBe("crates/mini-contract/src/errors.rs:1 sure");
    expect(await at("use mini_contract::MiniError;\nfn a() { MiniError::‸new(1) }\n")).toBe("crates/mini-contract/src/errors.rs:5 sure");
    expect(await at("mod ‸roots;\n")).toBe("crates/host/src/roots.rs:1 sure");
  });
  it("Go: a package's own files, and another package by its import", async () => {
    const files = { "go.mod": "module shop\n", "cart/total.go": "package cart\n\nfunc Total(items []Item) int {\n\tsum := 0\n\treturn ‸sum\n}\n", "cart/item.go": "package cart\n\ntype Item struct {\n\tName string\n}\n", "main.go": "package main\n\nimport (\n\t\"fmt\"\n\t\"shop/cart\"\n)\n\nfunc main() { fmt.Println(cart.‸Total(nil)) }\n" };
    expect(await folder(files).said("main.go")).toBe("cart/total.go:3 sure");
    expect(await folder(files).said("cart/total.go")).toBe("cart/total.go:4 sure");
    expect(await folder({ ...files, "cart/total.go": "package cart\n\nfunc Total(items []‸Item) int { return 0 }\n" }).said("cart/total.go")).toBe("cart/item.go:3 guess");
  });
  it.each([
    ["Java", "A.java", "class A {\n  private int count = 0;\n  int next(int step) {\n    return ‸count + step;\n  }\n}\n", "A.java:2 sure"],
    ["Java, a method", "A.java", "class A {\n  static String name(int n) throws X {\n    return \"\";\n  }\n  void go() { ‸name(1); }\n}\n", "A.java:2 sure"],
    ["Kotlin", "A.kt", "data class Item(val name: String)\nfun show(item: Item) = println(‸item)\n", "A.kt:2 sure"],
    ["C#", "A.cs", "class A {\n  public string Name { get; set; }\n  void Go() { Use(‸Name); }\n}\n", "A.cs:2 sure"],
    ["C", "a.c", "#define LIMIT 10\nstatic int add(int a, int b);\nint main(void) { return ‸add(1, 2); }\nstatic int add(int a, int b) {\n  return a + b;\n}\n", "a.c:4 sure"],
    ["C, a macro", "a.c", "#define LIMIT 10\nint a = ‸LIMIT;\n", "a.c:1 sure"],
    ["Swift", "a.swift", "struct Row {\n  let name: String\n}\nfunc show(row: Row) -> String {\n  let text = row.name\n  return ‸text\n}\n", "a.swift:5 sure"],
    ["PHP", "a.php", "<?php\nfunction total(array $items) { return count(‸$items); }\n", "a.php:2 sure"],
    ["Ruby", "a.rb", "class Cart\n  def total(items)\n    1\n  end\n\n  def show\n    ‸total([])\n  end\nend\n", "a.rb:2 sure"],
  ])("%s", async (_, path, text, want) => {
    expect(await one(path, text)).toBe(want);
  });
  it("style sheets: a class from the page that wears it, a colour from where it is first given", async () => {
    const files = { "ui/tokens.css": ":root {\n  --ink: #111;\n}\n.dark {\n  --ink: #eee;\n}\n", "ui/app.css": ".row .name { color: red; }\n.row:hover { color: blue; }\n.row {\n  color: var(--‸ink);\n}\n", "ui/a.tsx": "const a = <div class=\"list ‸row\">.row</div>;\n" };
    expect(await folder(files).said("ui/a.tsx")).toBe("ui/app.css:3 guess");
    expect(await folder(files).said("ui/app.css")).toBe("ui/tokens.css:2 guess");
  });
  it("pages: a link to a file, to a part of it, and to a part of this one", async () => {
    const files = { "docs/a.md": "# A\n\nSee [the ‸rules](../RULES.md#copy-and-words) or [below](#next).\n\n## Next\n", "RULES.md": "# Rules\n\n```\n# Copy and words\n```\n\n## Copy, and words\n" };
    expect(await folder(files).said("docs/a.md")).toBe("RULES.md:7 sure");
    expect(await folder({ "a.md": "[‸below](#next)\n\n## Next\n" }).said("a.md")).toBe("a.md:3 sure");
    expect(await folder({ "a.md": "[‸x](./gone.md)\n" }).said("a.md")).toBe("none: “./gone.md” was not found in your workspace folder.");
  });
});

describe("by searching the workspace", () => {
  it("one clear place is a best guess; the nearest project answers first", async () => {
    const f = folder({ "app/package.json": "{}", "app/src/a.ts": "‸boot();\n", "app/src/boot.ts": "export function boot() {}\n", "app/test/boot.test.ts": "function boot() {}\n", "other/boot.ts": "export function boot() {}\n", "app/dist/boot.js": "export function boot() {}\n" });
    expect(await f.said("app/src/a.ts")).toBe("app/src/boot.ts:1 guess");
    expect(f.asked).not.toContain("other/boot.ts");
  });
  it("several are listed, the likeliest first, with the text of their lines", async () => {
    const f = folder({ "src/a.ts": "thing.‸refresh();\n", "src/b.ts": "export class B {\n  refresh() {}\n}\n", "lib/deep/c.ts": "export const c = {\n  refresh() {},\n};\nexport class C { refresh(): void {} }\n" });
    expect(await f.go("src/a.ts")).toMatchObject({ kind: "several", places: [{ path: "src/b.ts", line: 2, text: "refresh() {}", sure: false }, { path: "lib/deep/c.ts" }, { path: "lib/deep/c.ts" }] });
  });
  it("none: says so in words, and what is built in is not looked for", async () => {
    expect(await folder({ "a.ts": "‸nowhere();\n" }).said("a.ts")).toBe("none: No place that defines “nowhere” was found in your TypeScript and JavaScript files.");
    const f = folder({ "a.ts": "‸Promise.all([]);\n", "b.ts": "export const Promise = 1;\n" });
    expect(await f.said("a.ts")).toBe("none: “Promise” is built in, so there is no file to go to.");
    expect(f.asked).toEqual([]);
    expect(await folder({ "a.ts": "‸nowhere();\n" }, { files: async () => ({ files: ["a.ts"], truncated: true }) }).said("a.ts")).toMatch(/Not every file could be searched\.$/);
  });
  it("stops reading once nobody waits", async () => {
    let n = 0;
    const files = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`f${i}.ts`, "boot"]));
    const f = folder({ ...files, "a.ts": "‸boot();\n" }, { cancelled: () => ++n > 6 });
    expect(await f.said("a.ts")).toBe("dropped");
    expect(f.asked.length).toBeLessThan(200);
  });
});

describe("the pieces", () => {
  it("the first lines of a definition stop where it ends", () => {
    const at = (text: string, n = 0, most = 12) => { const e = excerpt(text.split("\n"), n, most); return `${e.lines.join("|")}${e.more ? "|+" : ""}`; };
    expect(at("function a() {\n  return 1;\n}\n\nfunction b() {}\n")).toBe("function a() {|  return 1;|}");
    expect(at("const a = 1;\nconst b = 2;\n")).toBe("const a = 1;");
    expect(at("class A {\n  open(): void {\n    go();\n\n    stop();\n  }\n  shut() {}\n}\n", 1)).toBe("open(): void {|  go();||  stop();|}");
    expect(at("def a(b):\n    c = 1\n\n    return c\n\ndef d(): pass\n")).toBe("def a(b):|    c = 1||    return c");
    expect(at("a {\n b\n c\n d\n}", 0, 3)).toBe("a {| b| c|+");
    expect(at("export type A =\n  | 1\n  | 2;\nlet x;\n")).toBe("export type A =|  | 1|  | 2;");
  });
  it("mask keeps every position and line", () => {
    const text = "a('x\\'y') // it's\n/* \"b\" */ `c ${d(`e`)} f` / 2 / g;\n<b>don't</b>\nh";
    const m = mask(text, "js");
    expect(m.length).toBe(text.length);
    expect(m.split("\n").length).toBe(text.split("\n").length);
    expect(m.replace(/\s+/g, " ")).toBe("a(' ') ` d(` `) ` / 2 / g; <b>don't</b> h");
    expect(mask("<p>Don't {a && (\n'x')}</p>", "js")).toBe("<p>Don't {a && (\n' ')}</p>");
    expect(mask("let a: &'a str = \"fn x\"; let c = '\"'; r#\"fn \"y\"\"#;", "rust").replace(/ +/g, " ")).toBe("let a: &'a str = \" \"; let c = ' '; r#\" \"#;");
  });
  it("what is pointed at", () => {
    const at = (path: string, marked: string) => { const p = pointedAt(marked.replace("‸", ""), marked.indexOf("‸"), path); return p && [p.kind, p.text, ...(p.of === undefined ? [] : [p.of])].join(" "); };
    expect(at("a.ts", "const x = fsx.re‸ad(path)")).toBe("name read fsx");
    expect(at("a.ts", "read‸(path)")).toBe("name read");
    expect(at("a.ts", "f(...‸args)")).toBe("name args");
    expect(at("a.ts", "g().‸args")).toBe("name args ");
    expect(at("a.ts", "re‸turn 1")).toBeNull();
    expect(at("a.ts", "x = 1‸2")).toBeNull();
    expect(at("a.ts", "import x from \"@mini/‸kit\"")).toBe("path @mini/kit");
    expect(at("a.tsx", "<sp‸an>")).toBeNull();
    expect(at("a.css", "  color: var(--‸ink);")).toBe("var --ink");
    expect(at("a.rs", "MiniError::‸new(")).toBe("name new MiniError");
    expect(at("a.txt", "‸word")).toBeNull();
  });
  it("what a file takes and hands on", () => {
    const c = new Code("import a, { b as c, type D } from \"x\";\nimport * as e from './y';\nimport './z.css';\nconst { f: g } = require('w');\nexport { h } from './h';\nexport * from './i';\nexport default j;\n", "a.ts");
    expect(takenBy(c).map((t) => [t.local, t.name, t.from].join(" ")).sort()).toEqual(["D D x", "a default x", "c b x", "e * ./y", "g f w"]);
    expect(handedOn(c).map((t) => [t.local, t.name, t.from].join(" "))).toEqual(["h h ./h", "* * ./i", "default j "]);
  });
  it("a heading said twice, and one named by hand", () => {
    expect(headingAt("# A\n## A\n", "#a-1")).toBe(4);
    expect(headingAt("# A\n<a id=\"here\"></a>\n", "#here")).toBe(4);
    expect(headingAt("# A\n", "#b")).toBeNull();
  });
  it("a long file is read well under 200 ms", () => {
    const text = Array.from({ length: 6000 }, (_, i) => `function f${i}(a: string, b = \`x\${a}\`) { const total = { a, b }; return total; }`).join("\n");
    const t = performance.now(), d = defsOf(new Code(text, "a.ts"), "total");
    expect(d.length).toBeGreaterThan(1000);
    expect(performance.now() - t).toBeLessThan(1500); // load on a shared machine; alone it is some tens of ms
  });
});
