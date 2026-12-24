// The definition finder against real-world shapes, by language: what is one, and what must not be taken for one.
import { describe, expect, it } from "vitest";
import { mask } from "../src/names/mask";
import { familyOf } from "../src/names/model";
import { defsIn, isMade } from "../src/names/scan";

/** Each definition as "kind owner.name", with `+` when other files can use it, `~` for a promise, `(in)` for one inside a function. */
const read = (path: string, text: string): string[] => defsIn(path, text).map((d) => {
  if (d.kind !== "heading") expect(text.slice(d.from, d.from + d.name.length)).toBe(d.name);
  return `${d.kind} ${d.owner ? `${d.owner}.` : ""}${d.name}${d.shared ? "+" : ""}${d.weak ? "~" : ""}${d.local ? " (in)" : ""}`;
});

const TABLE: [string, string, string, string[]][] = [
  // ------------------------------------------------------------ JavaScript and TypeScript
  ["a.ts", "functions of every kind", "export function go<T>(a: { b: T }): { c: T } { return { c: a.b }; }\nasync function* walk() {}\nconst run = async (x) => x;\nexport const pick = <T,>(x: T): T => x;\nlet later = function () {};\nconst one = x => x;", ["function go+", "function walk", "function run", "function pick+", "function later", "function one"]],
  ["a.ts", "not calls, strings, comments, keys or patterns", "go();\nfunctionLike(1);\n// function a() {}\n/* class B {} */\nconst s = 'function c() {}', t = `const d = 1; ${go()} class E {}`;\nconst o = { f: 1, g() {}, h: () => 1, function: 2 };\nif (x) { type = 3; }\nconst r = /function j() {}/g;\nx.class = y.const;", ["constant s", "constant t", "constant o", "constant r"]],
  ["a.ts", "types and their members", "export type Id = string;\nexport interface Row<T = {}> extends Base<T> {\n  readonly id: Id;\n  name?: string\n  move(to: { x: number }): void;\n  on: (e: Event) => void;\n  [key: string]: unknown;\n}\ntype State = { state: 'open'; at: number } | { state: 'closed' };\nenum Color { Red, Green = 2, Blue = 'b' }\ndeclare global { interface Window { mini: 1 } }", ["type Id+", "type Row+", "property Row.id", "property Row.name", "method Row.move", "property Row.on", "type State", "property State.state", "property State.at", "property State.state", "type Color", "value Color.Red", "value Color.Green", "value Color.Blue", "type Window", "property Window.mini"]],
  ["a.ts", "a class and what is inside it", "@Injectable({ a: 1 })\nexport default class Shop<T> extends Base implements I {\n  static readonly max = 3;\n  #till: Till | null = null;\n  private items = new Map<string, T>();\n  onSell = (x: T) => { this.items.get(x); };\n  constructor(private readonly db: Db) { super(); if (db) { go(); } }\n  get size(): number { return this.items.size }\n  async *sell(x: T, { y }: P = {}): AsyncGenerator<T> { yield x; }\n  abstract close(): void;\n  @Input() name: string;\n}", ["class Shop+", "property Shop.max", "property Shop.#till", "property Shop.items", "method Shop.onSell", "method Shop.size", "method Shop.sell", "method Shop.close~", "property Shop.name"]],
  ["a.tsx", "components, and functions inside them", "export function Card({ a }: P) {\n  const press = () => {};\n  const n = 1;\n  function inner() {}\n  return <div onClick={press}>Don't {n} let go = 1</div>;\n}\nexport const Row = memo(function Row() { return null; });\nconst MAX_ROWS = 3;", ["component Card+", "function press (in)", "function inner (in)", "component Row+", "component Row (in)", "constant MAX_ROWS"]],
  ["a.ts", "several at once, and patterns", "export const { a, b: c, ...rest } = make(), [d] = list;\nlet x = 1, y = (p) => p, z: Map<string, number>;\nvar q;", ["constant a+", "constant c+", "constant rest+", "variable x", "function y", "variable z", "variable q"]],
  ["a.ts", "exported below, and overloads", "function a(x: string): void;\nfunction a(x: number): void;\nfunction a(x: unknown) {}\nclass B {}\nconst c = 1;\nexport { a, B as Bee };\nexport default c;", ["function a+~", "function a+~", "function a+", "class B+", "constant c+"]],
  ["a.js", "the older ways", "exports.go = function () {};\nmodule.exports.stop = () => {};\nmodule.exports = { keep };\nfunction keep() {}\nShop.prototype.sell = function (x) {};\nif (exports.go == 1) {}", ["function go+", "function stop+", "function keep+", "method Shop.sell"]],
  ["a.ts", "as const is not a constant", "export const A = ['x'] as const satisfies readonly string[];\nconst B = { a: 1 } as const\nexport type C = typeof A;", ["constant A+", "constant B", "type C+"]],
  ["a.ts", "namespaces, and a bracket left open in a pattern", "export namespace Geo { export const one = 1; export function two() {} function three() {} }\nconst re = /[{]/;\nexport function after() {}", ["module Geo+", "constant Geo.one+", "function Geo.two+", "function Geo.three", "constant re", "function after+"]],
  // ------------------------------------------------------------ Python
  ["a.py", "functions, classes, members, constants", "MAX = 3\nname: str = 'x'\ncount = 0\ncount = 1\n\n@dataclass\nclass Shop(Base):\n    rate: float = 1.0\n    kind = 'a'\n    open: bool\n\n    def __init__(self, db):\n        self.db = db\n        self.db = None\n        x = 1\n\n    async def sell(self, item):\n        def inner(): pass\n        return self.db\n\ndef main() -> None:\n    total = 1\n", ["constant MAX+", "variable name+", "variable count+", "class Shop+", "property Shop.rate", "property Shop.kind", "property Shop.open", "method Shop.__init__", "property Shop.db", "method Shop.sell", "function inner (in)", "function main+"]],
  ["a.py", "not calls, strings, comments, keywords or comparisons", "\"\"\"\ndef doc(): pass\nclass Doc: pass\n\"\"\"\n# def hidden(): pass\nprint(x=1)\nif a == 1: pass\nd = {'def': 1}\ns = 'class X:'\nfoo.bar = 2\nx[0] = 1\n", ["variable d+", "variable s+"]],
  // ------------------------------------------------------------ Rust
  ["a.rs", "items and their members", "pub const MAX: usize = 3;\nstatic mut N: u8 = 0;\npub(crate) struct Shop<'a, T: Clone> { pub name: &'a str, items: Vec<T>, }\nstruct Unit;\nstruct Pair(u8, u8);\nenum Kind { One, Two(u8), Three { a: u8 } }\ntrait Sell { const FEE: u8; fn sell(&self) -> u8; fn free(&self) -> bool { true } }\nimpl<'a, T: Clone> Sell for Shop<'a, T> where T: Copy { fn sell(&self) -> u8 { fn helper() {} 1 } }\nimpl<'a, T> Shop<'a, T> { pub async fn open(x: impl Fn(u8) -> u8) -> Self { let c = 'a'; todo!() } }\ntype Alias = u8;\nmod inner { pub fn deep() {} }\npub mod other;\nmacro_rules! mk { ($x:expr) => { fn made() {} } }\nunion U { a: u8 }", ["constant MAX+", "constant N+", "type Shop+", "property Shop.name", "property Shop.items", "type Unit+", "type Pair+", "type Kind+", "value Kind.One", "value Kind.Two", "value Kind.Three", "type Sell+", "constant Sell.FEE+", "method Sell.sell+~", "method Sell.free+", "method Shop.sell+", "function helper (in)", "method Shop.open+", "type Alias+", "module inner+", "function inner.deep+", "module other+~", "macro mk+", "function made (in)", "type U+", "property U.a"]],
  ["a.rs", "not calls, strings, comments or types of functions", "// fn a() {}\n/* struct B; */\nfn main() { let s = \"fn c() {}\"; let r = r#\"struct D { \"x\" }\"#; go(); let f: fn(u8) -> u8 = g; let p: *const u8 = q; r#type(); }", ["function main+"]],
  // ------------------------------------------------------------ Go
  ["a.go", "functions, methods, types, groups", "package shop\n\nimport \"fmt\"\n\nconst Max = 3\nvar a, b = 1, 2\nconst (\n\tOne = iota\n\ttwo\n)\n\ntype Shop struct {\n\tName string\n\ta, B int\n\tio.Reader\n}\ntype Seller interface {\n\tSell(x int) error\n}\ntype (\n\tID string\n\tkeep func(int) int\n)\n\nfunc New[T any](x T) *Shop { return nil }\nfunc (s *Shop) Sell(x int) error {\n\tgo func() {}()\n\tvar c = 1\n\treturn nil\n}\nfunc (Shop) size() int { return 0 }\n", ["constant Max+", "variable a", "variable b", "constant One+", "constant two", "type Shop+", "property Shop.Name+", "property Shop.a", "property Shop.B+", "type Seller+", "method Seller.Sell+~", "type ID+", "type keep", "function New+", "method Shop.Sell+", "method Shop.size"]],
  ["a.go", "not calls, strings or comments", "package a\n// func hidden() {}\nvar s = `\nfunc quoted() {}\ntype Q struct {}\n`\nfunc main() {\n\tNew(1)\n}\n", ["variable s", "function main"]],
  // ------------------------------------------------------------ Java
  ["A.java", "classes, fields, methods, enums", "package a.b;\nimport java.util.List;\n\n@Entity(name = \"x\")\npublic class Shop<T extends Item> extends Base implements Sell {\n  private static final Map<String, List<Integer>> RATES = new HashMap<>();\n  int a, count;\n  public Shop(Db db) { this.db = db; }\n  @Override\n  public List<T> sell(final T item, int n) throws IOException { int local = 1; if (n > 0) { go(); } return null; }\n  abstract void close();\n  <R> R map(Function<T, R> f) { return null; }\n  enum Kind { ONE, TWO(2) { int x() { return 1; } }; final int v = 1; Kind() {} }\n  interface Inner { String name(); }\n}\nrecord Point(int x, int y) {}\n", ["class Shop+", "property Shop.RATES", "property Shop.a+", "property Shop.count+", "method Shop.sell+", "method Shop.close+~", "method Shop.map+", "type Shop.Kind+", "value Kind.ONE+", "value Kind.TWO+", "property Kind.v+", "type Shop.Inner+", "method Inner.name+~", "class Point+"]],
  ["A.java", "not calls, strings or comments", "class A {\n  // void a() {}\n  /* int b; */\n  void f() { String s = \"void c() {}\"; g(); new B(); return; }\n  static { h(); }\n}", ["class A+", "method A.f+"]],
  // ------------------------------------------------------------ C and C++
  ["a.c", "functions, types, macros", "#include <stdio.h>\n#define MAX(a, b) ((a) > (b) ? \\\n  (a) : (b))\n#ifndef A_H\n#define A_H\n#endif\ntypedef struct node { int value; struct node *next; } Node;\ntypedef unsigned int uint;\ntypedef int (*Compare)(const void *, const void *);\nstruct point { int x, y; };\nstruct later;\nenum color { RED, GREEN = 2 };\nstatic const char *names[] = { \"a\", \"b\" };\nextern int shared;\nint add(int a, int b);\nstatic int\nadd_all(int *xs, int n)\n{\n  int total = 0;\n  for (int i = 0; i < n; i++) { total += xs[i]; }\n  return printf(\"%d\", total);\n}\n", ["macro MAX+", "type node+", "type Node+", "property node.value+", "property node.next+", "type uint+", "type Compare+", "type point+", "property point.x+", "property point.y+", "type color+", "value color.RED+", "value color.GREEN+", "constant names+", "variable shared+~", "function add+~", "function add_all"]],
  ["a.cpp", "classes, namespaces, templates", "namespace shop {\ntemplate <typename T>\nclass Till : public Base<T> {\n public:\n  Till(int n) : n_(n) {}\n  virtual ~Till() = default;\n  int count() const { return n_; }\n  void close();\n private:\n  int n_ = 0;\n};\nusing Id = std::string;\n}\nvoid shop::Till::close() { if (n_) { stop(); } }\nint main() { Till t(1); return go(); }\n", ["module shop+~", "class Till+", "method Till.count+", "method Till.close+~", "property Till.n_+", "type Id+", "method Till.close+", "function main+"]],
  // ------------------------------------------------------------ CSS
  ["a.css", "selectors, custom properties, keyframes", ":root { --gap: 8px; --ink: #111; }\n.card { padding: var(--gap); color: red }\n.card:hover, .list > .item { color: #fff; }\n.card .title { }\n/* .hidden {} */\n@media (max-width: 400px) { .card { --gap: 4px } }\n@keyframes spin { from { } to { } }\n#main { background: url(a.png) }\na::after { content: \".fake {}\"; }", ["property --gap+", "property --ink+", "selector .card+", "selector .card+", "selector .list+~", "selector .item+", "selector .card+~", "selector .title+", "selector .card+", "property --gap+", "selector spin+", "selector #main+"]],
  ["a.scss", "Sass names", "$gap: 8px;\n// .hidden {}\n@mixin wide($a) { width: 1px }\n.card { &:hover { } .title { @include wide(1); } }", ["variable $gap+", "selector wide+", "selector .card+", "selector .title+"]],
  // ------------------------------------------------------------ Markdown
  ["a.md", "headings, not code", "# One\n\n```sh\n# not one\n```\n## Two `code`\n", ["heading One+", "heading Two code+"]],
];

