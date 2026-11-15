import { describe, expect, it } from "vitest";
import { fileStats, importGraph, imports, languageOf, outline, parseGitLog, resolveImport } from "../src/core/code";

const brief = (path: string, src: string) => outline(path, src).map((s) => `${s.kind}:${s.name}@${s.line}${s.exported ? "+" : ""}`);

describe("languageOf", () => {
  it("maps extensions and falls back to text", () => {
    expect(["a.ts", "a.tsx", "b.mjs", "c.JSX", "d.rs", "e.py", "f.go", "g.md", "h.json", "i.css", "j.html", "Makefile", "x.lock"].map(languageOf))
      .toEqual(["typescript", "typescript", "javascript", "javascript", "rust", "python", "go", "markdown", "json", "css", "html", "text", "text"]);
  });
});

describe("outline", () => {
  it("reads typescript declarations, exported or not", () => {
    const src = [
      "import x from './x';",
      "export default function () {}",
      "export async function load<T>(a: T) {}",
      "function local() {}",
      "export const add = (a: number, b: number): number => a + b;",
      "export const pick = async (k) => k;",
      "const named = function () {};",
      "export const LIMIT = 10;",
      "export interface Opts { a: 1 }",
      "type Id = string;",
      "export enum Color { Red }",
      "export abstract class Repo {",
      "  private cache = new Map();",
      "  constructor(a: number) {",
      "    if (a) { run(); }",
      "  }",
      "  async find(id: string): Promise<void> {",
      "    for (const x of []) {}",
      "  }",
      "  handler = (e: Event) => {};",
      "  static create<T>(): Repo {",
      "    return new Repo(1);",
      "  }",
      "}",
      "const after = 1;",
    ].join("\n");
    expect(brief("a.ts", src)).toEqual([
      "function:default@2+", "function:load@3+", "function:local@4", "function:add@5+", "function:pick@6+", "function:named@7",
      "const:LIMIT@8+", "type:Opts@9+", "type:Id@10", "enum:Color@11+", "class:Repo@12+",
      "method:constructor@14", "method:find@17", "method:handler@20", "method:create@21", "const:after@25",
    ]);
  });
  it("ignores declarations inside comments, strings and templates", () => {
    const src = [
      "// function fake() {}",
      "/* class Hidden {",
      "export const nope = 1;",
      "*/",
      "const s = 'function inStr() {}'; const t = \"class X\";",
      "const tpl = `",
      "export function inTemplate() {}",
      "`;",
      "export function real() {}",
    ].join("\n");
    expect(brief("a.js", src)).toEqual(["const:s@5", "const:tpl@6", "function:real@9+"]);
  });
  it("reads rust items and methods", () => {
    const src = [
      "use std::fmt;",
      "pub struct Point { x: i32 }",
      "pub(crate) enum Kind { A }",
      "pub trait Shape {",
      "    fn area(&self) -> f64;",
      "}",
      "impl Point {",
      "    pub fn new() -> Self { Point { x: 0 } }",
      "    fn helper(&self) {}",
      "}",
      "impl<T> Shape for Wrapper<T> where T: Shape {",
      "    fn area(&self) -> f64 { 0.0 }",
      "}",
      "pub async fn run() { let _ = \"fn fake()\"; }",
      "// fn commented() {}",
      "const MAX: usize = 3;",
      "type Alias = u8;",
    ].join("\n");
    expect(brief("lib.rs", src)).toEqual([
      "struct:Point@2+", "enum:Kind@3+", "trait:Shape@4+", "method:area@5", "method:new@8+", "method:helper@9", "method:area@12",
      "function:run@14+", "const:MAX@16", "type:Alias@17",
    ]);
  });
  it("reads python functions, classes and methods, skipping nested helpers", () => {
    const src = [
      "import os",
      "MAX = 3",
      "def top(a):",
      "    def inner(): pass",
      "    return inner",
      "class Repo:",
      "    '''def not_a_def(): pass'''",
      "    def find(self): pass",
      "    async def _load(self): pass",
      "# def commented(): pass",
      "def after(): pass",
    ].join("\n");
    expect(brief("a.py", src)).toEqual(["const:MAX@2+", "function:top@3+", "class:Repo@6+", "method:find@8+", "method:_load@9", "function:after@11+"]);
  });
  it("reads go funcs, methods and types", () => {
    const src = ["package p", "type Server struct {", "}", "type Doer interface{}", "func (s *Server) Start() {}", "func helper() {}", "const Max = 1"].join("\n");
    expect(brief("a.go", src)).toEqual(["struct:Server@2+", "type:Doer@4+", "method:Start@5+", "function:helper@6", "const:Max@7+"]);
  });
  it("lists markdown headings outside code fences", () => {
    expect(brief("r.md", "# One\ntext\n```\n# not a heading\n```\n## Two ##\n")).toEqual(["heading:One@1", "heading:Two@6"]);
  });
  it("returns nothing for other languages", () => {
    expect(outline("a.json", "{}")).toEqual([]);
  });
});

