import { describe, expect, it } from "vitest";
import { findProjectCommands, type ProjectReader, readPackageJson, shellQuote } from "../src/projectCommands";

/** A project held as `{path: text}`; a path that ends in "/" is a folder. */
const project = (files: Record<string, string>): ProjectReader => ({
  names: async (folder) => {
    const at = folder ? `${folder}/` : "", out = new Set<string>();
    for (const p of Object.keys(files)) if (p.startsWith(at) && p !== at) out.add(p.slice(at.length).split("/")[0] ?? "");
    return out.size || !folder ? [...out] : null;
  },
  read: async (path) => files[path] ?? null,
});
const find = async (files: Record<string, string>, file?: string, windows = false) => (await findProjectCommands(project(files), { file, windows })).map((c) => `${c.folder ? `${c.folder}: ` : ""}${c.name} = ${c.command}`);
const pkg = (scripts: Record<string, string>, more: object = {}) => JSON.stringify({ scripts, ...more });

describe("package.json", () => {
  it("lists the scripts with npm when nothing says otherwise, tests first, hooks left out", async () => {
    expect(await find({ "package.json": pkg({ zip: "zip -r a", build: "tsc", pretest: "x", test: "node --test", postinstall: "y" }) }))
      .toEqual(["test = npm run test", "build = npm run build", "zip = npm run zip", "postinstall = npm run postinstall"]);
  });
  it("uses the lockfile's program, also the one at the top for a package below it", async () => {
    const files = { "pnpm-lock.yaml": "", "package.json": pkg({ lint: "eslint ." }), "packages/web/package.json": pkg({ test: "vitest" }), "packages/web/src/a.ts": "" };
    expect(await find(files, "packages/web/src/a.ts")).toEqual(["packages/web: test = pnpm run test", "packages/web: a.ts = node src/a.ts", "lint = pnpm run lint"]);
    expect(await find({ "yarn.lock": "", "package.json": pkg({ test: "a", dev: "b" }) })).toEqual(["test = yarn run test", "dev = yarn run dev"]);
    expect(await find({ "bun.lockb": "", "package.json": pkg({ test: "a" }) })).toEqual(["test = bun run test"]);
  });
  it("believes packageManager without a lockfile", async () => {
    expect(await find({ "package.json": pkg({ test: "a" }, { packageManager: "pnpm@9.1.0" }) })).toEqual(["test = pnpm run test"]);
  });
  it("says what the script itself runs", async () => {
    expect((await findProjectCommands(project({ "package.json": pkg({ test: "node check.mjs" }) })))[0]).toMatchObject({ kind: "script", does: "node check.mjs", id: "\nnpm run test", file: "package.json" });
  });
  it("quotes an odd name so it stays one word, and leaves out what no line can hold", async () => {
    expect(await find({ "package.json": pkg({ "a; rm -rf ~": "x", "say $(whoami)": "x", "it's": "x", "two\nlines": "x", "--flag": "x" }) }))
      .toEqual(["a; rm -rf ~ = npm run 'a; rm -rf ~'", "say $(whoami) = npm run 'say $(whoami)'", "it's = npm run 'it'\\''s'"]);
  });
  it("reads past a broken or odd file", async () => {
    for (const text of ["{", "[]", "null", '{"scripts": []}', '{"scripts": {"test": 3}}', '{"scripts": {"test": " "}}']) expect(await find({ "package.json": text })).toEqual([]);
    expect(await find({ "package.json": `\ufeff${pkg({ test: "a" })}` })).toEqual(["test = npm run test"]);
    expect([...(readPackageJson(`\ufeff${pkg({}, { dependencies: { a: "1" }, devDependencies: { b: "1" } })}`)?.deps ?? [])]).toEqual(["a", "b"]);
    expect(readPackageJson("{")).toBeNull();
  });
});

describe("the file in front", () => {
  it("runs it from its package", async () => {
    expect(await find({ "check.mjs": "" }, "check.mjs")).toEqual(["check.mjs = node check.mjs"]);
    expect(await find({ "tools/my check.mjs": "", "package.json": "{}" }, "tools/my check.mjs")).toEqual(["my check.mjs = node 'tools/my check.mjs'"]);
    expect(await find({ "tools/my check.mjs": "" }, "tools/my check.mjs", true)).toEqual(['my check.mjs = node "tools/my check.mjs"']);
  });
  it("runs a test with the project's own runner", async () => {
    const t = "src/a.test.ts";
    expect(await find({ [t]: "", "package.json": pkg({}, { devDependencies: { vitest: "3" } }) }, t)).toEqual([`a.test.ts (tests) = npx vitest run ${t}`]);
    expect(await find({ [t]: "", "pnpm-lock.yaml": "", "package.json": pkg({}, { devDependencies: { jest: "29" } }) }, t)).toEqual([`a.test.ts (tests) = pnpm exec jest ${t}`]);
    expect(await find({ "a.test.mjs": "" }, "a.test.mjs")).toEqual(["a.test.mjs (tests) = node --test a.test.mjs"]);
  });
  it("knows the other languages, and nothing for a file with no plain command", async () => {
    expect(await find({ "a.py": "" }, "a.py")).toEqual(["a.py = python3 a.py"]);
    expect(await find({ "a.rb": "" }, "a.rb")).toEqual(["a.rb = ruby a.rb"]);
    expect(await find({ "bin/up.sh": "" }, "bin/up.sh")).toEqual(["up.sh = bash bin/up.sh"]);
    expect(await find({ "main.go": "" }, "main.go")).toEqual(["main.go = go run main.go"]);
    expect(await find({ "a.ts": "", "package.json": pkg({}, { devDependencies: { tsx: "4" } }) }, "a.ts")).toEqual(["a.ts = npx tsx a.ts"]);
    for (const f of ["a.css", "a.md", "Dockerfile", "a_test.go", "view.tsx"]) expect(await find({ [f]: "" }, f)).toEqual([]);
  });
});

