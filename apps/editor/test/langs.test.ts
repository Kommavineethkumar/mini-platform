// What language a file is, by its name or its first line, and the colours, comments and new lines every one of them gets.
import { ensureSyntaxTree, foldable, getIndentation, indentUnit, language, syntaxTree } from "@codemirror/language";
import { toggleComment, insertNewlineAndIndent } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { highlightTree, tagHighlighter, tags } from "@lezer/highlight";
import { expect, it } from "vitest";
import { kindLabel, LANG_EXT, LANG_LABEL, type Lang, langNamed, langOf } from "../src/paths";
import { loadColours } from "../src/langs/load";

it("knows a file by its whole name, its ending, and its first line when it has neither", () => {
  const of = Object.fromEntries([
    "tool.py", "main.go", "App.java", "a.kt", "a.swift", "a.c", "a.h", "a.cpp", "a.cs", "i.php", "a.rb", "a.lua", "run.sh", "x.zsh", "a.ps1", "q.sql", "ci.yml", "a.toml", "a.ini", ".env", ".env.local", "a.properties",
    "Dockerfile", "Dockerfile.dev", "docker/Dockerfile", "Makefile", "GNUmakefile", "rules.mk", "CMakeLists.txt", "Gemfile", ".bashrc", ".gitignore", ".dockerignore", "a.scss", "a.less", "a.vue", "a.svelte", "a.graphql", "a.proto",
    "fix.patch", "a.R", "a.dart", "a.scala", "a.hs", "a.ex", "main.tf", "nginx.conf", "pom.xml", "logo.svg", "tsconfig.json", "tsconfig.build.json", "package.json", "go.mod", "Cargo.lock", "notes.txt", "LICENSE", "a.unknown", ".hidden", "constructor", "x.toString",
  ].map((n) => [n, langOf(n)]));
  expect(of).toMatchObject({
    "tool.py": "python", "main.go": "go", "App.java": "java", "a.kt": "kotlin", "a.swift": "swift", "a.c": "c", "a.h": "c", "a.cpp": "cpp", "a.cs": "csharp", "i.php": "php", "a.rb": "ruby", "a.lua": "lua", "run.sh": "shell", "x.zsh": "shell", "a.ps1": "powershell", "q.sql": "sql",
    "ci.yml": "yaml", "a.toml": "toml", "a.ini": "ini", ".env": "ini", ".env.local": "ini", "a.properties": "ini", Dockerfile: "dockerfile", "Dockerfile.dev": "dockerfile", "docker/Dockerfile": "dockerfile", Makefile: "makefile", GNUmakefile: "makefile", "rules.mk": "makefile", "CMakeLists.txt": "cmake",
    Gemfile: "ruby", ".bashrc": "shell", ".gitignore": "ignore", ".dockerignore": "ignore", "a.scss": "scss", "a.less": "less", "a.vue": "vue", "a.svelte": "svelte", "a.graphql": "graphql", "a.proto": "protobuf", "fix.patch": "diff", "a.R": "r", "a.dart": "dart", "a.scala": "scala", "a.hs": "haskell", "a.ex": "elixir",
    "main.tf": "hcl", "nginx.conf": "nginx", "pom.xml": "xml", "logo.svg": "xml", "tsconfig.json": "jsonc", "tsconfig.build.json": "jsonc", "package.json": "json", "go.mod": "go", "Cargo.lock": "toml", "notes.txt": null, LICENSE: null, "a.unknown": null, ".hidden": null, constructor: null, "x.toString": null,
  });
  const first = (line: string) => langOf("deploy", `${line}\nmore\n`);
  expect(["#!/usr/bin/env python3", "#!/usr/bin/env -S python3.11 -u", "#!/bin/sh -e", "#!/usr/bin/env FOO=1 node", "#! /usr/bin/ruby", "#!/usr/bin/env pwsh", "\ufeff#!/bin/bash", "<?xml version=\"1.0\"?>", "<?php", "#!/usr/bin/perl", "import os"].map(first))
    .toEqual(["python", "python", "shell", "javascript", "ruby", "powershell", "shell", "xml", "php", null, null]);
  expect(langOf("notes.txt", "#!/bin/sh\n")).toBeNull(); // its name already says what it is
});

