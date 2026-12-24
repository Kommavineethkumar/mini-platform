// Code help with the real programs, over their own pipes: each part of the client on a small project in a subfolder. Skipped
// where a program is not installed.
import { existsSync, readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import type { CodeClient } from "../../src/code/client";
import { projectOf, serverFor } from "../../src/code/servers";
import { applyChanges } from "../../src/code/text";
import type { Diagnostic } from "../../src/code/types";
import { placeOf, programAt, type Project, projectWith, startClient, until } from "./program";

const ts = programAt("typescript-language-server"), rust = programAt("rust-analyzer"), python = programAt("pyright-langserver") ?? programAt("basedpyright-langserver"), go = programAt("gopls");
let project: Project | undefined, client: CodeClient | undefined;
afterEach(async () => { await client?.dispose(); await new Promise((r) => { setTimeout(r, 400); }); project?.remove(); client = undefined; project = undefined; });
const placeRange = (list: readonly Diagnostic[], code: string) => list.find((d) => d.code === code)?.range ?? { from: { line: 0, col: 0 }, to: { line: 0, col: 0 } };
const found = (path: string, ...codes: string[]) => until(() => { const list = client?.diagnostics(path) ?? []; return codes.every((c) => list.some((d) => d.code === c)) && list; }, 90_000, `${codes} in ${path}`);

it.skipIf(!ts)("TypeScript: mistakes, types, places, renaming, suggestions with their import, and fixes, in a package of a larger folder", async () => {
  const main = "import { greet } from \"./greet\";\nexport function run(name: string): number {\n  const n: number = greet(name);\n  return n.toFixd(2);\n}\n";
  project = projectWith({ "package.json": "{}", "packages/a/tsconfig.json": "{\"compilerOptions\":{\"strict\":true,\"module\":\"esnext\",\"moduleResolution\":\"bundler\",\"target\":\"es2022\"}}", "packages/a/src/greet.ts": "/** Says **hello**. */\nexport function greet(name: string): string { return name; }\nexport const greeting = 1;\n", "packages/a/src/main.ts": "// what is on disk is not what is open\n" });
  client = startClient("typescript", "typescript-language-server", ts ?? "", project.root).client;
  const c = client, f = "packages/a/src/main.ts", at = placeOf(main, "greet(name)", 2);
  c.open(f, "typescript", main);
  const list = await found(f, "2322", "2551");
  expect(list.map((d) => d.severity)).toEqual(["error", "error"]);
  expect(await c.hover(f, at)).toMatchObject({ parts: [{ kind: "code", lang: "typescript" }, { kind: "markdown", text: "Says **hello**." }] });
  expect(await c.definition(f, at)).toMatchObject([{ path: "packages/a/src/greet.ts", range: { from: { line: 1, col: 16 } } }]);
  expect((await c.references(f, at)).map((p) => p.path).sort()).toEqual(["packages/a/src/greet.ts", f, f]);
  expect((await c.prepareRename(f, at))?.name).toBe("greet");
  const renamed = await c.rename(f, at, "welcome"), mine = renamed.files.find((x) => x.path === f);
  expect(renamed.files.map((x) => x.path).sort()).toEqual(["packages/a/src/greet.ts", f]);
  expect(applyChanges(main, mine?.changes ?? [])).toBe(main.replaceAll("greet", "welcome").replace("./welcome", "./greet"));
  const [fix] = await c.fixes(f, placeRange(list, "2551"), list.filter((d) => d.code === "2551"));
  expect(fix).toMatchObject({ preferred: true, title: "Change spelling to 'toFixed'" });
  expect(applyChanges(main, fix?.files[0]?.changes ?? [])).toContain("n.toFixed(2)");
  expect((await c.signature(f, placeOf(main, "greet(name)", 7)))).toMatchObject({ at: 1, of: 1, active: { from: 6, to: 18 } });
  const next = `${main}greetin`;
  c.change(f, next);
  const item = (await c.complete(f, { line: 5, col: 7 })).find((i) => i.label === "greeting");
  expect(item).toMatchObject({ kind: "variable", insert: "greeting" });
  expect(applyChanges(next, item ? (await c.completionMore(item)).also : [])).toContain("import { greet, greeting } from \"./greet\"");
  expect(applyChanges("a", [{ range: { from: { line: 0, col: 0 }, to: { line: 0, col: 1 } }, text: "b" }])).toBe("b");
  expect((await c.format(f, { tabSize: 4, insertSpaces: true })).length).toBeGreaterThan(0);
  // Something else (the Agent, a terminal) puts the other file right.
  project.write("packages/a/src/greet.ts", "export function greet(name: string): number { return name.length; }\n");
  c.filesChanged([{ path: "packages/a/src/greet.ts", kind: "modified" }]);
  await until(() => !c.diagnostics(f).some((d) => d.code === "2322"), 20_000, "the mistake to go");
}, 120_000);

it.skipIf(!rust)("Rust: a crate deep in a folder that has none at its top", async () => {
  const main = "mod shapes;\n\nfn main() {\n    let s = \"é😀\"; let count: i32 = s;\n    let sq = shapes::Square { side: 2 };\n    shapes::area(&sq);\n    HashMa\n}\n";
  project = projectWith({ "tools/deep/calc/Cargo.toml": "[package]\nname = \"calc\"\nversion = \"0.1.0\"\nedition = \"2021\"\n", "tools/deep/calc/src/main.rs": main.replace("    HashMa\n", ""), "tools/deep/calc/src/shapes.rs": "pub struct Square { pub side: u32 }\n/// The area of `s`.\npub fn area(s: &Square) -> u32 { s.side * s.side }\n" });
  const { root } = project, f = "tools/deep/calc/src/main.rs", server = serverFor(f);
  const mark = server && await projectOf(server, f, async (p) => (existsSync(`${root}/${p}`) ? readFileSync(`${root}/${p}`, "utf8") : null));
  expect(mark).toEqual({ dir: "tools/deep/calc", mark: "Cargo.toml" });
  client = startClient("rust", "rust-analyzer", rust ?? "", root, ["tools/deep/calc/Cargo.toml"]).client;
  const c = client, at = placeOf(main, "area(&sq)", 1);
  const said: string[] = [];
  c.onStatus((s) => { said.push(s.phase); });
  c.open(f, "rust", main.replace("    HashMa\n", ""));
  await until(() => c.status.phase === "ready", 90_000, "rust-analyzer");
  expect(said).toContain("loading");
  const [bad] = (await found(f, "E0308")).filter((d) => d.severity === "error");
  // `s`, after two characters that are longer in UTF-8 and in UTF-16 than one.
  expect(bad?.range.from).toEqual(placeOf(main, "= s;", 2));
  expect(await c.hover(f, at)).toMatchObject({ parts: [{ kind: "code" }, { kind: "code", text: "pub fn area(s: &Square) -> u32" }, { kind: "markdown" }] });
  expect(await c.definition(f, at)).toMatchObject([{ path: "tools/deep/calc/src/shapes.rs", range: { from: { line: 2, col: 7 } } }]);
  expect((await c.rename(f, at, "surface")).files.map((x) => x.path)).toEqual([f, "tools/deep/calc/src/shapes.rs"]);
  c.change(f, main);
  const item = await until(async () => (await c.complete(f, placeOf(main, "HashMa", 6))).find((i) => i.label === "HashMap"), 30_000, "HashMap");
  expect(applyChanges(main, (await c.completionMore(item)).also)).toContain("use std::collections::HashMap;");
  // rustc's own words are renewed too when something else puts the file right on the disk.
  const right = main.replace("    HashMa\n", "").replace("let count: i32 = s;", "let _count = s;");
  project.write(f, right);
  c.change(f, right);
  c.filesChanged([{ path: f, kind: "modified" }]);
  await until(() => !c.diagnostics(f).some((d) => d.code === "E0308"), 60_000, "the mistake to go");
}, 200_000);

it.skipIf(!python)("Python: mistakes, types, places and renaming in a subfolder", async () => {
  const main = "import os\nfrom lib.greet import greet\n\ndef run(name: str) -> int:\n    return greet(name)\n\nhelo\n";
  project = projectWith({ "svc/pyproject.toml": "", "svc/lib/__init__.py": "", "svc/lib/greet.py": "def greet(name: str) -> str:\n    \"\"\"Says hello.\"\"\"\n    return name\n", "svc/main.py": main });
  client = startClient("python", programAt("pyright-langserver") ? "pyright-langserver" : "basedpyright-langserver", python ?? "", project.root).client;
  const c = client, f = "svc/main.py", at = placeOf(main, "greet(name)", 2);
  c.open(f, "python", main);
  const list = await found(f, "reportReturnType", "reportUndefinedVariable");
  expect(list.find((d) => d.unused)).toMatchObject({ severity: "hint", range: { from: { line: 0, col: 7 } } });
  expect(await c.hover(f, at)).toMatchObject({ parts: [{ kind: "code", lang: "python", text: "(function) def greet(name: str) -> str" }, { kind: "markdown", text: "Says hello." }] });
  expect(await c.definition(f, at)).toMatchObject([{ path: "svc/lib/greet.py" }]);
  expect((await c.rename(f, at, "welcome")).files.map((x) => x.path).sort()).toEqual(["svc/lib/greet.py", f]);
  expect(c.can("format")).toBe(false);
  await expect(c.format(f, { tabSize: 4, insertSpaces: true })).rejects.toThrow("can't tidy up");
}, 90_000);

it.skipIf(!go)("Go: mistakes and places in a module below the folder", async () => {
  const main = "package main\n\nfunc main() {\n\tvar n int = greet(\"a\")\n\t_ = n\n}\n";
  project = projectWith({ "svc/go.mod": "module example.com/svc\n\ngo 1.21\n", "svc/greet.go": "package main\n\n// greet says hello.\nfunc greet(name string) string { return name }\n", "svc/main.go": main });
  client = startClient("go", "gopls", go ?? "", project.root).client;
  const c = client, f = "svc/main.go";
  c.open(f, "go", main);
  await found(f, "IncompatibleAssign");
  expect(await c.definition(f, placeOf(main, "greet", 1))).toMatchObject([{ path: "svc/greet.go" }]);
}, 90_000);
