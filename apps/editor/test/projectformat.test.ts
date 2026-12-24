// Which formatter a project uses, what it is asked, and what its answer does to the text. The programs themselves run in
// tools/e2e/labs-projectformat.e2e.mjs; their words here are copied from real runs.
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { type Allowed, allParts, allowedFor, applied, editsFor, keepCaret, onlyMine, partsOf, read, readAllowed, troubleWords, withAllowed, withoutAllowed } from "../src/projectformat/model";
import { WORKSPACE } from "../src/paths";
import { argsFor, commandLine, editionOf, howToAdd, type Look, mayFormat, TOOL_NAME, toolFor, whyWords } from "../src/projectformat/tools";

const disk = (files: Record<string, string>): Look => ({
  names: async (folder) => [...new Set(Object.keys(files).filter((p) => !folder || p.startsWith(`${folder}/`)).map((p) => (folder ? p.slice(folder.length + 1) : p).split("/")[0] ?? ""))],
  read: async (path) => files[path] ?? null,
});
const pick = async (path: string, files: Record<string, string>) => { const c = await toolFor(path, disk({ ...files, [path]: "" })); return c && `${TOOL_NAME[c.tool]}, ${whyWords(c)}`; };
const pkg = (v: object) => JSON.stringify(v);

it("reads the formatter from the project's own files, the nearest folder first", async () => {
  expect(await pick("src/a.ts", { "package.json": pkg({ devDependencies: { prettier: "^3" } }) })).toBe("Prettier, from package.json");
  expect(await pick("src/a.ts", { "package.json": pkg({}) })).toBeNull();
  expect(await pick("src/a.ts", { "package.json": "{ not json" })).toBeNull();
  expect(await pick("a.css", { ".prettierrc": "" })).toBe("Prettier, from .prettierrc");
  expect(await pick("a.vue", { "prettier.config.mjs": "" })).toBe("Prettier, from prettier.config.mjs");
  expect(await pick("web/src/a.ts", { "biome.json": "{}", "web/package.json": pkg({ prettier: {} }) })).toBe("Prettier, from web/package.json");
  expect(await pick("web/src/a.ts", { "biome.json": "{}", "web/package.json": pkg({ name: "web" }) })).toBe("Biome, from biome.json");
  expect(await pick("a.toml", { ".prettierrc": "", "package.json": pkg({ devDependencies: { "prettier-plugin-toml": "2" } }) })).toBe("Prettier, from .prettierrc");
  expect(await pick("a.toml", { ".prettierrc": "" })).toBeNull();
  expect(await pick("node_modules/x/a.js", { ".prettierrc": "" })).toBeNull();
  expect(await pick("a.png", { ".prettierrc": "" })).toBeNull();
  expect(await pick("photo", { ".prettierrc": "" })).toBeNull();
});

it("settings say more than a list of packages, and the project's own format command settles two of them", async () => {
  const both = { "biome.json": "{}", ".prettierrc": "{}" };
  expect(await pick("a.ts", { "biome.json": "{}", "package.json": pkg({ devDependencies: { prettier: "3", "@biomejs/biome": "2" } }) })).toBe("Biome, from biome.json");
  expect(await pick("a.ts", { ...both, "package.json": pkg({ scripts: { format: "prettier --write ." } }) })).toBe("Prettier, from .prettierrc");
  expect(await pick("a.ts", { ...both, "package.json": pkg({ scripts: { format: "biome format --write" } }) })).toBe("Biome, from biome.json");
  expect(await pick("a.md", both)).toBe("Prettier, from .prettierrc"); // not one of Biome's
  expect(await pick("a.ts", { ...both, "biome.json": '{ "formatter": { "indentStyle": "space", "enabled": false } }' })).toBe("Prettier, from .prettierrc");
  expect(await pick("a.ts", { "biome.json": '{ "formatter": { "enabled": false } }' })).toBeNull();
  expect(await pick("a.ts", { "deno.json": "{}" })).toBe("deno fmt, from deno.json");
  expect(await pick("a.md", { "dprint.json": '{ "plugins": ["https://plugins.dprint.dev/markdown-0.17.8.wasm"] }' })).toBe("dprint, from dprint.json");
  expect(await pick("a.ts", { "dprint.json": '{ "plugins": ["https://plugins.dprint.dev/markdown-0.17.8.wasm"] }' })).toBeNull();
});

