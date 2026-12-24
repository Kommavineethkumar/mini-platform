// Uses of a name, a new name in one file, and the way back: the parts that only work on text.
import { describe, expect, it } from "vitest";
import { javascript } from "@codemirror/lang-javascript";
import { importsOf, jsImports, passedOn } from "../src/names/imports";
import { jsonAt, looseJson } from "../src/names/folder";
import { scopesOf } from "../src/names/jsScope";
import { mask } from "../src/names/mask";
import { planRename } from "../src/names/rename";
import { type Stop, Trail, lineNow } from "../src/names/trail";
import { arrange, usesInText } from "../src/names/uses";

const parser = javascript({ typescript: true, jsx: true }).language.parser;
const rename = (path: string, marked: string, next: string) => {
  const from = marked.indexOf("«"), name = marked.slice(from + 1, marked.indexOf("»")), text = marked.replace(/[«»]/g, "");
  const plan = planRename(path, text, name, from, /\.[jt]sx?$/.test(path) ? scopesOf(text, parser.parse(text)) : null);
  if (!plan) return null;
  let out = text;
  for (const c of [...plan.changes(next)].sort((a, b) => b.from - a.from)) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return { out, certain: plan.certain, shared: plan.shared, n: plan.places.length, wrong: plan.wrong(next)?.words ?? null };
};

describe("a new name in one file", () => {
  it.each<[string, string, string]>([
    ["only where it means the same", "const «a» = 1; f(a, x.a, 'a'); { const a = 2; a; } // a", "const b = 1; f(b, x.a, 'a'); { const a = 2; a; } // a"],
    ["keeps the key of a shorthand", "const «a» = 1; f({ a, c });", "const b = 1; f({ a: b, c });"],
    ["keeps the key it is taken out by, and its default", "const { «a» = 1, c } = o; a;", "const { a: b = 1, c } = o; b;"],
    ["keeps the name others import it by", "function «a»() {}\nexport { a, c as a2 };", "function b() {}\nexport { b as a, c as a2 };"],
    ["exported under another name already", "const «a» = 1;\nexport { a as z };", "const b = 1;\nexport { b as z };"],
    ["keeps the name it is imported by", "import { a, c } from './x';\n«a»();", "import { a as b, c } from './x';\nb();"],
    ["imported under another name", "import { z as a } from './x';\n«a»();", "import { z as b } from './x';\nb();"],
    ["the default import has no name to keep", "import a from './x';\n«a»();", "import b from './x';\nb();"],
    ["a component, both its tags", "const «A» = () => null; <A a='A'></A>;", "const b = () => null; <b a='A'></b>;"],
  ])("%s", (_, text, want) => { expect(rename("x.tsx", text, "b")).toMatchObject({ out: want, certain: true }); });
  it("elsewhere it is every place in the code, and said to be uncertain", () => {
    expect(rename("x.py", "def f(«a»):\n    # a\n    return a + g('a', ab)\n", "b")).toMatchObject({ out: "def f(b):\n    # a\n    return b + g('a', ab)\n", certain: false, n: 2 });
    expect(rename("x.ts", "x.«a»; y.a; a;", "b")).toMatchObject({ out: "x.b; y.b; b;", certain: false, n: 3 });
    expect(rename("x.md", "# «a»", "b")).toBeNull();
  });
  it("says what is wrong with a new name, and that others use the old one", () => {
    expect(rename("x.ts", "const «a» = 1;", "2b")?.wrong).toContain("starts with a letter");
    expect(rename("x.ts", "const «a» = 1;", "class")?.wrong).toBe("“class” is a word of the language.");
    expect(rename("x.ts", "const «a» = 1, b = 2;", "b")?.wrong).toContain("already a name in this file");
    expect(rename("x.ts", "export const «a» = 1;", "b")).toMatchObject({ shared: true, wrong: null });
    expect(rename("x.ts", "const «$a» = 1; $a;", "a")?.out).toBe("const a = 1; a;");
  });
});