it("a language goes by the words people use", () => {
  expect(["python", "py", "Golang", "c++", "C#", "bash", "yml", "ts", "docker", "terraform", "nope", "toString", ""].map(langNamed)).toEqual(["python", "python", "go", "cpp", "csharp", "shell", "yaml", "typescript", "dockerfile", "hcl", null, null, null]);
  expect([kindLabel("run", "python"), kindLabel("a.csv", null), kindLabel("a.log", null), kindLabel("x", null)]).toEqual(["Python", "CSV", "Log", "Plain text"]);
  expect([LANG_EXT.python, LANG_EXT.markdown, LANG_EXT.shell]).toEqual(["py", "md", "sh"]);
});

/** A line of each, with something in it that must be coloured. */
const SAMPLES: Record<Exclude<Lang, null>, string> = {
  javascript: "const a = 'x'; // c\n", jsx: "const a = <b>x</b>;\n", typescript: "const a: number = 1;\n", tsx: "const a = <b>x</b>;\n", rust: "fn main() { let a = 1; }\n", markdown: "# Title\n\n```python\ndef f(): pass\n```\n",
  json: '{ "a": 1 }\n', jsonc: '{ // c\n  "a": 1 }\n', css: "a { color: red; }\n", html: "<p class='x'>a</p>\n",
  python: "@app.route('/')\ndef hello(name):\n    return f'hi {name}'  # c\n", go: 'package main\n\nfunc main() {\n\tx := "a" // c\n}\n', java: "class A { int x = 1; // c\n}\n", kotlin: 'fun main() { val x = "a" } // c\n', swift: 'func f() -> Int { return 1 } // c\n',
  c: '#include <stdio.h>\nint main(void) { return 0; } // c\n', cpp: "template <typename T> class A { }; // c\n", csharp: 'class A { string x = "a"; } // c\n', php: '<?php\nfunction f($x) { return "a"; } // c\n', ruby: "def hi(name)\n  puts \"a\" # c\nend\n", lua: "local function f() return 1 end -- c\n",
  shell: 'if [ -n "$HOME" ]; then\n  echo hi # c\nfi\n', powershell: 'function Get-It { param($x) Write-Host "a" } # c\n', sql: "SELECT id, 'x' FROM t WHERE a = 1; -- c\n", yaml: "name: ci # c\non:\n  push: true\n", toml: '[a]\nx = "b" # c\n', ini: "# c\n[a]\nKEY=value\n", dockerfile: "# c\nFROM node:22\nRUN echo hi\n",
  makefile: "all: build ## c\n\t@echo $(CC) $@\n", cmake: "add_executable(app main.c) # c\n", scss: "$a: 1px;\na { b { color: $a; } } // c\n", sass: "$a: 1px\na\n  color: $a\n", less: "@a: 1px;\na { color: @a; } // c\n", vue: "<template><p>{{ a }}</p></template>\n<script>\nconst a = 1;\n</script>\n",
  svelte: "<script lang=\"ts\">\nlet a: number = 1;\n</script>\n<p>{a}</p>\n", xml: "<a b='c'>d</a>\n", graphql: "type A { id: ID! } # c\n", protobuf: 'syntax = "proto3";\nmessage A { string x = 1; }\n', diff: "@@ -1 +1 @@\n-a\n+b\n", r: "f <- function(x) x + 1 # c\n", dart: "void main() { var x = 'a'; } // c\n",
  scala: "object A { def f(x: Int) = 1 } // c\n", groovy: "def x = 'a' // c\n", haskell: "main :: IO ()\nmain = putStrLn \"a\" -- c\n", elixir: "defmodule A do\n  def hi(x), do: :ok # c\nend\n", hcl: 'resource "a" "b" {\n  x = var.y # c\n}\n', nginx: "server {\n  listen 80; # c\n}\n", ignore: "# c\n*.log\n!keep.log\n",
};
const NO_COMMENTS = new Set(["json", "diff"]);
const stateOf = async (lang: Lang, doc: string, unit = "    ") => EditorState.create({ doc, extensions: [(await loadColours(lang)) ?? [], indentUnit.of(unit), EditorState.tabSize.of(4)] });