it("knows the other languages' own", async () => {
  expect(await pick("a.py", { "pyproject.toml": "[tool.ruff]\nline-length = 100\n[tool.black]\n" })).toBe("Black, from pyproject.toml");
  expect(await pick("a.py", { "pyproject.toml": "[tool.ruff.format]\nquote-style = 'single'\n[tool.black]\n" })).toBe("Ruff, from pyproject.toml");
  expect(await pick("a.py", { "ruff.toml": "line-length = 80\n" })).toBe("Ruff, from ruff.toml");
  expect(await pick("a.py", { "pyproject.toml": '[dependency-groups]\ndev = ["pytest", "black>=24"]\n' })).toBe("Black, from pyproject.toml");
  expect(await pick("a.py", { "pyproject.toml": '[project]\nname = "blackbird"\nkeywords = ["ruffled"]\n' })).toBeNull();
  expect(await pick("cmd/a.go", { "go.mod": "module x" })).toBe("gofmt, from go.mod");
  expect(await pick("cmd/a.go", {})).toBe("gofmt, Go's own");
  expect(await pick("cmd/a.go", { "go.mod": "module x", ".golangci.yml": "formatters:\n  enable:\n    - goimports\n" })).toBe("goimports, from .golangci.yml");
  expect(await pick("a.cpp", { ".clang-format": "" })).toBe("clang-format, from .clang-format");
  expect(await pick("a.sh", { ".editorconfig": "[*]\nindent_style = space\n" })).toBeNull();
  expect(await pick("a.sh", { ".editorconfig": "[*]\n[*.{sh,bash}]\nindent_size = 2\n" })).toBe("shfmt, from .editorconfig");
  expect(await pick("a.lua", { "stylua.toml": "" })).toBe("StyLua, from stylua.toml");
  expect(await pick("a.tf", {})).toBe("terraform fmt, Terraform's own");
  expect(await pick("a.tf", { ".terraform.lock.hcl": 'provider "registry.opentofu.org/x"' })).toBe("tofu fmt, from .terraform.lock.hcl");
  expect(mayFormat("a.py") && !mayFormat("a.zip")).toBe(true);
});

it("a Rust file gets its package's edition, or its workspace's", async () => {
  const at = (files: Record<string, string>) => editionOf("crates/a", disk(files));
  expect(await at({ "crates/a/Cargo.toml": '[package]\nname = "a"\nedition = "2018"\n' })).toBe("2018");
  expect(await at({ "crates/a/Cargo.toml": '[package]\nname = "a"\n[dependencies]\nx = { edition = "2024" }\n' })).toBe("2015");
  expect(await at({ "crates/a/Cargo.toml": "[package]\nedition.workspace = true\n", "Cargo.toml": '[workspace]\nmembers = []\n[workspace.package]\nedition = "2024"\n' })).toBe("2024");
  expect(await at({})).toBe("2021");
  expect(await toolFor("crates/a/src/x.rs", disk({ "crates/a/Cargo.toml": '[package]\nedition = "2021"\n', "crates/a/src/x.rs": "" }))).toEqual({ tool: "rustfmt", root: "crates/a", from: "crates/a/Cargo.toml", edition: "2021" });
});

it("hands a program its arguments one by one, and shows the line a person would type", async () => {
  const c = { tool: "prettier", root: "web", from: "web/package.json" } as const;
  expect(argsFor(c, "web/src/a b.ts")).toEqual(["--stdin-filepath", "src/a b.ts"]);
  expect(argsFor(c, "web/--plugin=x.ts")).toEqual(["--stdin-filepath", "./--plugin=x.ts"]); // a file's name is never an option
  expect(commandLine("node_modules/.bin/prettier", argsFor(c, "web/src/it's.ts"))).toBe("node_modules/.bin/prettier --stdin-filepath 'src/it'\\''s.ts'");
  expect(argsFor({ tool: "deno", root: "", from: "deno.json" }, "a.htm")).toEqual(["fmt", "--ext", "html", "-"]);
});

it("the manifest lets exactly these programs run, in the workspace folder only, and none of them is a shell", () => {
  const cap = manifest.capabilities.find((x) => x.id === "host.process");
  expect(cap).toMatchObject({ roots: [WORKSPACE], projectPrograms: true });
  expect([...(cap?.commands ?? [])].sort()).toEqual(Object.keys(TOOL_NAME).sort());
});

it("says how to add a missing one, in the project's own way", async () => {
  const how = async (path: string, files: Record<string, string>) => { const c = await toolFor(path, disk({ ...files, [path]: "" })); return c && howToAdd(c, "mac").line; };
  expect(await how("web/a.ts", { "pnpm-lock.yaml": "", "web/package.json": pkg({ devDependencies: { prettier: "3" } }) })).toBe("pnpm install");
  expect(await how("a.ts", { "yarn.lock": "", ".prettierrc": "" })).toBe("yarn add -D prettier");
  expect(await how("a.ts", { "biome.json": "{}" })).toBe("npm install --save-dev @biomejs/biome");
  expect(await how("a.py", { "uv.lock": "", "ruff.toml": "" })).toBe("uv add --dev ruff");
  expect(await how("a.go", {})).toBe("It comes with Go: install Go to use it.");
});