describe("the uses of a name", () => {
  const at = (path: string, text: string, name: string) => usesInText(path, text, name)?.lines.map((l) => `${l.line}${l.said ? " said" : ""}`) ?? [];
  it("whole words in code; in comments and strings they are only said", () => {
    expect(at("a.ts", "go();\ngoes(); ago; $go;\n// go\nf('go');\n`${go} go`;\ngo(go);", "go")).toEqual(["1", "3 said", "4 said", "5", "6"]);
    expect(usesInText("a.ts", "go(go);", "go")?.lines[0]?.ranges).toEqual([[0, 2], [3, 5]]);
    expect(at("a.py", "größe = 1\nprint(größe)\ngrößen", "größe")).toEqual(["1", "2"]);
  });
  it("a style is used in a page's strings, not by a variable of the same name", () => {
    expect(at("a.tsx", "const card = 1;\n<div class='card wide' />;\n// card\nx('my-card');", ".card")).toEqual(["2"]);
    expect(at("a.css", ".card { }\n.card-x { }\n/* .card */\n.a .card:hover { }", ".card")).toEqual(["1", "3 said", "4"]);
    expect(at("a.tsx", "s('var(--gap)');", "--gap")).toEqual(["1"]);
  });
  it("puts the definition first, once, and counts what it leaves out", () => {
    const f = usesInText("a.ts", "export function go() {}\ngo();\n// go", "go");
    const got = arrange(f ? [f] : [], [{ path: "a.ts", line: 1, col: 17, text: "" }], false);
    expect([got.defs.map((d) => d.text), got.files[0]?.lines.map((l) => l.line), got.hidden]).toEqual([["export function go() {}"], [2], 1]);
    expect(arrange(f ? [f] : [], [], true).files[0]?.lines).toHaveLength(3);
  });
});

describe("back and forward", () => {
  const s = (path: string, line: number): Stop => ({ path, name: path, line, col: 1, text: `line ${line}` });
  it("steps through where one came from, and a new jump lets go of what was ahead", () => {
    const t = new Trail();
    t.leave(s("a", 1)); t.leave(s("b", 5));
    expect(t.step(-1, s("c", 9))).toMatchObject({ path: "b" });
    expect(t.step(-1, s("b", 5))).toMatchObject({ path: "a" });
    expect(t.step(-1, s("a", 1))).toBeNull();
    expect(t.step(1, s("a", 1))).toMatchObject({ path: "b" });
    t.leave(s("b", 5));
    expect(t.step(1, s("d", 1))).toBeNull();
    t.drop("a"); expect(t.step(-1, s("d", 1))).toMatchObject({ path: "b" }); expect(t.peek()).toBeNull();
  });
  it("finds the line again after an edit above it", () => {
    expect(lineNow("x\ny\nline 2\nz", { line: 2, text: "line 2" })).toBe(3);
    expect(lineNow("line 2\nx", { line: 2, text: "line 2" })).toBe(1);
    expect(lineNow("a", { line: 9, text: "gone" })).toBe(1);
  });
});

describe("what a file brings in", () => {
  const said = (family: "py" | "rust" | "go", text: string) => importsOf(text, family).map((i) => { expect(text.slice(i.at)).toBeTruthy(); return `${i.local}=${i.module}:${i.name ?? "*"}`; });
  it("Python, Rust and Go", () => {
    expect(said("py", "import os, a.b as c\nfrom .x import (y,\n  z as w)\nfrom q import *\n# import no\n")).toEqual(["os=os:*", "c=a.b:*", "y=.x:y", "w=.x:z", "*=q:*"]);
    expect(said("rust", "use std::fmt;\npub use crate::a::{self, b::{C as D, E}, f::*};\n// use no::no;\n")).toEqual(["fmt=std:fmt", "a=crate:a", "D=crate::a::b:C", "E=crate::a::b:E", "*=crate::a::f:*"]);
    expect(said("go", "package a\nimport \"fmt\"\nimport (\n\tx \"a.b/c\"\n\t\"a.b/go-d/v2\"\n)\n")).toEqual(["fmt=fmt:*", "x=a.b/c:*", "d=a.b/go-d/v2:*"]);
  });
  it("JavaScript, and what it passes on", () => {
    const text = "import a, { b as c, type D } from './x';\nimport * as e from \"y\";\n// import z from 'z'\nexport { f as g } from './f';\nexport * from './h';\nexport { b as i };\n", m = mask(text, "js");
    expect(jsImports(text, m).map((i) => `${i.local}=${i.module}:${i.name ?? "*"}`).sort()).toEqual(["D=./x:D", "a=./x:default", "c=./x:b", "e=y:*"]);
    expect(passedOn(text, m).map((p) => `${p.as}=${p.module}:${p.name}`)).toEqual(["g=./f:f", "*=./h:*", "i=null:b"]);
  });
  it("configuration with comments, and a place in JSON", () => {
    expect(looseJson('{ // x\n "a": "//no", /* y */ "b": [1,], }')).toEqual({ a: "//no", b: [1] });
    const t = '{ "a": { "b": "}" , "c": 1 }, "c": { "b": 2 } }';
    expect(jsonAt(t, ["c", "b"])).toBe(t.lastIndexOf('"b"'));
    expect(jsonAt(t, ["c", "x"])).toBe(-1);
  });
});
