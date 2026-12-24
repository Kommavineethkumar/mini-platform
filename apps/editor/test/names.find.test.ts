// "Go to where a name is defined" over small folders written here: `«name»` is where the caret is, the answer is
// "file:line kind name" for one place, a list for a choice, or the words for why there is none.
import { describe, expect, it } from "vitest";
import { javascript } from "@codemirror/lang-javascript";
import { Finder } from "../src/names/find";
import { NameIndex } from "../src/names/index";
import { familyOf } from "../src/names/model";

const parser = javascript({ typescript: true, jsx: true }).language.parser;
function folder(files: Record<string, string>) {
  const reads: string[] = [];
  const list = async (dir: string) => {
    const out = new Map<string, { name: string; kind: string; size: number; mtime: number }>(), at = dir ? `${dir}/` : "";
    for (const [p, t] of Object.entries(files)) if (p.startsWith(at)) { const rest = p.slice(at.length), s = rest.indexOf("/"); if (s < 0) out.set(rest, { name: rest, kind: "file", size: t.length, mtime: 1 }); else out.set(rest.slice(0, s), { name: rest.slice(0, s), kind: "dir", size: 0, mtime: 1 }); }
    return [...out.values()];
  };
  const read = async (p: string) => { reads.push(p); const t = files[p]; if (t === undefined) throw new Error("not there"); return t; };
  const index = new NameIndex({ list, read, skipDir: (n) => n === "node_modules", now: () => performance.now(), rest: async () => {} });
  const env = {
    has: async (p: string) => Object.hasOwn(files, p), read: async (p: string) => files[p] ?? null, paths: async () => Object.keys(files),
    known: async (name: string, family: never) => { await index.build(); return index.of(name, family); },
  };
  return { index, finder: new Finder(env), reads };
}
async function ask(marked: Record<string, string>): Promise<unknown> {
  const files: Record<string, string> = {};
  let path = "", pos = -1;
  for (const [p, t] of Object.entries(marked)) { if (t.includes("«")) { path = p; pos = t.indexOf("«") + 1; } files[p] = t.replace(/[«»]/g, ""); }
  if (pos > 0) pos = Math.max(0, pos - 1) + 1; // inside the word, not at its edge
  const text = files[path] ?? "", a = await folder(files).finder.at({ path, text, pos, tree: familyOf(path) === "js" ? parser.parse(text) : null });
  const said = (p: { path: string; line: number; kind?: string; owner?: string }) => `${p.path}:${p.line}${p.kind ? ` ${p.kind}` : ""}`;
  switch (a.kind) {
    case "at": return a.here ? `here ${said(a.place)}` : said(a.place);
    case "many": return a.places.map(said);
    case "file": return `file ${a.path}`;
    case "link": return `link ${a.url}`;
    case "none": return a.why ? `none: ${typeof a.why === "string" ? a.why : a.why.package}` : "none";
    default: return "nothing";
  }
}

