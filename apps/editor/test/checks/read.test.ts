import { describe, expect, it } from "vitest";
import type { Finding, Ran } from "../../src/checks/read";
import { inWorkspace, readCheck } from "../../src/checks/read";
import type { Checker, CheckId } from "../../src/checks/tools";

// What real versions of each tool wrote for small files with mistakes (TypeScript 6.0, ESLint 10, Biome 2.6, Ruff 0.16, mypy 2.3,
// Pyright 1.1, cargo 1.99, Go 1.27, ShellCheck's json1 as its manual has it), cut to what matters.
const FOLDER = "/home/pat/shop";
const checker = (tool: CheckId, more: Partial<Checker> = {}): Checker => ({ tool, root: "", from: null, live: false, scope: "file", ...more });
const ran = (stdout: string, more: Partial<Ran> = {}): Ran => ({ code: 1, stdout, stderr: "", timedOut: false, ...more });
const found = (c: Checker, r: Ran, path = "a.ts", text = "", folder = FOLDER): Finding[] => { const got = readCheck(c, r, path, text, folder); if (!got.ok) throw new Error(`not read: ${got.line}`); return got.findings; };

describe("TypeScript", () => {
  const out = "src/a.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.\n  The expected type comes from property 'y'\nsrc/b.ts(3,1): error TS1005: ';' expected.\n../other/c.ts(1,1): error TS2304: Cannot find name 'x'.\n";
  it("reads each error with its file, and leaves out the lines that explain", () => {
    expect(found(checker("tsc", { root: "web", scope: "project" }), ran(out, { code: 2 }), "web/src/a.ts", "", `${FOLDER}/web`)).toMatchObject([
      { path: "web/src/a.ts", at: { line: 1, col: 7, endLine: 0 }, words: "Type 'string' is not assignable to type 'number'.", code: "TS2322", warning: false },
      { path: "web/src/b.ts", syntax: true },
      { path: "other/c.ts", words: "Cannot find name 'x'." },
    ]);
  });
  it("never names a file outside of the workspace", () => { expect(found(checker("tsc"), ran("../../c.ts(1,1): error TS2304: Cannot find name 'x'.\n", { code: 2 }))).toEqual([]); });
  it("says why when it could not work at all", () => {
    expect(readCheck(checker("tsc"), ran("error TS5058: The specified path does not exist: 'tsconfig.json'.\n"), "a.ts", "", FOLDER)).toEqual({ ok: false, line: "TS5058: The specified path does not exist: 'tsconfig.json'" });
  });
});

describe("ESLint", () => {
  const text = "let a = 1;\nvar é = \"x\"; if (!!a) { a == 2; }\n";
  const out = JSON.stringify([{ filePath: `${FOLDER}/a.js`, messages: [
    { ruleId: "prefer-const", severity: 1, message: "'a' is never reassigned. Use 'const' instead.", line: 1, column: 5, endLine: 1, endColumn: 6, fix: { range: [0, 10], text: "const a = 1;" } },
    { ruleId: "eqeqeq", severity: 2, message: "Expected '===' and instead saw '=='.", line: 2, column: 27, endLine: 2, endColumn: 29, suggestions: [{ fix: { range: [37, 39], text: "===" } }] },
    { ruleId: null, fatal: false, severity: 1, message: "File ignored because no matching configuration was supplied.", line: 0, column: 0 },
  ] }]);
  it("reads the rule and the repair, and leaves out what it says of a file it has no settings for", () => {
    expect(found(checker("eslint", { live: true }), ran(out), "a.js", text)).toEqual([
      { tool: "eslint", path: "a.js", at: { line: 1, col: 5, endLine: 1, endCol: 6 }, unit: "utf16", words: "'a' is never reassigned. Use 'const' instead.", code: "prefer-const", warning: true, fix: { patches: [{ line: 1, col: 1, endLine: 1, endCol: 11, insert: "const a = 1;" }] } },
      { tool: "eslint", path: "a.js", at: { line: 2, col: 27, endLine: 2, endCol: 29 }, unit: "utf16", words: "Expected '===' and instead saw '=='.", code: "eqeqeq", warning: false },
    ]);
  });
  it("knows a text it can't read", () => {
    expect(found(checker("eslint"), ran('[{"messages":[{"ruleId":null,"fatal":true,"severity":2,"message":"Parsing error: Unexpected token ;","line":1,"column":9}]}]'), "a.js", "let a = ;")).toMatchObject([{ words: "Unexpected token ;", syntax: true }]);
  });
  it("says why its settings could not be read", () => {
    const r = readCheck(checker("eslint"), ran("", { code: 2, stderr: "\nOops! Something went wrong! :(\n\nESLint: 10.16.0\n\nError [ERR_MODULE_NOT_FOUND]: Cannot find package 'eslint-plugin-x' imported from /home/pat/shop/eslint.config.mjs\n    at Object.x (node:internal)\n" }), "a.js", "", FOLDER);
    expect(r).toMatchObject({ ok: false, line: expect.stringContaining("Cannot find package 'eslint-plugin-x'") });
  });
});