describe("the definitions in a file", () => { it.each(TABLE)("%s: %s", (path, _, text, want) => { expect(read(path, text)).toEqual(want); }); });

describe("the mask", () => {
  const same = (path: string, text: string) => { const m = mask(text, familyOf(path)!, path); expect(m).toHaveLength(text.length); expect(m.split("\n").map((l) => l.length)).toEqual(text.split("\n").map((l) => l.length)); return m; };
  it("keeps every position and blanks only what is said, not what is done", () => {
    expect(same("a.ts", "a('b\\'c', \"d\", `e ${f(`g ${h}`)} i`) // j\nk /* l\nm */ n / o / p")).toBe("a('    ', \" \", `  ${f(`  ${h}`)}  `)     \nk     \n     n / o / p");
    expect(same("a.ts", "x = /[/'\"]/g.test(y); return /`/; a++ / 2; b / c")).toBe("x =         .test(y); return    ; a++ / 2; b / c");
    expect(same("a.py", "x = f'a {b.c} {{d}}' # e\n'''g\nh'''\ny")).toBe("x = f'  {b.c}      '    \n''' \n '''\ny");
    expect(same("a.rs", "let a: &'a str = \"b\"; 'c'; '\\n'; r#\"d\"e\"#; f")).toBe("let a: &'a str = \" \"; ' '; '  '; r#\"   \"#; f");
  });
  it("comes through a text that never closes what it opens", () => {
    for (const t of ["`a ${b", "/* a", "'a\nb", "\"a", "`${`${`", "}}}"]) same("a.ts", t);
    for (const t of ["'''a", "f\"{", "\"a\nb"]) same("a.py", t);
    for (const t of ["r#\"a", "'", "\"a"]) same("a.rs", t);
  });
});

it("leaves files a program wrote or packed alone", () => {
  expect(isMade("a.min.js", "x")).toBe(true);
  expect(isMade("a.ts", "// @generated by x\nexport const a = 1;")).toBe(true);
  expect(isMade("a.go", "// Code generated by protoc. DO NOT EDIT.\npackage a")).toBe(true);
  expect(isMade("a.js", `var a=1;${"b(1);".repeat(2_000)}`)).toBe(true);
  expect(isMade("a.ts", "// A list of generated names\nexport const a = 1;")).toBe(false);
});