describe("other projects", () => {
  it("reads a Makefile's targets, not its variables, patterns, files or recipes, and what each one runs", async () => {
    const got = await findProjectCommands(project({ Makefile: ".PHONY: test site.zip \\\n  deploy\nCC := gcc\nURL = http://x\nall: build\nbuild test: a.o\n\tcc -o x: y\n%.o: %.c\nout/app: x\nmain.o: x\nsite.zip: x\ndeploy::\nexport A: b\n$(X): y\n" }));
    expect(got.map((c) => c.name)).toEqual(["all", "build", "test", "site.zip", "deploy"]);
    expect(got.find((c) => c.name === "build")?.does).toBe("cc -o x: y");
  });
  it("Cargo, Go and Make", async () => {
    expect(await find({ "Cargo.toml": '[package]\nname = "x"', "src/main.rs": "" })).toEqual(["test = cargo test", "check = cargo check", "build = cargo build", "run = cargo run", "clippy = cargo clippy"]);
    expect(await find({ "Cargo.toml": "[workspace]" })).toEqual(["test = cargo test", "check = cargo check", "build = cargo build", "clippy = cargo clippy"]);
    expect(await find({ "go.mod": "", "main.go": "" })).toContain("run = go run .");
    expect(await find({ Makefile: "test:\n\ttrue\n" })).toEqual(["test = make test"]);
  });
  it("Python, with the environment beside it", async () => {
    expect(await find({ "pyproject.toml": "[tool.pytest.ini_options]\n[tool.ruff]\n" })).toEqual(["pytest = python3 -m pytest", "ruff = ruff check ."]);
    expect(await find({ "requirements.txt": "pytest==8\n", ".venv/": "" })).toEqual(["pytest = .venv/bin/python -m pytest"]);
    expect(await find({ "pyproject.toml": 'dependencies = ["pytest"]', "uv.lock": "" })).toEqual(["pytest = uv run python -m pytest"]);
    expect(await find({ "setup.py": "", "tests/test_a.py": "" }, "tests/test_a.py")).toEqual(["test_a.py (tests) = python3 -m pytest tests/test_a.py", "unittest = python3 -m unittest"]);
  });
  it("Gradle, Maven and Composer", async () => {
    expect(await find({ gradlew: "" })).toEqual(["test = ./gradlew test", "build = ./gradlew build"]);
    expect(await find({ "pom.xml": "", mvnw: "" })).toEqual(["test = ./mvnw test", "package = ./mvnw package"]);
    expect(await find({ "composer.json": pkg({ test: "phpunit", all: "x" }) })).toEqual(["test = composer run-script test", "all = composer run-script all"]);
  });
  it("what the kit reads too: Deno, just, tox and tasks in pyproject.toml, and which recipe needs a word typed after it", async () => {
    expect(await find({ "deno.json": '{"tasks": {"dev": "deno run a.ts"}}' })).toEqual(["dev = deno task dev", "test = deno test"]);
    expect((await findProjectCommands(project({ justfile: "build:\n  true\ndeploy where:\n  true\n" }))).map((c) => [c.command, c.needs])).toEqual([["just build", undefined], ["just deploy", "where"]]);
    expect(await find({ "tox.ini": "[tox]\n[testenv:py312]\n" })).toEqual(["tox = tox", "py312 = tox -e py312"]);
    expect(await find({ "pyproject.toml": '[tool.poe.tasks]\nlint = "ruff check"\n', "uv.lock": "" })).toEqual(["lint = uv run poe lint"]);
  });
  it("an empty project, one that cannot be read, and a very deep file", async () => {
    expect(await find({})).toEqual([]);
    expect(await findProjectCommands({ names: async () => { throw new Error("no"); }, read: async () => null }, { file: "a.js" })).toEqual([]);
    let listed = 0;
    const deep = `${"d/".repeat(60)}a.js`, io = project({ [deep]: "", "package.json": pkg({ test: "x" }) });
    const got = await findProjectCommands({ ...io, names: (f) => { listed++; return io.names(f); } }, { file: deep });
    expect(listed).toBeLessThanOrEqual(12);
    expect(got.map((c) => c.name)).toEqual(["test", "a.js"]);
  });
});

it("shellQuote", () => {
  expect(shellQuote("a/b-c.js")).toBe("a/b-c.js");
  expect(shellQuote("")).toBeNull();
  expect([shellQuote("a%b"), shellQuote("a%b", true), shellQuote("-rf")]).toEqual(["a%b", null, null]);
  expect(shellQuote('a "b"', true)).toBeNull();
});
