// How projects are set up (src/desk/setupNames.ts, setup.ts): what counts as setup, which projects show, what differs between two settings
// files in words, and what each cell says.
import { describe, expect, it } from "vitest";
import { parseProjectDesk } from "@mini/kit";
import { compareTexts, copiedWords, copySource, countWords, fewLines, holdsSettings, lackedFrom, lacksWords, type Listed, lineWords, LINES_MAX, readSettings, setupCells, setupRows } from "../src/desk/setup";
import { COLUMNS_MAX, isSetup, PROJECTS_MAX, setupProjects, shownColumns, swapColumn } from "../src/desk/setupNames";
import { WORKSPACE } from "../src/paths";

describe("what counts as setup", () => {
  it.each(["package.json", "tsconfig.json", "tsconfig.build.json", "tsconfig-base.json", "jsconfig.json", "biome.json", "biome.jsonc", ".eslintrc", ".eslintrc.cjs", ".eslintrc.json", "eslint.config.mjs", "eslint.config.ts",
    ".prettierrc", ".prettierrc.yaml", ".prettierrc.mjs", "prettier.config.js", ".editorconfig", ".gitignore", ".gitattributes", ".nvmrc", ".node-version", ".tool-versions", "vite.config.ts", "vitest.config.mts", "tailwind.config.js", "postcss.config.cjs",
    "pnpm-workspace.yaml", "turbo.json", "Cargo.toml", "rust-toolchain", "rust-toolchain.toml", "rustfmt.toml", ".rustfmt.toml", "clippy.toml", "pyproject.toml", "requirements.txt", "requirements-dev.txt", "ruff.toml", "go.mod", "Makefile", "justfile", "Dockerfile",
    "docker-compose.yml", "docker-compose.prod.yaml", "compose.yml", "compose.dev.yaml", ".dockerignore", ".vscode/settings.json", ".github/workflows/ci.yml", ".github/workflows/release.yaml"])("%s", (rel) => { expect(isSetup(rel)).toBe(true); });

  it.each([".env", ".env.local", ".env.example", ".envrc", ".npmrc", "sub/.npmrc", "id_rsa", "server.pem", "requirements.key", ".docker/compose.yml", ".github/workflows/.env.yml", "tokens/package.json", ".aws/Makefile"])("never %s, which may hold passwords or keys", (rel) => { expect(isSetup(rel)).toBe(false); });

  it.each(["README.md", "src/tsconfig.json", "packages/a/package.json", "package-lock.json", "tsconfig.json.bak", "mytsconfig.json", "vite.config.txt", "composer.yml", ".vscode/launch.json", ".github/dependabot.yml", ".github/workflows/a/b.yml", "PACKAGE.JSON", ""])("not %s", (rel) => { expect(isSetup(rel)).toBe(false); });
});

const word = (here: string | null, ...projects: [id: string, folder?: string][]) => parseProjectDesk({ workspace: "w", here, projects: projects.map(([id, folder]) => ({ id, name: id, color: "", ids: [], ...(folder === undefined ? {} : { folder }) })) });
describe("the projects side by side", () => {
  const ids = (list: { project: { id: string } }[]) => list.map((p) => p.project.id);
  const of = (w: ReturnType<typeof word>) => setupProjects(w, w?.here ?? null);
  it("the one the person is in first, then the others as they are; only those with a folder here, each folder once", () => {
    const list: [string, string?][] = [["shop", `${WORKSPACE}/shop`], ["bare"], ["home", "~/x"], ["all", WORKSPACE], ["trip", "trip"], ["trip2", "./trip"], ["keys", ".ssh"]];
    expect([ids(of(word(null, ...list))), ids(of(word("trip2", ...list))), ids(of(word("bare", ...list))), of(null)]).toEqual([["shop", "trip"], ["trip2", "shop"], ["shop", "trip"], []]);
  });
  it("four at once, and another one comes in for the last that may go", () => {
    const all = of(word(null, ...Array.from({ length: 20 }, (_, i): [string, string] => [`p${i}`, `p${i}`]))), four = shownColumns(all, null);
    expect([all.length, ids(four)]).toEqual([PROJECTS_MAX, ["p0", "p1", "p2", "p3"]]);
    expect(four).toHaveLength(COLUMNS_MAX);
    expect(swapColumn(four, "p7", ["p0", "p3"])).toEqual(["p0", "p1", "p3", "p7"]);
    expect([ids(shownColumns(all, ["p0", "gone", "p7"])), ids(shownColumns(all, ["p0", "gone"]))]).toEqual([["p0", "p7"], ["p0", "p1", "p2", "p3"]]);
  });
});

