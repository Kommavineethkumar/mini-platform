import { css } from "@codemirror/lang-css";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { rust } from "@codemirror/lang-rust";
import { expect, it } from "vitest";
import { type Tree, parents, partAt, partRule, partsOf } from "../src/parts/parts";

/** The list as a person sees it: indents, the name and the line. */
const list = (text: string, name: string, tree?: Tree): string[] => partsOf(text, name, tree).map((p) => `${"  ".repeat(p.depth)}${p.name}:${p.line}`);
const ts = (text: string) => list(text, "a.tsx", javascript({ typescript: true, jsx: true }).language.parser.parse(text));

it("lists Markdown headings, not what only looks like one", () => {
  expect(list("---\ntitle: x\n---\n\n## Plan *for* `May`\n\nText\n\n```sh\n# not a heading\n```\n\n### [Dates](x.md) ###\n\nRoom\n====\n\n- item\n---\n\n#hashtag\n\nsnake_case_name\n---\n", "a.md"))
    .toEqual(["  Plan for May:5", "    Dates:13", "Room:15", "  snake_case_name:23"]);
  expect(list("## One\n#### Deep\n", "a.md")).toEqual(["One:1", "    Deep:2"]);
  expect(list("no headings\n", "a.md")).toEqual([]);
});

it("lists functions, classes and types in TypeScript, nested ones under their own", () => {
  expect(ts(`import x from "y";
export default function App<T>() {
  const go = async () => { function deep() {} };
  const n = 3;
  return <Row onClick={() => go()} />;
}
export class Store { #x = 1; load = () => 1; constructor() {} get size() { return 1; } }
interface Row { a: 1 }
type Id = string;
enum Kind { A }
export const Memo = memo(function Inner() {}), pick: Fn = (a) => a;
const list = [1].map((x) => x);
`)).toEqual(["App:2", "  go:3", "    deep:3", "Store:7", "  load:7", "  constructor:7", "  size:7", "Row:8", "Id:9", "Kind:10", "Memo:11", "pick:11"]);
});

it("lists Rust items, with what an impl is for", () => {
  const text = "pub struct Slot;\nimpl<T> From<T> for Slot\nwhere T: X {\n  fn from(t: T) -> Self { fn inner() {} }\n}\nmod m { type X = u8; }\nmacro_rules! hey { () => {} }\n";
  expect(list(text, "a.rs", rust().language.parser.parse(text))).toEqual(["Slot:1", "impl<T> From<T> for Slot:2", "  from:4", "    inner:4", "m:6", "  X:6", "hey:7"]);
});

it("lists Python and Go", () => {
  expect(list('"""\ndef not_me():\n"""\nclass Box:\n    def open(self):\n        def tidy(): pass\n    # def gone():\n    async def shut(self): ...\ndef main():\n    pass\n', "a.py")).toEqual(["Box:4", "  open:5", "    tidy:6", "  shut:8", "main:9"]);
  expect(list("package a\n\ntype Box struct {}\ntype (\n\tLid interface{}\n\tSize = int\n)\n\nfunc (b *Box) Open() {}\nfunc Map[T any](x T) {}\n// func Gone() {}\nvar s = `\nfunc Raw() {}\n`\n", "a.go")).toEqual(["Box:3", "Lid:5", "Size:6", "Box.Open:9", "Map:10"]);
});

it("lists CSS selectors, keys and columns", () => {
  const sheet = "/* a */\n.card,\n.card:hover { color: red; & b { x: y } }\n@media (max-width: 400px) {\n  .card { x: y }\n}\n@keyframes fade { from { a: b } }\n@import \"x\";\n";
  expect(list(sheet, "a.css", css().language.parser.parse(sheet))).toEqual([".card, .card:hover:2", "  & b:3", "@media (max-width: 400px):4", "  .card:5", "@keyframes fade:7"]);
  const pkg = '{\n  "name": "x",\n  "scripts": { "build": "y" }\n}\n';
  expect(list(pkg, "package.json", json().language.parser.parse(pkg))).toEqual(["name:2", "scripts:3"]);
  expect(list('# c\nname: x\n"on":\n  push: 1\njobs:\n  - a: b\nurl:not a key\n', "a.yml")).toEqual(["name:2", "on:3", "jobs:5"]);
  expect(list('edition = "2024"\n[package]\nname = "x"\n[package.metadata]\n[[bin]] # one\n', "Cargo.toml")).toEqual(["edition:1", "package:2", "  package.metadata:4", "bin:5"]);
  expect(list('\ufeffname,"due, at",\n1,2,3\n', "a.csv")).toEqual(["name:1", "due, at:1", "Column 3:1"]);
  expect(list("a;b\n1,5;2\n", "a.csv")).toEqual(["a:1", "b:1"]);
  expect(list("<!-- <h1>no</h1> -->\n<h1>Hello <b>you</b></h1>\n<h2>Next</h2>", "a.html")).toEqual(["Hello you:2", "  Next:3"]);
  expect(partRule("a.txt")).toBeNull();
  expect(partsOf("", "a.csv")).toEqual([]);
});

it("knows the part a position is in, and what each part is under", () => {
  const p = partsOf("# A\nx\n## B\n# C\n", "a.md");
  expect([0, 5, 6, 11, 99].map((at) => partAt(p, at))).toEqual([0, 0, 1, 2, 2]);
  expect(partAt(p.slice(1), 0)).toBe(-1);
  const py = partsOf("class A:\n    def b(self): pass\n", "a.py");
  expect([8, 9, 10].map((at) => partAt(py, at))).toEqual([0, 1, 1]);
  expect(parents(p)).toEqual([-1, 0, -1]);
});