describe("Biome", () => {
  const diag = (value: string, severity: string, suggestions: unknown[]) => ({ code: { url: "https://biomejs.dev/x", value }, location: { path: "a.js", range: { start: { line: 1, column: 1 }, end: { line: 1, column: 4 } } }, message: "This let declares a variable that is only assigned once.", severity, suggestions });
  const swap = { range: { start: { line: 1, column: 1 }, end: { line: 1, column: 4 } }, text: "const" };
  it("offers a repair only when there is one", () => {
    const got = found(checker("biome"), ran(JSON.stringify({ source: { name: "Biome" }, diagnostics: [diag("lint/style/useConst", "WARNING", [swap]), diag("lint/style/useConst", "ERROR", [swap, swap])] })), "a.js");
    expect(got.map((f) => [f.code, f.warning, f.fix?.patches[0]?.insert])).toEqual([["useConst", true, "const"], ["useConst", false, undefined]]);
  });
  it("asks an older one again for the plain report, and reads that", () => {
    expect(readCheck(checker("biome"), ran("", { stderr: "`rdjson` is not valid for the option --reporter" }), "a.js", "", FOLDER)).toEqual({ ok: false, line: "", again: true });
    expect(found(checker("biome"), ran("::error title=lint/suspicious/noDebugger,file=/x/e.js,line=1,endLine=1,col=23,endColumn=32::This is an unexpected use of the debugger statement.\n"), "e.js")).toMatchObject([{ path: "e.js", code: "noDebugger", at: { line: 1, col: 23, endLine: 1, endCol: 32 }, warning: false }]);
  });
});

describe("Python", () => {
  const row = (code: string | null, applicability: string | null) => ({ code, location: { row: 1, column: 8 }, end_location: { row: 1, column: 10 }, message: "`os` imported but unused", fix: applicability && { applicability, message: "Remove unused import: `os`", edits: [{ content: "", location: { row: 1, column: 1 }, end_location: { row: 2, column: 1 } }] } });
  it("Ruff: only repairs it calls safe", () => {
    const got = found(checker("ruff"), ran(JSON.stringify([row("F401", "safe"), row("F841", "unsafe"), { ...row("invalid-syntax", null), message: "Expected an expression" }])), "a.py");
    expect(got.map((f) => [f.code, !!f.fix, !!f.syntax])).toEqual([["F401", true, false], ["F841", false, false], [undefined, false, true]]);
    expect(got[0]?.fix).toEqual({ patches: [{ line: 1, col: 1, endLine: 2, endCol: 1, insert: "" }], says: "Remove unused import: 'os'" });
  });
  it("mypy: the end it names is the last letter, and other files are left out", () => {
    expect(found(checker("mypy"), ran('a.py:6:12:6:12: error: Incompatible return value type (got "int", expected "str")  [return-value]\nb.py:1:1:1:2: error: Name "q" is not defined  [name-defined]\n'), "a.py")).toMatchObject([{ at: { line: 6, col: 12, endLine: 6, endCol: 13 }, code: "return-value", words: 'Incompatible return value type (got "int", expected "str")' }]);
  });
  it("Pyright counts from 0, and says it over several lines", () => {
    const out = JSON.stringify({ generalDiagnostics: [{ file: `${FOLDER}/a.py`, severity: "error", message: 'Type "int" is not assignable to return type "str"\n  "int" is not assignable to "str"', range: { start: { line: 5, character: 11 }, end: { line: 5, character: 12 } }, rule: "reportReturnType" }, { file: `${FOLDER}/a.py`, severity: "information", message: "x", range: {} }] });
    expect(found(checker("pyright"), ran(out), "a.py")).toMatchObject([{ at: { line: 6, col: 12, endLine: 6, endCol: 13 }, words: 'Type "int" is not assignable to return type "str"', code: "reportReturnType" }]);
  });
});

