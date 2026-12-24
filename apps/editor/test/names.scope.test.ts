import { describe, expect, it } from "vitest";
import { javascript } from "@codemirror/lang-javascript";
import { meaning, scopesOf, usesOf } from "../src/names/jsScope";

const parser = javascript({ typescript: true, jsx: true }).language.parser;
/** `«name»` marks where the caret is; the answer is each use as "line:column", its definition with a star. */
const at = (marked: string) => { const pos = marked.indexOf("«"), end = marked.indexOf("»"), text = marked.replace(/[«»]/g, ""); return { text, pos, name: marked.slice(pos + 1, end) }; };
const spot = (text: string, from: number) => { const before = text.slice(0, from).split("\n"); return `${before.length}:${before.at(-1)!.length + 1}`; };
const uses = (marked: string) => { const { text, pos, name } = at(marked); const r = usesOf(scopesOf(text, parser.parse(text)), name, pos); return r?.uses.map((u) => `${spot(text, u.from)}${u.def ? "*" : ""}${u.short ? "s" : ""}`) ?? null; };

describe("what a name means in its file", () => {
  it.each<[string, string, string[] | null]>([
    ["a constant and its uses, not a key, a string or a comment", "const «a» = 1;\n// a\nf(a, 'a', x.a, { a: 2 });", ["1:7*", "3:3"]],
    ["an inner name hides the outer one", "const a = 1;\nfunction f(«a») { return a; }\na;", ["2:12*", "2:24"]],
    ["the outer one, past an inner one of the same name", "const «a» = 1;\nfunction f(a) { return a; }\na;", ["1:7*", "3:1"]],
    ["a parameter of an arrow without brackets", "const f = «x» => x + 1; x;", ["1:11*", "1:16"]],
    ["a default may use an earlier parameter", "function f(«a», b = a) {}", ["1:12*", "1:19"]],
    ["let is of its block", "{ let «a»; a; } a;", ["1:7*", "1:10"]],
    ["var is of its function", "function f() { { var «a»; } a; } a;", ["1:22*", "1:27"]],
    ["used above where it is written", "«go»();\nfunction go() {}", ["1:1", "2:10*"]],
    ["a shorthand key", "const «a» = 1; f({ a });", ["1:7*", "1:18s"]],
    ["a shorthand in a pattern", "const { «a» } = o; a;", ["1:9*s", "1:18"]],
    ["a renamed key in a pattern", "const { a: «b» } = o; a; b;", ["1:12*", "1:24"]],
    ["the rest of a pattern", "const { a, ...«rest» } = o; rest;", ["1:15*", "1:27"]],
    ["a loop's own name", "for (const «i» of list) i; i;", ["1:12*", "1:23"]],
    ["a caught error", "try {} catch («e») { e; } e;", ["1:15*", "1:20"]],
    ["a method's parameter in an object is not the file's", "const o = { m(«x») { x; } }; x;", ["1:15*", "1:20"]],
    ["a type, not a value of the same name", "type «A» = 1;\nconst A = 2;\nlet x: A = A;", ["1:6*", "3:8"]],
    ["a value, not a type of the same name", "type A = 1;\nconst «A» = 2;\nlet x: A = A;", ["2:7*", "3:12"]],
    ["a type parameter", "function f<«T»>(x: T): T { let y: T; }\ntype T = 1;", ["1:12*", "1:18", "1:22", "1:33"]],
    ["typeof uses the value", "const «a» = 1; type B = typeof a;", ["1:7*", "1:30"]],
    ["a component in JSX, not an attribute", "const «Comp» = () => null; <Comp Comp={1}></Comp>;", ["1:7*", "1:27", "1:43"]],
    ["an imported name, by its new name", "import { a as «b» } from './x'; b; a;", ["1:15*", "1:31"]],
    ["all of a file, imported", "import * as «ns» from './x'; ns.a; let y: ns.T;", ["1:13*", "1:28", "1:41"]],
    ["exported in a list", "function «a»() {}\nexport { a as b };", ["1:10*", "2:10"]],
    ["passed on from another file: not ours", "const «a» = 1; export { a } from './x';", ["1:7*"]],
    ["an enum is a type and a value", "enum «E» { A }\nlet x: E = E.A;", ["1:6*", "2:8", "2:12"]],
    ["a key alone is not a name of the file", "f({ «a»: 1 });", null],
    ["a member is not either", "x.«a»;", null],
  ])("%s", (_, text, want) => { expect(uses(text)).toEqual(want); });

  it("knows where an import comes from, and what is written after a name", () => {
    const text = "import D, { a as b } from './x';\nimport * as all from 'y';\nconst c = new Cart(); let d: Till = 1; function f(e: Shop<1>) { e; }", said = (n?: { from: number; to: number }) => n && text.slice(n.from, n.to);
    const s = scopesOf(text, parser.parse(text)), of = (n: string) => s.byName.get(n)?.[0];
    expect(of("D")?.source).toMatchObject({ module: "./x", name: "default" });
    expect(of("b")?.source).toMatchObject({ module: "./x", name: "a" });
    expect(of("all")?.source).toMatchObject({ module: "y", name: "*" });
    expect([said(of("c")?.init), said(of("d")?.type), said(of("d")?.init), said(of("e")?.type)]).toEqual(["new Cart()", ": Till", "1", ": Shop<1>"]);
    expect(meaning(s, "e", text.lastIndexOf("e;"), "value")).toHaveLength(1);
  });
});
