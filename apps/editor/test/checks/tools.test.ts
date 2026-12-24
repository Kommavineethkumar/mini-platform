import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHECK_NAME, checkArgs, checkCommand, checkersFor, howToAddCheck, looseJson, mayCheck } from "../../src/checks/tools";
import type { Look } from "../../src/projectformat/tools";

/** A project from its files; folders are the ones their names are in. */
const disk = (files: Record<string, string>): Look => ({
  names: async (dir) => [...new Set(Object.keys(files).filter((f) => !dir || f.startsWith(`${dir}/`)).map((f) => (dir ? f.slice(dir.length + 1) : f).split("/")[0] ?? ""))],
  read: async (path) => files[path] ?? null,
});
const tools = async (path: string, files: Record<string, string>) => (await checkersFor(path, disk({ [path]: "", ...files }))).map((c) => `${c.tool}@${c.root || "."}${c.config ? `:${c.config}` : ""}`);

it("every program is on the manifest's list, and may be a project's own", () => {
  const caps = (JSON.parse(readFileSync(new URL("../../manifest.json", import.meta.url), "utf8")) as { capabilities: { id: string; commands?: string[]; projectPrograms?: boolean }[] }).capabilities;
  const process = caps.find((c) => c.id === "host.process");
  expect(process?.commands).toEqual(expect.arrayContaining(Object.keys(CHECK_NAME)));
  expect(process?.projectPrograms).toBe(true);
});
it("reads settings with comments, commas at the end and addresses in them", () => {
  expect(looseJson('{ // here\n "a": "https://x.dev/*b*/", /* c */ "b": [1, 2,], }')).toEqual({ a: "https://x.dev/*b*/", b: [1, 2] });
  expect(looseJson("[1]")).toBeNull(); expect(looseJson("{")).toBeNull();
});

describe("what a web project uses", () => {
  it("TypeScript, ESLint and Biome, each from where its own settings are", async () => {
    expect(await tools("packages/a/src/x.ts", { "packages/a/tsconfig.json": "{}", "eslint.config.mjs": "", "biome.json": "{}" })).toEqual(["tsc@packages/a:tsconfig.json", "eslint@.", "biome@."]);
  });
  it("nothing for a project that names none, installed packages, or a kind of file none is for", async () => {
    expect(await tools("a.ts", { "package.json": "{}" })).toEqual([]);
    expect(await tools("node_modules/x/a.ts", { "tsconfig.json": "{}" })).toEqual([]);
    expect(mayCheck("notes.md")).toBe(false);
  });
  it("plain JavaScript is checked for types only where the project asks for it", async () => {
    expect(await tools("a.js", { "tsconfig.json": "{}" })).toEqual([]);
    expect(await tools("a.js", { "jsconfig.json": '{ "compilerOptions": { "checkJs": true } }' })).toEqual(["tsc@.:jsconfig.json"]);
  });
  it("a project in two halves is checked in the half the file is in", async () => {
    const files = { "tsconfig.json": '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }] }', "tsconfig.app.json": '{ "include": ["src"] }', "tsconfig.node.json": '{ "include": ["vite.config.ts"] }' };
    expect(await tools("src/a.ts", files)).toEqual(["tsc@.:tsconfig.app.json"]);
    expect(await tools("vite.config.ts", files)).toEqual(["tsc@.:tsconfig.node.json"]);
  });
  it("the settings its own typecheck command names", async () => {
    expect(await tools("src/a.ts", { "tsconfig.json": "{}", "tsconfig.check.json": "{}", "package.json": '{ "scripts": { "typecheck": "tsc -p tsconfig.check.json --noEmit" } }' })).toEqual(["tsc@.:tsconfig.check.json"]);
  });
  it("Vue's own checker where the project has it", async () => {
    const files = { "tsconfig.json": "{}", "package.json": '{ "devDependencies": { "vue-tsc": "2" } }' };
    expect(await tools("App.vue", files)).toEqual(["vue-tsc@.:tsconfig.json"]);
    expect(await tools("App.vue", { "tsconfig.json": "{}" })).toEqual([]);
  });
  it("what TypeScript keeps for next time goes under node_modules, or nowhere", async () => {
    const [with_] = await checkersFor("web/a.ts", disk({ "web/a.ts": "", "web/tsconfig.json": "{}", "node_modules/x/i.js": "" })), [without] = await checkersFor("a.ts", disk({ "a.ts": "", "tsconfig.json": "{}" }));
    expect(with_?.cache).toBe("../node_modules/.cache/mini-editor/web_tsconfig.tsbuildinfo");
    expect(without?.cache).toBeUndefined();
    expect(with_ && checkCommand(with_, "web/a.ts")).toEqual(["-p", "tsconfig.json", "--noEmit", "--pretty", "false"]);
    expect(with_ && checkArgs(with_, "web/a.ts")).toContain("--incremental");
  });
  it("older ESLint settings add up from the top; a Biome that does not lint is left out; Deno checks by itself", async () => {
    expect(await tools("web/src/a.ts", { "web/src/.eslintrc.json": "{}", "web/.eslintrc.js": "" })).toEqual(["eslint@web"]);
    expect(await tools("a.ts", { "biome.jsonc": '{ "linter": { "enabled": false } }' })).toEqual([]);
    expect(await tools("a.ts", { "deno.json": "{}", "tsconfig.json": "{}" })).toEqual([]);
  });
});
describe("other languages", () => {
  it("Python: only what is configured, with the project's own environment", async () => {
    const files = { "pyproject.toml": "[tool.ruff.lint]\nselect = [\"E\"]\n[tool.mypy]\nstrict = true\n", ".venv/bin/python": "", "app/pyrightconfig.json": "{}" };
    expect(await tools("app/a.py", files)).toEqual(["pyright@app", "mypy@.", "ruff@."]);
    const all = await checkersFor("app/a.py", disk({ "app/a.py": "", ...files }));
    expect(all.map((c) => c.python)).toEqual(["../.venv/bin/python", ".venv/bin/python", undefined]);
    expect(all.map((c) => checkArgs(c, "app/a.py").at(-1))).toEqual(["a.py", "app/a.py", "-"]);
  });
  it("Rust from the package a file is in, Go from its module, a shell script by itself", async () => {
    expect(await tools("crates/till/src/a.rs", { "Cargo.toml": "[workspace]\n", "crates/till/Cargo.toml": "[package]\nname = \"till\"\n" })).toEqual(["cargo@crates/till"]);
    expect(await tools("cmd/a.go", { "go.mod": "module x" })).toEqual(["go@."]);
    expect(await tools("bin/a.bash", {})).toEqual(["shellcheck@bin"]);
  });
});
it("a name that begins with a dash is a file", async () => {
  const [c] = await checkersFor("-a.ts", disk({ "-a.ts": "", "eslint.config.js": "" }));
  expect(c && checkArgs(c, "-a.ts").at(-1)).toBe("./-a.ts");
});
it("one line adds a missing one, with the project's package manager", async () => {
  const [ts, lint] = await checkersFor("a.ts", disk({ "a.ts": "", "tsconfig.json": "{}", "eslint.config.js": "", "pnpm-lock.yaml": "", "package.json": '{ "devDependencies": { "typescript": "6" } }' }));
  expect([ts, lint].map((c) => c && howToAddCheck(c, "linux").line)).toEqual(["pnpm install", "pnpm add -D eslint"]);
});