describe("cargo check", () => {
  const span = (more: object) => ({ file_name: "crates/till/src/main.rs", line_start: 4, line_end: 4, column_start: 21, column_end: 22, is_primary: true, label: null, expansion: null, suggested_replacement: null, suggestion_applicability: null, ...more });
  const row = (message: object) => JSON.stringify({ reason: "compiler-message", manifest_path: `${FOLDER}/crates/till/Cargo.toml`, message });
  const c = checker("cargo", { root: "crates/till", scope: "project" }), at = `${FOLDER}/crates/till`;
  it("names files from the top of the workspace, says what was expected, and tells one error once", () => {
    const e = row({ level: "error", message: "mismatched types", code: { code: "E0308" }, spans: [span({ label: "expected `String`, found integer" })], children: [{ message: "try", spans: [span({ suggested_replacement: ".to_string()", suggestion_applicability: "MaybeIncorrect" })] }] });
    expect(found(c, ran(`{"reason":"compiler-artifact"}\n${e}\n${e}\n{"reason":"build-finished","success":false}\n`), "crates/till/src/main.rs", "", at)).toEqual([{ tool: "cargo", path: "crates/till/src/main.rs", at: { line: 4, col: 21, endLine: 4, endCol: 22 }, unit: "letters", words: "Mismatched types: expected 'String', found integer", code: "E0308", warning: false }]);
  });
  it("offers a repair the compiler is sure of, and nothing else", () => {
    const w = row({ level: "warning", message: "unused import: `std::fmt`", code: { code: "unused_imports" }, spans: [span({ line_start: 1, line_end: 1, column_start: 5, column_end: 13 })], children: [{ message: "remove the whole `use` item", spans: [span({ line_start: 1, line_end: 2, column_start: 1, column_end: 1, suggested_replacement: "", suggestion_applicability: "MachineApplicable" })] }] });
    expect(found(c, ran(`${w}\n`, { code: 0 }), "crates/till/src/main.rs", "", at)[0]).toMatchObject({ warning: true, fix: { says: "remove the whole 'use' item", patches: [{ line: 1, col: 1, endLine: 2, endCol: 1, insert: "" }] } });
  });
  it("shows an error inside a macro of a package where the person wrote its name", () => {
    const e = row({ level: "error", message: "bad", code: null, spans: [span({ file_name: "/home/pat/.cargo/registry/src/x/lib.rs", expansion: { span: span({ line_start: 9 }) } })], children: [] });
    expect(found(c, ran(`${e}\n`), "crates/till/src/main.rs", "", at)).toMatchObject([{ path: "crates/till/src/main.rs", at: { line: 9 } }]);
  });
  it("says that a package is not there yet", () => {
    expect(readCheck(c, ran("", { code: 101, stderr: "error: failed to download `serde v1.0.1`\n\nCaused by: attempting to make an HTTP request, but --offline was specified\n" }), "x", "", at)).toMatchObject({ ok: false, line: "failed to download `serde v1.0.1`" });
  });
});

it("go vet: what does not compile is an error, the rest a warning", () => {
  const err = "# x/c\nvet: c/c.go:3:13: missing ',' in parameter list (and 1 more errors)\n# x\nmain.go:6:14: fmt.Printf format %d has arg \"é\" of wrong type string\n";
  expect(found(checker("go", { scope: "project" }), ran("", { stderr: err }), "main.go")).toMatchObject([{ path: "c/c.go", words: "Missing ',' in parameter list", warning: false, unit: "bytes" }, { path: "main.go", at: { line: 6, col: 14 }, warning: true }]);
});
it("ShellCheck: its repairs come along", () => {
  const out = JSON.stringify({ comments: [{ file: "-", line: 2, endLine: 2, column: 6, endColumn: 8, level: "info", code: 2086, message: "Double quote to prevent globbing and word splitting.", fix: { replacements: [{ line: 2, endLine: 2, column: 6, endColumn: 6, replacement: '"' }, { line: 2, endLine: 2, column: 8, endColumn: 8, replacement: '"' }] } }] });
  expect(found(checker("shellcheck", { live: true }), ran(out), "a.sh")).toMatchObject([{ code: "SC2086", warning: true, fix: { patches: [{ col: 6, insert: '"' }, { col: 8, insert: '"' }] } }]);
});
it("a run with nothing to say is an answer; one that broke off is not", () => {
  expect(found(checker("tsc"), ran("", { code: 0 }))).toEqual([]);
  expect(found(checker("go"), ran("", { code: 0 }))).toEqual([]);
  expect(readCheck(checker("ruff"), ran("", { code: 2, stderr: "ruff failed\n  Cause: Failed to parse /x/pyproject.toml\n" }), "a.py", "", FOLDER)).toMatchObject({ ok: false });
  expect(readCheck(checker("eslint"), ran("[{", { truncated: { stdout: true } }), "a.js", "", FOLDER)).toMatchObject({ ok: false });
});
it("a path as a program writes it, from the workspace folder", () => {
  const c = checker("tsc", { root: "web/app" });
  expect(inWorkspace(`${FOLDER}/web/app/a.ts`, c, `${FOLDER}/web/app`)).toBe("web/app/a.ts");
  expect(inWorkspace("../lib/b.ts", c, `${FOLDER}/web/app`)).toBe("web/lib/b.ts");
  expect(inWorkspace("node_modules/x/i.d.ts", c, `${FOLDER}/web/app`)).toBeNull();
  expect(inWorkspace("/usr/lib/x.ts", c, `${FOLDER}/web/app`)).toBeNull();
  expect(inWorkspace("C:\\shop\\a.ts", checker("tsc"), "C:\\shop")).toBe("a.ts");
});