it.each(Object.keys(SAMPLES) as Exclude<Lang, null>[])("%s: colours, and a comment that comes off again", async (lang) => {
  expect(LANG_LABEL[lang]).toBeTruthy();
  const doc = SAMPLES[lang];
  let state = await stateOf(lang, doc);
  expect(state.facet(language)).toBeTruthy();
  const tree = ensureSyntaxTree(state, doc.length, 2_000) ?? syntaxTree(state), seen = new Set<string>();
  // The kinds of thing the Editor's own colours are for.
  const looks = tagHighlighter(Object.entries({ keyword: tags.keyword, string: tags.string, number: tags.number, name: tags.name, comment: tags.comment, heading: tags.heading, meta: tags.meta, inserted: tags.inserted, literal: tags.literal }).map(([c, tag]) => ({ tag, class: c })));
  highlightTree(tree, looks, (_f, _t, c) => { for (const x of c.split(" ")) seen.add(x); });
  expect(seen.size, [...seen].join()).toBeGreaterThanOrEqual(2);
  const target = { get state() { return state; }, dispatch: (tr: { state: EditorState }) => { state = tr.state; } };
  const at = doc.startsWith("<?php") ? 7 : 0;
  state = state.update({ selection: { anchor: at } }).state;
  expect(toggleComment(target)).toBe(!NO_COMMENTS.has(lang));
  if (NO_COMMENTS.has(lang)) return;
  expect(state.doc.toString()).not.toBe(doc);
  toggleComment(target);
  expect(state.doc.toString()).toBe(doc);
});

it.each([
  ["a text between tags", "<ul>\n  |hello\n</ul>", "<ul>\n  {/* hello */}\n</ul>"],
  ["a tag between tags", "<ul>\n  <li>|x</li>\n</ul>", "<ul>\n  {/* <li>x</li> */}\n</ul>"],
  ["a list of tags", "<ul>\n  |{all.map((x) => <li>{x}</li>)}\n</ul>", "<ul>\n  {/* {all.map((x) => <li>{x}</li>)} */}\n</ul>"],
  ["an attribute on its own line", "<a\n  |href=\"x\"\n/>", "<a\n  // href=\"x\"\n/>"],
  ["a tag in code", "[\n  |<a/>,\n  <b/>,\n]", "[\n  // <a/>,\n  <b/>,\n]"],
  ["code", "<p/>;\nlet |a;", "<p/>;\n// let a;"],
])("Toggle comment in a React file, and once more to take it out: %s", async (_what, typed, commented) => {
  const at = typed.indexOf("|"), doc = typed.replace("|", "");
  let state = (await stateOf("tsx", doc)).update({ selection: { anchor: at } }).state;
  const press = () => { ensureSyntaxTree(state, state.doc.length, 2_000); toggleComment({ get state() { return state; }, dispatch: (tr) => { state = tr.state; } }); return state.doc.toString(); };
  expect(press()).toBe(commented);
  expect(press()).toBe(doc);
});

it("Toggle comment in a settings file writes the sign the file itself uses", async () => {
  const commented = async (doc: string) => {
    let state = (await stateOf("ini", doc)).update({ selection: { anchor: doc.length } }).state;
    toggleComment({ get state() { return state; }, dispatch: (tr) => { state = tr.state; } });
    return state.doc.line(state.doc.lines).text;
  };
  expect(await commented("[PHP]\n; The size\n;more\nmemory_limit = 1")).toBe("; memory_limit = 1");
  expect(await commented("# one; two\nA=1")).toBe("# A=1");
  expect(await commented("A=1")).toBe("# A=1");
});