const JS: [string, Record<string, string>, unknown][] = [
  ["a name of the file, over one of the folder", { "a.ts": "function go() {}\n«go»();", "b.ts": "export function go() {}" }, "a.ts:1 function"],
  ["the parameter, over the file's own", { "a.ts": "const x = 1;\nconst f = (\n  x: number) => «x»;" }, "a.ts:3 variable"],
  ["through a relative import", { "src/a.ts": "import { go } from './lib/b';\n«go»();", "src/lib/b.ts": "\nexport const go = () => 1;", "src/c.ts": "export const go = 2;" }, "src/lib/b.ts:2 function"],
  ["under another name", { "a.ts": "import { go as run } from './b';\n«run»();", "b.ts": "export function go() {}" }, "b.ts:1 function"],
  ["on the import itself", { "a.ts": "import { «go» as run } from './b';", "b.ts": "export function go() {}" }, "b.ts:1 function"],
  ["the default of a file", { "a.tsx": "import Card from './Card';\n<«Card» />;", "Card.tsx": "const Card = () => null;\nexport default Card;" }, "Card.tsx:1 component"],
  ["a default without a name", { "a.ts": "import run from './b';\n«run»();", "b.ts": "\nexport default () => 1;" }, "b.ts:2 constant"],
  ["a file's index", { "a.ts": "import { go } from './b';\n«go»;", "b/index.ts": "export const go = 1;" }, "b/index.ts:1 constant"],
  [".js written for .ts", { "a.ts": "import { go } from './b.js';\n«go»;", "b.ts": "export const go = 1;" }, "b.ts:1 constant"],
  ["passed on by name", { "a.ts": "import { go } from './b';\n«go»;", "b.ts": "export { run as go } from './c';", "c.ts": "export function run() {}" }, "c.ts:1 function"],
  ["passed on whole, through two files", { "a.ts": "import { go } from './b';\n«go»;", "b.ts": "export * from './x';\nexport * from './c';", "x.ts": "export const other = 1;", "c.ts": "export * from './d';", "d.ts": "export type go = 1;" }, "d.ts:1 type"],
  ["files that pass on to each other end", { "a.ts": "import { go } from './b';\n«go»;", "b.ts": "export * from './c';", "c.ts": "export * from './b';" }, "file b.ts"],
  ["on the new name it is passed on by", { "a.ts": "export type { Voice as «Face» } from './b';", "b.ts": "export type Voice = 1;" }, "b.ts:1 type"],
  ["imported, then exported", { "a.ts": "import { go } from './b';\n«go»;", "b.ts": "import { go } from './c';\nexport { go };", "c.ts": "export const go = 1;" }, "c.ts:1 constant"],
  ["a package of the workspace", { "apps/a/x.ts": "import { Icon } from '@mini/kit';\n«Icon»;", "kit/package.json": '{ "name": "@mini/kit", "exports": { ".": "./src/index.ts", "./*": "./src/*.ts" } }', "kit/src/index.ts": "export { Icon } from './icon';", "kit/src/icon.ts": "export const Icon = () => 1;" }, "kit/src/icon.ts:1 function"],
  ["a part of such a package", { "x.ts": "import { a } from '@mini/kit/deep';\n«a»;", "kit/package.json": '{ "name": "@mini/kit", "exports": { "./*": "./src/*.ts" } }', "kit/src/deep.ts": "export const a = 1;" }, "kit/src/deep.ts:1 constant"],
  ["a package whose built file is not there", { "x.ts": "import { a } from 'kit';\n«a»;", "kit/package.json": '{ "name": "kit", "main": "dist/index.js" }', "kit/src/index.ts": "export const a = 1;" }, "kit/src/index.ts:1 constant"],
  ["an alias of tsconfig, with comments, from the one it extends", { "app/a.ts": "import { a } from '@/lib/b';\n«a»;", "app/tsconfig.json": '{ "extends": "../base.json", /* x */ }', "base.json": '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"], }, } }', "src/lib/b.ts": "export const a = 1;" }, "src/lib/b.ts:1 constant"],
  ["a package that is not in the folder", { "a.ts": "import { useState } from 'preact/hooks';\n«useState»();", "b.ts": "export const useState = 1;" }, "none: preact/hooks"],
  ["a file that is not there", { "a.ts": "import { x } from './gone';\n«x»;" }, "none: file"],
  ["all of a file, and one thing of it", { "a.ts": "import * as all from './b';\nall.«go»();", "b.ts": "export function go() {}", "c.ts": "class C { go() {} }" }, "b.ts:1 function"],
  ["all of a file, by its name", { "a.ts": "import * as all from './b';\n«all».go();", "b.ts": "export function go() {}" }, "file b.ts"],
  ["require", { "a.js": "const { go } = require('./b');\n«go»();", "b.js": "exports.go = () => 1;" }, "b.js:1 function"],
  ["this.name", { "a.ts": "class A { go() {} }\nclass B { go() {}\n f() { this.«go»(); } }" }, "a.ts:2 method"],
  ["this.name, from the class it extends", { "a.ts": "import { Base } from './b';\nclass A extends Base { f() { this.«go»(); } }", "b.ts": "export class Base {\n  go() {}\n}" }, "b.ts:2 method"],
  ["a member of what a type says", { "a.ts": "import type { Row } from './b';\nfunction f(row: Row) { row.«id»; }", "b.ts": "export interface Row {\n  id: string }", "c.ts": "export interface Other { id: string }" }, "b.ts:2 property"],
  ["a member of what is made", { "a.ts": "import { Shop } from './b';\nconst s = new Shop(); s.«sell»();", "b.ts": "export class Shop {\n  sell() {} }", "c.ts": "class X { sell() {} }" }, "b.ts:2 method"],
  ["a key of an object that is imported", { "a.ts": "import { fs } from './b';\nfs.«read»('x');", "b.ts": "export const fs = {\n  list: () => 1,\n  read: (p: string) => p };" }, "b.ts:3 property"],
  ["a member of who knows what: a choice, nearest first", { "x/a.ts": "f(z).«sell»;", "y/b.ts": "export class B { sell() {} }", "x/c.ts": "export class C { sell() {} }" }, ["x/c.ts:1 method", "y/b.ts:1 method"]],
  ["one place alone for a member every list has is not certain", { "a.ts": "list.«push»(1);", "b.ts": "export class B { push() {} }" }, ["b.ts:1 method"]],
  ["a name of the language", { "a.ts": "new «Map»();", "b.ts": "export class Map {}" }, "none: language"],
  ["the folder's one, when nothing here says", { "a.ts": "«helper»();", "b.ts": "export function helper() {}", "test/b.test.ts": "export function helper() {}" }, "b.ts:1 function"],
  ["several in the folder", { "a.ts": "«helper»();", "b.ts": "export function helper() {}", "c.ts": "export const helper = 1;" }, ["b.ts:1 function", "c.ts:1 constant"]],
  ["none", { "a.ts": "«nowhere»();" }, "none"],
  ["overloads are one", { "a.ts": "import { f } from './b';\n«f»(1);", "b.ts": "export function f(a: string): void;\nexport function f(a: number): void;\nexport function f(a: unknown) {}" }, "b.ts:3 function"],
  ["a type and a value of one name", { "a.ts": "import { K } from './b';\n«K»;", "b.ts": "export const K = 1;\nexport type K = 1;" }, "b.ts:1 constant"],
  ["on the definition", { "a.ts": "function «go»() {}" }, "here a.ts:1 function"],
  ["an import's path", { "a.ts": "import { go } from './«b»';", "b.ts": "" }, "file b.ts"],
  ["a path in any string", { "tools/a.mjs": "run('tools/«b».mjs', '--x');", "tools/b.mjs": "" }, "file tools/b.mjs"],
  ["a path that is not there", { "a.ts": "read('./no«pe».txt');" }, "none: file"],
  ["words in a string and in a comment are only words", { "a.ts": "function go() {}\nf('go «go»'); // go" }, "nothing"],
  ["a word of the language", { "a.ts": "«return» 1;" }, "nothing"],
  ["a class of the page", { "a.tsx": "<div class='wide «card»' />;", "a.css": ".list .card {}\n.card { color: red }\n.card:hover {}" }, "a.css:2 selector"],
  ["a custom property in a string", { "a.tsx": "s('var(«--gap»)');", "a.css": ":root { --gap: 1px }" }, "a.css:1 property"],
  ["a shorthand key is the value's name", { "a.ts": "const a = 1;\nf({ «a» });" }, "a.ts:1 constant"],
];
const OTHERS: [string, Record<string, string>, unknown][] = [
  // Python
  ["py: a local, then the file, then the import", { "a.py": "from .b import helper\ndef f(x):\n    return «helper»(x)\n", "b.py": "def helper(a):\n    pass\n" }, "b.py:1 function"],
  ["py: a parameter", { "a.py": "x = 1\ndef f(\n    x):\n    return «x»\n" }, "a.py:3 variable"],
  ["py: through a package's __init__", { "app/a.py": "from shop import Till\n«Till»()\n", "shop/__init__.py": "from .till import Till\n", "shop/till.py": "class Till:\n    pass\n" }, "shop/till.py:1 class"],
  ["py: module.name", { "a.py": "import shop.till as t\nt.«sell»()\n", "shop/__init__.py": "", "shop/till.py": "\ndef sell(): pass\n" }, "shop/till.py:2 function"],
  ["py: from .. import", { "p/q/a.py": "from ..b import go\n«go»()\n", "p/b.py": "def go(): pass\n" }, "p/b.py:1 function"],
  ["py: self.name, here and in the class it extends", { "a.py": "from b import Base\nclass A(Base):\n    def f(self):\n        self.«go»()\n", "b.py": "class Base:\n    def go(self): pass\n" }, "b.py:2 method"],
  ["py: a member of what is made", { "a.py": "from b import Till\ndef f():\n    t = Till()\n    t.«close»()\n", "b.py": "class Till:\n    def close(self): pass\n", "c.py": "class X:\n    def close(self): pass\n" }, "b.py:2 method"],
  ["py: the import's own path", { "a.py": "from pkg.«mod» import x\n", "pkg/mod.py": "" }, "file pkg/mod.py"],
  ["py: not in the folder", { "a.py": "import os\nos.«getcwd»()\n" }, "none: os"],
  ["py: a name of the language", { "a.py": "«len»([])\n" }, "none: language"],
  // Rust
  ["rust: mod", { "src/lib.rs": "mod «shop»;\n", "src/shop.rs": "", "Cargo.toml": "" }, "file src/shop.rs"],
  ["rust: use crate::", { "Cargo.toml": "[package]\nname = \"x\"\n", "src/lib.rs": "mod a; mod b;", "src/a.rs": "use crate::b::{self, c::Till};\nfn f() -> «Till» { todo!() }\n", "src/b/mod.rs": "pub mod c;", "src/b/c.rs": "\npub struct Till { x: u8 }\n" }, "src/b/c.rs:2 type"],
  ["rust: module::function", { "Cargo.toml": "", "src/main.rs": "mod b;\nfn main() { b::«go»(); }\n", "src/b.rs": "pub fn go() {}\n" }, "src/b.rs:1 function"],
  ["rust: Type::method, over another's", { "Cargo.toml": "", "src/lib.rs": "struct A; struct B;\nimpl A { fn new() -> A { A } }\nimpl B {\n fn new() -> B { B } }\nfn f() { B::«new»(); }\n" }, "src/lib.rs:4 method"],
  ["rust: self.method", { "Cargo.toml": "", "src/lib.rs": "impl A { fn go(&self) {} }\nimpl B { fn go(&self) {}\n fn f(&self) { self.«go»() } }\n" }, "src/lib.rs:2 method"],
  ["rust: another crate of the workspace, passed on", { "crates/a/Cargo.toml": "[package]\nname = \"a\"\n", "crates/a/src/lib.rs": "use my_types::Row;\nfn f(r: «Row») {}\n", "crates/my-types/Cargo.toml": "[package]\nname = \"my-types\"\n", "crates/my-types/src/lib.rs": "mod row;\npub use row::Row;\n", "crates/my-types/src/row.rs": "pub struct Row { id: u8 }\n" }, "crates/my-types/src/row.rs:1 type"],
  ["rust: not in the folder", { "Cargo.toml": "", "src/lib.rs": "use serde_json::Value;\nfn f(v: «Value») {}\n" }, "none: serde_json"],
  ["rust: super::", { "Cargo.toml": "", "src/lib.rs": "mod a;\npub fn go() {}\n", "src/a.rs": "fn f() { super::«go»() }\n" }, "src/lib.rs:2 function"],
  // Go
  ["go: another file of the package", { "s/a.go": "package s\nfunc f() { «helper»() }\n", "s/b.go": "package s\nfunc helper() {}\n", "t/b.go": "package t\nfunc helper() {}\n" }, "s/b.go:2 function"],
  ["go: package.Name", { "go.mod": "module ex.com/x\n", "a.go": "package main\nimport (\n\t\"fmt\"\n\t\"ex.com/x/shop\"\n)\nfunc f() { shop.«New»() }\n", "shop/till.go": "package shop\n\nfunc New() {}\n" }, "shop/till.go:3 function"],
  ["go: not in the folder", { "go.mod": "module ex.com/x\n", "a.go": "package main\nimport \"fmt\"\nfunc f() { fmt.«Println»() }\n" }, "none: fmt"],
  ["go: an import's path", { "go.mod": "module ex.com/x\n", "a.go": "package main\nimport \"ex.com/x/«shop»\"\n", "shop/shop.go": "package shop\n" }, "file shop/shop.go"],
  ["go: a method of what a variable is", { "a.go": "package a\nfunc f(s *Shop) { s.«Sell»() }\n", "b.go": "package a\ntype Shop struct {}\nfunc (s *Shop) Sell() {}\nfunc (t *Till) Sell() {}\n" }, "b.go:3 method"],
  // Java
  ["java: an imported class", { "src/a/A.java": "package a;\nimport b.Shop;\nclass A { «Shop» s; }", "src/b/Shop.java": "package b;\n\npublic class Shop {}", "src/c/Shop.java": "package c; public class Shop {}" }, "src/b/Shop.java:3 class"],
  ["java: a class beside it", { "a/A.java": "class A { «Shop» s; }", "a/Shop.java": "public class Shop {}", "b/Shop.java": "public class Shop {}" }, "a/Shop.java:1 class"],
  ["java: a method of the class", { "A.java": "class A {\n void go() {}\n void f() { «go»(); } }" }, "A.java:2 method"],
  // C
  ["c: written out over promised", { "a.c": "#include \"b.h\"\nint main(void) { return «add»(1); }\n", "b.h": "int add(int a);\n", "b.c": "#include \"b.h\"\nint add(int a) { return a; }\n" }, "b.c:2 function"],
  ["c: a type in the header it includes", { "a.c": "#include \"b.h\"\nstatic «Node» n;\n", "b.h": "typedef struct { int v; } Node;\n", "c.h": "typedef struct { int v; } Node;\n" }, "b.h:1 type"],
  ["c: #include", { "src/a.c": "#include \"in/«b».h\"\n", "include/in/b.h": "" }, "file include/in/b.h"],
  // CSS, Markdown, JSON, a page
  ["css: a custom property, the root's first in a choice", { "a.css": ".x { gap: var(«--gap») }", "t.css": ":root { --gap: 1px }" }, "t.css:1 property"],
  ["css: an animation", { "a.css": ".x { animation: «spin» 1s }\n@keyframes spin { }" }, "a.css:2 selector"],
  ["css: @import", { "a.css": "@import './«b».css';", "b.css": "" }, "file b.css"],
  ["md: a link to a file and its part", { "docs/a.md": "See [the way](../b.md#two-ways) or [x](«#here»)\n\n# Here\n", "b.md": "# One\n\n## Two ways\n" }, "docs/a.md:3 heading"],
  ["md: a part of another file", { "docs/a.md": "See [the way](../b.md#«two»-ways)", "b.md": "# One\n\n## Two ways\n" }, "b.md:3 heading"],
  ["md: a link to a file from its words", { "docs/a.md": "See [the «way»](../b.md)", "b.md": "" }, "file b.md"],
  ["md: a link by reference", { "a.md": "See [the «way»][w].\n\n[w]: https://example.com\n" }, "a.md:3"],
  ["md: an address", { "a.md": "See [the «way»](https://example.com/x)" }, "link https://example.com/x"],
  ["md: a path in code", { "docs/a.md": "Look at `src/«a».ts`", "src/a.ts": "" }, "file src/a.ts"],
  ["md: words", { "a.md": "Just «words» here" }, "nothing"],
  ["json: a path in a command", { "package.json": '{ "scripts": { "e2e": "node tools/«e2e».mjs --x" } }', "tools/e2e.mjs": "" }, "file tools/e2e.mjs"],
  ["json: $ref", { "a.json": '{ "p": { "$ref": "«#/$defs/id»" },\n "id": 1,\n "$defs": {\n  "id": { } } }' }, "a.json:4"],
  ["html: a class", { "a.html": '<div class="«card»">', "a.css": ".card {}" }, "a.css:1 selector"],
];
describe("where a name in JavaScript or TypeScript is defined", () => { it.each(JS)("%s", async (_, files, want) => { expect(await ask(files)).toEqual(want); }); });
describe("in the other languages", () => { it.each(OTHERS)("%s", async (_, files, want) => { expect(await ask(files)).toEqual(want); }); });
