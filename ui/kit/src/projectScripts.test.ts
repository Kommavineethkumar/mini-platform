import { describe, expect, it } from "vitest";
import { foldersUp, nodeManagerOf, projectScripts, quoteWord, scriptsIn } from "./projectScripts";

const text = (o: unknown) => JSON.stringify(o, null, 2);
const folder = (texts: Record<string, string>, names: string[] = []) => ({ names: [...Object.keys(texts), ...names], texts });
const commands = (list: { command: string }[]) => list.map((s) => s.command);
const brief = (list: { name: string; line: number; about?: string }[]) => list.map((s) => [s.name, s.line, s.about]);

describe("package.json", () => {
  const PKG = '{\n  "name": "shop",\n  "scripts": {\n    "dev": "vite",\n    "test:unit": "vitest run",\n    "pretest:unit": "node gen.js"\n  }\n}\n';

  it("lists each script with its command, its line and what it runs", () => {
    expect(scriptsIn("package.json", PKG)).toEqual([
      { name: "dev", command: "npm run dev", file: "package.json", line: 4, about: "vite", does: "vite", below: true },
      { name: "test:unit", command: "npm run test:unit", file: "package.json", line: 5, about: "vitest run", does: "vitest run", below: true },
      { name: "pretest:unit", command: "npm run pretest:unit", file: "package.json", line: 6, about: "node gen.js", does: "node gen.js", hook: true, below: true },
    ]);
  });

  it("uses the project's own manager: the named one, else the lock file, else the one of the folder above, else npm", () => {
    const run = (names: string[], o: object = {}, up?: "yarn") => scriptsIn("package.json", text({ scripts: { a: "x" }, ...o }), { names, texts: {} }, { manager: up })[0]?.command;
    expect(run([])).toBe("npm run a");
    expect(run(["pnpm-lock.yaml"])).toBe("pnpm run a");
    expect(run(["yarn.lock"])).toBe("yarn run a");
    expect(run(["bun.lockb"])).toBe("bun run a");
    expect(run(["package-lock.json"], {}, "yarn")).toBe("npm run a");
    expect(run(["package-lock.json"], { packageManager: "pnpm@9.1.0+sha512.abc" })).toBe("pnpm run a");
    expect(run([], {}, "yarn")).toBe("yarn run a");
    expect(run([], { packageManager: "rm -rf /" })).toBe("npm run a");
    expect(nodeManagerOf(["README.md"])).toBeUndefined();
  });

  it("quotes an odd name and drops one that could do harm", () => {
    const names = ["build all", "it's", "a;rm -rf ~", "$(id)", "--force", "two\nlines", "bell\u0007", "abc\u202Etxt", "zero\u200Bwidth", "//note", " "];
    expect(commands(scriptsIn("package.json", text({ scripts: Object.fromEntries(names.map((n) => [n, "x"])) })))).toEqual([
      "npm run 'build all'", "npm run 'it'\\''s'", "npm run 'a;rm -rf ~'", "npm run '$(id)'",
    ]);
  });

  it("leaves out a name the shell in use can't take", () => {
    const pkg = text({ scripts: { "it's": "x", ok: "y" } });
    expect(commands(scriptsIn("package.json", pkg, undefined, { quote: (w) => (w.includes("'") ? null : w) }))).toEqual(["npm run ok"]);
  });

  it("reads one written on a single line, with escapes, a name used twice, and values that are not text", () => {
    expect(brief(scriptsIn("package.json", '{"a":[1,{"scripts":{"no":"x"}}],"scripts":{"b\\u0061":"one","n":3,"e":" ","ba":"two \\"quoted\\""}}'))).toEqual([["ba", 1, 'two "quoted"']]);
  });

  it.each(["", "{", '{"scripts": {"a": "b"', "[]", "null", '{"scripts": []}', '{"scripts": {"a" "b"}}', `${"[".repeat(5000)}`, "x".repeat(600 * 1024)])("finds nothing in a file that is not one", (src) => {
    expect(scriptsIn("package.json", src)).toEqual([]);
  });

  it("keeps what is said about a script to one short line of plain text", () => {
    const about = scriptsIn("package.json", text({ scripts: { a: `echo \u001b[31mred\n${"y".repeat(500)}` } }))[0]?.about ?? "";
    expect(about).toMatch(/^echo \[31mred y+…$/);
    expect(about).toHaveLength(200);
  });
});

describe("Makefile", () => {
  it("lists targets with their help, and none of the rest", () => {
    const src = [
      "CC := gcc", "FLAGS ::= -O2", "URL = http://example.com", "include common.mk", ".PHONY: build test dist/app.js \\", "  lint", ".DEFAULT_GOAL: build", "",
      "build: deps ## Build the app", "\t@echo a: b", "test:: build", "\tgo test", "%.o: %.c", "\tcc $<", "$(OUT): x", "main.o: main.c", "dist/app.js: src", "bin/tool: x",
      "debug: CFLAGS += -g", "debug: build", "ifeq ($(A),b:c)", "endif", "## Look for mistakes", "lint clean:", "\trm x", "define T", "hidden: x", "endef", "export PATH", "release: build # not help",
      "-n: x", "long: a \\", "  b c: d", "build: more",
    ].join("\n");
    expect(brief(scriptsIn("Makefile", src))).toEqual([
      ["build", 9, "Build the app"], ["test", 11, undefined], ["dist/app.js", 17, undefined], ["debug", 20, undefined],
      ["lint", 24, "Look for mistakes"], ["clean", 24, "Look for mistakes"], ["release", 30, undefined], ["long", 32, undefined],
    ]);
    expect(scriptsIn("Makefile", src)[0]).toMatchObject({ command: "make build", below: false });
  });

  it("takes the help above .PHONY, and reads the file make reads first", () => {
    expect(brief(scriptsIn("Makefile", "## Start it\n.PHONY: run\nrun:\n\tx\n"))).toEqual([["run", 3, "Start it"]]);
    expect(commands(projectScripts(folder({ Makefile: "a:\n", GNUmakefile: "b:\n" })))).toEqual(["make b"]);
  });
});

describe("what a script runs", () => {
  it("is known for make, just, Deno and Composer, in one line and without what keeps it quiet", () => {
    const does = (file: string, src: string) => Object.fromEntries(scriptsIn(file, src).map((s) => [s.name, s.does]));
    expect(does("Makefile", "a b: c\n\t@echo hi\n\n\t-rm -rf out \\\n\t  more\nput: ; ship it\nnone:\nX = 1\n")).toEqual({ a: "echo hi && rm -rf out more", b: "echo hi && rm -rf out more", put: "ship it", none: undefined });
    expect(does("justfile", "up:\n  @docker up\n\n  echo ok\nx := '1'\n  stray\n")).toEqual({ up: "docker up && echo ok" });
    expect(does("deno.json", '{"tasks":{"a":"x","b":{"description":"Say","command":"y"}}}')).toEqual({ a: "x", b: "y" });
    expect(does("composer.json", '{"scripts":{"all":["a","b"]}}')).toEqual({ all: "a, then b" });
  });
});

describe("justfile", () => {
  it("lists recipes, what each is for and what has to be typed", () => {
    const src = [
      "set shell := ['bash', '-c']", "alias b := build", "export A := 'x'", "mod tools", "# Build it", "build mode='a: b' *rest:", "  echo hi: there", "", "# Put it live", "@deploy target version='1' +hosts: build", "[private]", "secret:", "_helper:",
      '[doc("Say hello")]', "[group('x')]", "greet $name=env_var('A B') other=(\"a\" + 'b:c'):", "x := 'y'",
    ].join("\n");
    expect(scriptsIn("justfile", src)).toEqual([
      { name: "build", command: "just build", file: "justfile", line: 6, about: "Build it", does: "echo hi: there", below: true },
      { name: "deploy", command: "just deploy", file: "justfile", line: 10, about: "Put it live", needs: "target hosts", below: true },
      { name: "greet", command: "just greet", file: "justfile", line: 16, about: "Say hello", below: true },
    ]);
  });
});

describe("Rust", () => {
  it("offers run only where there is a program, by name when there are several", () => {
    const lib = '[package]\nname = "x"\n';
    expect(commands(projectScripts(folder({ "Cargo.toml": lib })))).toEqual(["cargo test", "cargo check", "cargo build", "cargo clippy"]);
    expect(commands(projectScripts(folder({ "Cargo.toml": lib }, ["src/main.rs"])))[0]).toBe("cargo run");
    const bins = projectScripts(folder({ "Cargo.toml": `${lib}\n[[bin]]\nname = "one" # first\npath = "a.rs"\n[[bin]]\nname = "two"\n` }, ["src/main.rs"]));
    expect(brief(bins).slice(0, 2)).toEqual([["run one", 5, "Start one"], ["run two", 8, "Start two"]]);
    expect(commands(bins)).toEqual(["cargo run --bin one", "cargo run --bin two", "cargo test", "cargo check", "cargo build", "cargo clippy"]);
    expect(projectScripts(folder({ "Cargo.toml": '[dependencies]\nx = "1"\n' }))).toEqual([]);
    expect(commands(projectScripts(folder({ "Cargo.toml": "[workspace]\nmembers = [\n  'a',\n]\n" })))).toEqual(["cargo test", "cargo check", "cargo build", "cargo clippy"]);
  });
  it("lists the project's own cargo commands", () => {
    expect(scriptsIn(".cargo/config.toml", '[build]\njobs = 2\n[alias]\nxtask = "run --package xtask --"\nb = ["build", "--release"]\n').map((s) => [s.command, s.about, s.line]))
      .toEqual([["cargo xtask", "cargo run --package xtask --", 4], ["cargo b", "cargo build --release", 5]]);
  });
});

describe("Python", () => {
  const py = (src: string, names: string[] = []) => commands(projectScripts(folder({ "pyproject.toml": src }, names)));
  it("lists a task runner's tasks, and a project's programs when its lock file says how to start them", () => {
    expect(py('[tool.poe.tasks]\ntest = "pytest"\nlint.cmd = "ruff"\nfmt = { cmd = "ruff format" }\n_hidden = "x"\n')).toEqual(["poe test", "poe fmt"]);
    expect(py('[tool.pdm.scripts]\nstart = "flask run"\n')).toEqual(["pdm run start"]);
    expect(py('[tool.hatch.envs.default.scripts]\ncov = [\n  "a",\n  "b"\n]\nx = "y"\n')).toEqual(["hatch run cov", "hatch run x"]);
    const scripts = '[project.scripts]\nshop = "shop.cli:main"\n';
    expect(py(scripts)).toEqual([]);
    expect(py(scripts, ["uv.lock"])).toEqual(["uv run shop"]);
    expect(py('[tool.poetry.scripts]\nshop = "shop:main"\n')).toEqual(["poetry run shop"]);
    expect(py("[tool.pytest.ini_options]\naddopts = '-q'\n", ["uv.lock"])).toEqual(["uv run pytest"]);
    expect(py("[tool.black]\nline-length = 100\n")).toEqual([]);
  });
  it("lists tox environments and nox sessions", () => {
    expect(commands(scriptsIn("tox.ini", "[tox]\nenvlist = py312\n[testenv]\n[testenv:lint]\n[testenv:py{311,312}]\n"))).toEqual(["tox", "tox -e lint"]);
    const nox = 'import nox\n\n@nox.session(python=["3.12"])\ndef tests(session):\n    """Run the tests."""\n\n@nox.session(\n    name="type-check",\n)\ndef types(session):\n    pass\n\n@nox.session(name=NAME)\ndef other(session): ...\n';
    expect(scriptsIn("noxfile.py", nox).map((s) => [s.command, s.line, s.about])).toEqual([["nox -s tests", 4, "Run the tests."], ["nox -s type-check", 7, undefined]]);
  });
});

describe("the others", () => {
  it("deno.json with comments, a last comma and tasks that describe themselves", () => {
    const src = '{\n  // how to\n  "tasks": {\n    "dev": "deno run main.ts", /* a\n    b */\n    "ship": { "description": "Put it live", "command": "x" },\n  },\n}\n';
    expect(scriptsIn("deno.json", src).map((s) => [s.command, s.line, s.about])).toEqual([["deno task dev", 4, "deno run main.ts"], ["deno task ship", 6, "Put it live"]]);
  });
  it("composer.json without the ones Composer runs by itself", () => {
    expect(scriptsIn("composer.json", text({ scripts: { "post-install-cmd": "x", test: ["phpunit", "@lint"], lint: "phpcs" }, "scripts-descriptions": { lint: "Check style" } })).map((s) => [s.command, s.about, s.below]))
      .toEqual([["composer run-script test", "phpunit, then @lint", false], ["composer run-script lint", "Check style", false]]);
  });
  it("go.mod: run only with a main.go", () => {
    expect(commands(projectScripts(folder({ "go.mod": "module x\n" })))).toEqual(["go test ./..."]);
    expect(commands(projectScripts(folder({ "go.mod": "module x\n" }, ["main.go"])))).toEqual(["go run .", "go test ./..."]);
  });
  it("Rakefile tasks that say what they do", () => {
    const src = 'desc "Run the tests"\ntask :test do\nend\ntask :quiet\ndesc "Ship"\ntask "ship-it" => [:test]\nnamespace :db do\n  desc "No"\n  task :migrate\nend\n';
    expect(commands(scriptsIn("Rakefile", "RSpec::Core::RakeTask.new(:spec)\nMinitest::TestTask.create\ntask :plain\n"))).toEqual(["rake spec", "rake test"]);
    expect(commands(projectScripts(folder({ Rakefile: src }, ["Gemfile"])))).toEqual(["bundle exec rake test", "bundle exec rake ship-it"]);
    expect(commands(projectScripts(folder({ Rakefile: src })))[0]).toBe("rake test");
  });
  it("several files in one folder come file by file, and an unknown file gives nothing", () => {
    expect(projectScripts(folder({ Makefile: "test:\n", "package.json": text({ scripts: { test: "x" } }), "README.md": "test:\n" })).map((s) => s.file)).toEqual(["package.json", "Makefile"]);
    expect(scriptsIn("README.md", "test:\n")).toEqual([]);
  });
});

it("goes up to the workspace folder", () => {
  expect(foldersUp("a/b/c")).toEqual(["a/b/c", "a/b", "a", ""]);
  expect(foldersUp("")).toEqual([""]);
});

it("quotes for a shell", () => {
  expect(quoteWord("a/b:c")).toBe("a/b:c");
  expect(quoteWord("=ls")).toBe("'=ls'");
  expect(quoteWord("a\tb")).toBeNull();
  expect(quoteWord("")).toBeNull();
});