// ------------------------------------------------------------------ the change

const change = (now: string, next: string) => editsFor(now, allParts(now.split("\n"), next.split("\n")));

it("replaces only what differs, whatever the last line ends with", () => {
  const now = "const a=1;\nkeep();\nconst b  = 2;\nkeep();", next = "const a = 1;\nkeep();\nconst b = 2;\nkeep();\n";
  expect(applied(now, change(now, next))).toBe(next);
  expect(change(now, next).every((e) => e.to - e.from <= 2)).toBe(true);
  expect(change(now, now)).toEqual([]);
});

it("any text becomes any other through its edits", () => {
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const lines = ["", "a", "b", "  a", "}", "f(", "a b"];
  const text = () => Array.from({ length: rnd(9) }, () => lines[rnd(lines.length)]).join("\n");
  for (let i = 0; i < 3_000; i++) {
    const a = text(), b = text();
    expect(applied(a, change(a, b)), JSON.stringify([a, b])).toBe(b);
    expect(applied(a, editsFor(a, partsOf(a.split("\n"), b.split("\n"), i % 2 === 0))), JSON.stringify([a, b])).toBe(b);
  }
});

const mine = (before: string, now: string, next: string, byIndent = false) => applied(now, editsFor(now, onlyMine(partsOf(now.split("\n"), next.split("\n"), byIndent), before.split("\n"), now.split("\n"))));

it("only the lines I changed: the rest of an untidy file stays as it was", () => {
  const before = "let a=1\nlet b=2\nlet c=3\n", now = "let a=1\nlet b=20\nlet c=3\n", next = "let a = 1;\nlet b = 20;\nlet c = 3;\n";
  expect(mine(before, now, next)).toBe("let a=1\nlet b = 20;\nlet c=3\n");
  // A call the formatter opens up stays whole.
  expect(mine("f(a)\ng( x )\n", "f(a, b)\ng( x )\n", "f(\n  a,\n  b,\n);\ng(x);\n")).toBe("f(\n  a,\n  b,\n);\ng( x )\n");
  const far = (b: string) => `let a=1\n\nlet b=${b}\n\nlet c=3\n`;
  expect(mine(far("2"), far("20"), "let a = 1;\n\nlet b = 20;\n\nlet c = 3;\n")).toBe("let a=1\n\nlet b = 20;\n\nlet c=3\n");
  expect(mine(far("2"), far("2"), "let a = 1;\n\nlet b = 2;\n\nlet c = 3;\n")).toBe(far("2"));
});

it("never takes half of a change that only makes sense whole", () => {
  // Imports put in order: the line that goes and the line that comes are one part.
  const now = "import b\nimport k\nimport a\nx=1\n", next = "import a\nimport b\nimport k\nx=1\n";
  const parts = partsOf(now.split("\n"), next.split("\n"));
  expect(parts).toHaveLength(1);
  // In Python a block is laid out whole, also across its empty lines: half of it at another depth would not run.
  const py = "def f():\n  a=1\n\n  b=2\n\n\nx=1\n\ny=2\n", tidy = "def f():\n    a = 1\n\n    b = 2\n\n\nx = 1\n\ny = 2\n";
  const out = mine(py.replace("b=2", "b=0"), py, tidy, true);
  expect(out.startsWith("def f():\n    a = 1\n\n    b = 2\n")).toBe(true);
});

it("the caret stays with its word", () => {
  const at = (now: string, next: string) => { const i = now.indexOf("|"), text = now.replace("|", ""), edits = change(text, next), to = keepCaret(text, edits, i); return `${next.slice(0, to)}|${next.slice(to)}`; };
  expect(at("let a=1\nfoo( bar| )\n", "let a = 1;\nfoo(bar);\n")).toBe("let a = 1;\nfoo(bar|);\n");
  expect(at("f({a:1,b|:2})\n", "f({\n  a: 1,\n  b: 2,\n});\n")).toBe("f({\n  a: 1,\n  b|: 2,\n});\n");
  expect(at("if(a){\n|b()\n}\n", "if (a) {\n  b();\n}\n")).toBe("if (a) {\n  |b();\n}\n");
  expect(at("x=1\ny|", "x = 1\ny\n")).toBe("x = 1\ny|\n");
  expect(at("|x=1\n", "x = 1\n")).toBe("|x = 1\n");
});

// ------------------------------------------------------------------ what it said