describe("reading settings", () => {
  it("with comments and a comma too many, and nothing of that inside a text", () => {
    expect(readSettings('\uFEFF// top\n{\n  /* a, */ "a": [1, 2, ], // b,\n  "url": "http://x/*,}*/", "q": "\\"//,]",\n  "c": { "d": true /* , */ , /* } */ },\n}\n')?.value).toEqual({ a: [1, 2], url: "http://x/*,}*/", q: '"//,]', c: { d: true } });
    expect(readSettings("null")).toEqual({ value: null });
  });
  it.each(["", "{", "{,}", "[1,,]", "{a: 1}", '{"a": 1} x', '{"a": "b\n"}', "/* open", "indent = 2"])("not %j", (text) => { expect(readSettings(text)).toBeUndefined(); });
  it("only where a file holds them", () => { expect(["a/tsconfig.json", "biome.jsonc", ".prettierrc", ".eslintrc", "Makefile", ".editorconfig", ".prettierrc.yaml"].filter(holdsSettings)).toEqual(["a/tsconfig.json", "biome.jsonc", ".prettierrc", ".eslintrc"]); });
});

const says = (rel: string, ours: unknown, theirs: unknown): string[] => {
  const text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v)), c = compareTexts(rel, text(ours), text(theirs));
  if (c.kind !== "differs") return [c.kind];
  if (!c.settings) return [countWords(c)];
  const few = fewLines(c.settings);
  return [countWords(c), ...few.lines.map((l) => lineWords(l, "Shop", "Trip")), ...(few.more ? [few.more] : [])];
};
describe("what differs, by key", () => {
  it("both values for a key both have, at any depth", () => {
    expect(says("package.json", { scripts: { test: "vitest", dev: "vite" }, dependencies: { react: "18.3.1" } }, { scripts: { test: "jest", dev: "vite" }, dependencies: { react: "19.0.0" } })).toEqual(["2 settings", "scripts.test: vitest · jest", "dependencies.react: 18.3.1 · 19.0.0"]);
    expect(says("tsconfig.json", { compilerOptions: { paths: { "@/*": ["src/*"] }, strict: true } }, { compilerOptions: { paths: { "@/*": ["app/*"] }, strict: false } })).toEqual(["2 settings", 'compilerOptions.paths.@/*: ["src/*"] · ["app/*"]', "compilerOptions.strict: true · false"]);
  });
  it("what only one has: one with its value, several counted by what they are", () => {
    expect(says("package.json", { scripts: { a: "1", b: "2", c: "3", d: "4" }, type: "module" }, { scripts: {}, dependencies: { zod: "3", vite: "6" } })).toEqual(["7 settings", "Only in Shop: 4 scripts: a, b, c and 1 more", "Only in Shop: type: module", "Only in Trip: 2 dependencies: zod and vite"]);
    expect(says("tsconfig.json", { compilerOptions: { a: 1, b: 2 } }, { compilerOptions: { paths: { x: 1, y: 2 } } })).toEqual(["4 settings", "Only in Shop: 2 compiler options: a and b", "Only in Trip: 2 settings in compilerOptions.paths: x and y"]);
    expect(says("tsconfig.json", {}, { compilerOptions: { strict: true }, files: [] })).toEqual(["2 settings", "Only in Trip: 2 settings: compilerOptions and files"]);
    expect(says("tsconfig.json", {}, { compilerOptions: { strict: true } })).toEqual(["1 setting", "Only in Trip: compilerOptions.strict: true"]);
    expect(says("biome.json", { linter: { rules: { a: 1, b: 2 } } }, { linter: { rules: {} } })).toEqual(["2 settings", "Only in Shop: 2 settings in linter.rules: a and b"]);
  });
  it("lists: short ones whole, long ones counted, and another order said as such", () => {
    const long = (n: number) => Array.from({ length: n }, (_, i) => `library-number-${i}`);
    expect(says("tsconfig.json", { lib: ["ES2022", "DOM"] }, { lib: ["ES2023"] })).toEqual(["1 setting", 'lib: ["ES2022", "DOM"] · ["ES2023"]']);
    expect(says("tsconfig.json", { lib: long(12) }, { lib: long(14) })).toEqual(["1 setting", "lib: 12 items · 14 items"]);
    expect(says("tsconfig.json", { lib: long(12) }, { lib: ["x", ...long(12).slice(1)] })).toEqual(["1 setting", "lib: 1 of 12 items not the same"]);
    expect(says("tsconfig.json", { lib: ["a", "b"] }, { lib: ["b", "a"] })).toEqual(["1 setting", "lib: the same 2 items in another order"]);
  });
  it("order of keys, spacing, comments and a last comma are no difference", () => {
    expect(says("tsconfig.json", '{ "a": 1, "b": { "c": [1], "d": 2 } }', '// ours\n{\n  "b": { "d": 2, /* x */ "c": [1,], },\n  "a": 1,\n}\n')).toEqual(["written"]);
    expect([says("tsconfig.json", '{"a":1}\n', '{"a":1}\r\n'), says("Makefile", "a:\n", "a:\n")]).toEqual([["same"], ["same"]]);
  });
  it("a value that would read like another says which it is, and a long one is cut after the place where they part", () => {
    expect(says("a.json", { on: "true", none: "" }, { on: true, none: null })).toEqual(["2 settings", 'on: "true" · true', 'none: "" · null']);
    const [, line = ""] = says("a.json", { cmd: `${"node ".repeat(30)}one` }, { cmd: `${"node ".repeat(30)}two` });
    expect(line).toMatch(/^cmd: ….*one · ….*two$/);
    expect(line.length).toBeLessThan(120);
  });
  it("a handful of lines, a package's own name and version after the rest", () => {
    const many = (v: string) => ({ name: v, version: v, dependencies: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`d${i}`, v])) });
    const all = says("package.json", many("1"), many("2"));
    expect([all.length, all[0], all[1], all[all.length - 1]]).toEqual([LINES_MAX + 1, "22 settings", "dependencies.d0: 1 · 2", "and 15 more differences"]);
    expect(says("package.json", { name: "shop", type: "module" }, { name: "trip", type: "commonjs" })).toEqual(["2 settings", "type: module · commonjs", "name: shop · trip"]);
  });
  it("one that can't be read as settings is told by its lines, + for ours", () => {
    expect(says("tsconfig.json", '{\n"a": 1,\n"b": 2\n}\n', '{\n"a": \n}\n')).toEqual(["+2 −1"]);
    expect(says(".prettierrc", "semi: false\nwidth: 80\n", "semi: false\n")).toEqual(["+1 −0"]);
    expect(says("deep.json", `${"[".repeat(5000)}1${"]".repeat(5000)}`, `${"[".repeat(5000)}2${"]".repeat(5000)}`)).toEqual(["+1 −1"]);
  });
  it("a name such as __proto__ is one like any other", () => { expect(says("a.json", '{"__proto__": 1}', '{"__proto__": 2, "toString": 1}')).toEqual(["2 settings", "__proto__: 1 · 2", "Only in Trip: toString: 1"]); });
});