it("a .js file with markup in it is read as React code, and a comparison stays one", async () => {
  const doc = "const page = <ul>\n  <li>Don't</li>\n</ul>;\nlet n = a <b;\n", state = await stateOf("javascript", doc), tree = ensureSyntaxTree(state, doc.length, 2_000), names: string[] = [];
  tree?.iterate({ enter: (n) => { if (n.type.isError) names.push("error"); if (n.name === "JSXText") names.push(doc.slice(n.from, n.to).trim()); } });
  expect(names.filter(Boolean)).toEqual(["Don't"]);
});

it("a new line goes in after an opener, and a closer comes back out", async () => {
  const enter = async (lang: Lang, doc: string, unit?: string) => {
    let state = await stateOf(lang, doc, unit);
    state = state.update({ selection: { anchor: doc.length } }).state;
    ensureSyntaxTree(state, doc.length, 1_000);
    insertNewlineAndIndent({ state, dispatch: (tr) => { state = tr.state; } });
    return state.doc.toString().slice(doc.length + 1);
  };
  expect(await enter("python", "def f():")).toBe("    ");
  expect(await enter("go", "func main() {", "\t")).toBe("\t");
  expect(await enter("makefile", "all: build", "\t")).toBe("\t");
  expect(await enter("makefile", "all: build\n\tcc x", "\t")).toBe("\t");
  expect(await enter("makefile", "CC := gcc", "\t")).toBe("");
  expect(await enter("shell", "if true; then", "  ")).toBe("  ");
  expect(await enter("shell", 'case "$1" in\n  start)', "  ")).toBe("    ");
  expect(await enter("shell", "echo hi", "  ")).toBe("");
  expect(await enter("elixir", "  def f do", "  ")).toBe("    ");
  expect(await enter("hcl", 'resource "a" "b" {', "  ")).toBe("  ");
  expect(await enter("kotlin", "fun f() {")).toBe("    ");
  expect(await enter("csharp", "class A {")).toBe("    ");
  const back = async (lang: Lang, doc: string, line: number) => { const state = await stateOf(lang, doc, "  "); return getIndentation(state, state.doc.line(line).from); };
  expect(await back("shell", "if a; then\n  b\n  fi", 3)).toBe(0);
  expect(await back("elixir", "def f do\n  :ok\n  end", 3)).toBe(0);
  expect(await back("hcl", "a {\n  b = 1\n  }", 3)).toBe(0);
});

it("lines that are further in fold under the one above them", async () => {
  const fold = async (lang: Lang, doc: string, line: number) => { const state = await stateOf(lang, doc); ensureSyntaxTree(state, doc.length, 1_000); const l = state.doc.line(line), f = foldable(state, l.from, l.to); return f ? state.sliceDoc(f.from, f.to) : null; };
  expect(await fold("shell", "f() {\n  a\n\n  b\n}\n\nc\n", 1)).toBe("\n  a\n\n  b");
  expect(await fold("shell", "a\nb\n", 1)).toBeNull();
  expect(await fold("toml", "a = 1\n", 1)).toBeNull();
  expect(await fold("makefile", "all:\n\ta\n\tb", 1)).toBe("\n\ta\n\tb");
  expect(await fold("python", "def f():\n    a\n    b\n", 1)).toContain("a\n    b");
  for (const lang of ["go", "java", "c", "php", "ruby", "kotlin", "csharp", "swift", "hcl", "graphql", "protobuf", "nginx"] as const) expect(await fold(lang, `${lang === "php" ? "<?php " : ""}class a {\n    b;\n    c;\n}\n`, 1), lang).toBeTruthy();
});

it("a block of code in Markdown is read in its own language", async () => {
  const doc = "```py title=x\ndef f(): pass\n```\n\n```nope\nx\n```\n";
  let state = await stateOf("markdown", doc);
  ensureSyntaxTree(state, doc.length, 1_000);
  await new Promise((r) => { setTimeout(r, 300); });
  state = await stateOf("markdown", doc);
  const tree = ensureSyntaxTree(state, doc.length, 1_000);
  expect(tree?.resolveInner(doc.indexOf("def") + 1, 1).name).toBe("def");
});