describe("imports", () => {
  it("collects ES, dynamic and commonjs specifiers once, in order", () => {
    const src = [
      "import a from './a';",
      "import type { B } from \"../b\";",
      "import {",
      "  c,",
      "} from 'pkg/c';",
      "import './side';",
      "export * from './re';",
      "export { d } from './d';",
      "// import nope from './nope';",
      "/* import no from './no'; */",
      "const e = await import('./e');",
      "const f = require('./f');",
      "import a2 from './a';",
    ].join("\n");
    expect(imports("x.ts", src)).toEqual(["./a", "../b", "pkg/c", "./side", "./re", "./d", "./e", "./f"]);
  });
  it("collects rust use and mod, including multi-line use", () => {
    const src = "use std::fmt;\npub mod shapes;\nmod inline { }\nuse crate::{\n    a,\n    b,\n};\n// use hidden::x;\n";
    expect(imports("main.rs", src)).toEqual(["std::fmt", "./shapes", "crate::{ a, b, }"]);
  });
  it("collects python imports", () => {
    expect(imports("a.py", "import os, sys as s\nfrom .pkg import thing\nfrom a.b import (\n  c,\n)\n# import hidden")).toEqual(["os", "sys", ".pkg", "a.b"]);
  });
});

describe("resolveImport", () => {
  const files = new Set(["src/a.ts", "src/b.tsx", "src/util/index.ts", "src/data.json", "src/c.ts", "top.ts", "src/lib.rs", "src/shapes.rs", "src/net/mod.rs", "src/net.rs", "src/net/tcp.rs", "src/old.js"]);
  it("probes extensions, index files and the .js to .ts mapping", () => {
    expect(resolveImport("src/a.ts", "./b", files)).toBe("src/b.tsx");
    expect(resolveImport("src/a.ts", "./util", files)).toBe("src/util/index.ts");
    expect(resolveImport("src/a.ts", "./data.json", files)).toBe("src/data.json");
    expect(resolveImport("src/a.ts", "./c.js", files)).toBe("src/c.ts");
    expect(resolveImport("src/a.ts", "./old.js", files)).toBe("src/old.js");
    expect(resolveImport("src/util/index.ts", "../../top", files)).toBe("top.ts");
    expect(resolveImport("src/a.ts", ".", files)).toBeUndefined();
  });
  it("leaves packages, missing files and escapes undefined", () => {
    expect(resolveImport("src/a.ts", "react", files)).toBeUndefined();
    expect(resolveImport("src/a.ts", "./missing", files)).toBeUndefined();
    expect(resolveImport("top.ts", "../outside", files)).toBeUndefined();
  });
  it("resolves rust mod declarations", () => {
    expect(resolveImport("src/lib.rs", "./shapes", files)).toBe("src/shapes.rs");
    expect(resolveImport("src/lib.rs", "./net", files)).toBe("src/net.rs");
    expect(resolveImport("src/net.rs", "./tcp", files)).toBe("src/net/tcp.rs");
    expect(resolveImport("src/lib.rs", "std::fmt", files)).toBeUndefined();
  });
});

describe("importGraph, fileStats, parseGitLog", () => {
  const files = new Map([
    ["src/a.ts", "import { b } from './b';\nimport r from 'react';\nimport './b';\nimport './nope';"],
    ["src/b.ts", "import './a.js';\nimport './b';"],
    ["README.md", "# hi\n"],
  ]);
  it("builds edges only between existing files, once each", () => {
    const g = importGraph(files);
    expect(g.nodes).toEqual(["src/a.ts", "src/b.ts", "README.md"]);
    expect(g.edges).toEqual([{ from: "src/a.ts", to: "src/b.ts" }, { from: "src/b.ts", to: "src/a.ts" }]);
  });
  it("counts lines and utf-8 bytes", () => {
    expect(fileStats(new Map([["a.ts", "a\nb\n"], ["b.md", "é"], ["c.txt", ""], ["d.py", "x\n\ny"]]))).toEqual([
      { path: "a.ts", lines: 2, bytes: 4, language: "typescript" },
      { path: "b.md", lines: 1, bytes: 2, language: "markdown" },
      { path: "c.txt", lines: 0, bytes: 0, language: "text" },
      { path: "d.py", lines: 3, bytes: 4, language: "python" },
    ]);
  });
  it("parses the git log format and skips junk lines", () => {
    const out = "abc123\x1fAda\x1f1700000000\x1ffix: a bug\ndef456\x1fLinus\x1f1700000100\x1fwip\n\nnot a commit line\n";
    expect(parseGitLog(out)).toEqual([
      { hash: "abc123", author: "Ada", at: 1700000000000, subject: "fix: a bug" },
      { hash: "def456", author: "Linus", at: 1700000100000, subject: "wip" },
    ]);
    expect(parseGitLog("")).toEqual([]);
  });
});