describe("the cells", () => {
  const has = (...rels: string[]): Listed => new Map(rels.map((r) => [r, {}]));
  const kinds = (rel: string, listed: Listed[], base = 0) => setupCells(rel, listed, base, () => ({ kind: "same" })).map((c) => c.kind);
  it("say what each project has, held against the one compared with", () => {
    expect(kinds("a", [has("a"), has("a"), has()])).toEqual(["has", "same", "missing"]);
    expect(kinds("a", [has(), has("a"), has("a")])).toEqual(["missing", "has", "has"]);
    expect([kinds("a", [has("a"), has()]), kinds("a", [has(), has("a")])]).toEqual([["only", "missing"], ["missing", "only"]]);
  });
  it("say nothing of a folder that is not listed", () => { expect([kinds("a", [has("a"), "unread"]), kinds("a", [has("a"), null])]).toEqual([["has", "unknown"], ["has", "reading"]]); });
  it("in the order of the list, whichever has them", () => { expect(setupRows([has(".gitignore", "tsconfig.node.json"), "unread", null, has("package.json", "tsconfig.json", ".github/workflows/ci.yml")])).toEqual(["package.json", "tsconfig.json", "tsconfig.node.json", ".gitignore", ".github/workflows/ci.yml"]); });
  it("what can be copied: from the one compared with, else the first that has it; package.json never with others", () => {
    const listed = [has("a"), has("a", "b", "package.json"), has("b", "c")];
    expect([copySource("b", listed, 0, 0), copySource("b", listed, 0, 2), copySource("a", listed, 2, 0), copySource("x", listed, 0, 0)]).toEqual([1, 2, 0, -1]);
    expect([lackedFrom(listed, ["package.json", "a", "b", "c"], 0, 1), lackedFrom(listed, ["a"], 0, 0), lackedFrom(["unread", has("a")], ["a"], 0, 1)]).toEqual([["b"], [], []]);
  });
  it("in words", () => {
    expect([lacksWords(5, "Trip"), lacksWords(1, "this project")]).toEqual(["Copy the 5 files Trip lacks", "Copy the file this project lacks"]);
    expect(copiedWords({ done: ["a", "b"], there: [], failed: [] }, "Trip")).toBe("Copied 2 files to Trip.");
    expect(copiedWords({ done: [".vscode/settings.json"], there: ["x"], failed: [{ rel: "y", why: "It is too large." }] }, "Trip")).toBe("Copied settings.json to Trip. x was already there and stayed as it was. Could not copy y to Trip. It is too large.");
  });
});