const ran = (code: number, stdout: string, stderr = "", more = {}) => ({ code, stdout, stderr, timedOut: false, ...more });

it("a mistake in the file is said with its line, in the tool's words", () => {
  const says = (tool: Parameters<typeof read>[0], stderr: string, code = 1) => { const r = read(tool, "x", ran(code, "", stderr)); return r.ok ? "ok" : troubleWords(tool, "in.x", r.why); };
  expect(says("prettier", "[error] src/in.ts: SyntaxError: Expression expected. (2:11)\n[error]   1 | const a = 1;\n", 2)).toBe("Prettier can't read in.x: line 2, expression expected.");
  expect(says("biome", "/w/src/in.ts:2:11 parse ━━━━━\n\n  × Expected an expression, or an assignment but instead found '='.\n  \n    1 │ const a = 1;\n")).toBe("Biome can't read in.x: line 2, expected an expression, or an assignment but instead found '='.");
  expect(says("deno", "\u001b[0m\u001b[1m\u001b[31merror\u001b[0m: SyntaxError: Expression expected\n  |\n2 | const b = = 2;\n  |           ~\n    at file:///w/_stdin.ts:2:11\n")).toBe("deno fmt can't read in.x: line 2, expression expected.");
  expect(says("rustfmt", "error: expected expression, found `;`\n --> <stdin>:2:11\n  |\n")).toBe("rustfmt can't read in.x: line 2, expected expression, found `;`.");
  expect(says("gofmt", "<standard input>:2:9: expected ')', found '{'\n<standard input>:3:1: missing ','\n", 2)).toBe("gofmt can't read in.x: line 2, expected ')', found '{'.");
  expect(says("ruff", "error: Failed to parse src/in.py:1:7: Expected a parameter or the end of the parameter list\n", 2)).toBe("Ruff can't read in.x: line 1, expected a parameter or the end of the parameter list.");
  expect(says("black", "error: cannot format src/in.py: Cannot parse: 1:6\n    def f(:\n         ^\nParseError: bad input\n", 123)).toBe("Black can't read in.x: line 1.");
  expect(says("shfmt", "src/in.sh:1:7: `then` must be followed by a statement list\n")).toBe("shfmt can't read in.x: line 1, `then` must be followed by a statement list.");
  expect(says("stylua", "error: could not format from stdin: failed to format from stdin: error parsing: \n - unexpected token `=` (1:9 to 1:10), expected an expression\n", 2)).toBe("StyLua can't read in.x: line 1, unexpected token `=`.");
  expect(says("prettier", "[error] a.ts: Error: Cannot find package 'prettier-plugin-x' imported from /w/noop.js\n[error]   at load\n", 2)).toBe("Prettier stopped: Cannot find package 'prettier-plugin-x' imported from /w/noop.js.");
  expect(says("clang-format", "")).toBe("clang-format stopped without saying why.");
});

it("an answer that would lose the text is never taken", () => {
  expect(read("prettier", "a = 1", ran(0, ""))).toEqual({ ok: false, why: { kind: "empty" } });
  expect(read("prettier", " \n", ran(0, ""))).toEqual({ ok: true, text: "" });
  expect(read("prettier", "a = 1", ran(0, "a", "", { truncated: { stdout: true } }))).toEqual({ ok: false, why: { kind: "large" } });
  expect(read("prettier", "a = 1", { ...ran(0, "a"), code: null, timedOut: true })).toEqual({ ok: false, why: { kind: "slow" } });
  expect(read("prettier", "a", ran(0, "a;\r\nb;\r\n"))).toEqual({ ok: true, text: "a;\nb;\n" });
});

it("a yes is for one program in one folder, and nothing else that was stored counts as one", () => {
  const yes: Allowed = { folder: "/w", tool: "prettier", whose: "project", program: "node_modules/.bin/prettier", at: 1, onSave: true };
  const list = withAllowed([], yes);
  expect(allowedFor(list, yes)).toEqual(yes);
  for (const other of [{ folder: "/w2" }, { whose: "computer" as const }, { program: "../node_modules/.bin/prettier" }, { tool: "biome" as const }]) expect(allowedFor(list, { ...yes, ...other })).toBeUndefined();
  expect(withoutAllowed(list, yes)).toEqual([]);
  expect(readAllowed([yes, { ...yes, tool: "toString" }, { ...yes, folder: 3 }, null, { ...yes, onSave: "yes" }])).toEqual([yes, { folder: "/w", tool: "prettier", whose: "project", program: yes.program, at: 1 }]);
  expect(readAllowed("x")).toEqual([]);
  expect(withAllowed(list, { ...yes, onSave: undefined }).length).toBe(1);
});
