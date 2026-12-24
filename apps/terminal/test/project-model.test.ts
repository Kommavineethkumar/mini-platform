// Labs, Your project's commands: the order of the list, the line each command becomes, what is kept, where the project is, and the
// rules for running a command again when a file changes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findProjectCommands } from "../src/projectCommands";
import { closedBy, commandsOf, lookAt } from "../src/project/look";
import { groups, idOf, inOrder, lastWords, lineFor, mayBeProjects, NOTHING, pin, type ProjectCommand, ran, readMemory, rowsFor, wayTo, whichRan, withArgs } from "../src/project/model";
import { changed, chooseFolders, ends, ignoring, LOOP_MAX, START, starts, type Turn, watchWords, whyNotWatch } from "../src/project/watch";
import { type WatchFiles, watchProject } from "../src/project/watcher";
import { SETTLE_MS, Watching, type WatchingDeps } from "../src/project/watching";
import { ago, took } from "../src/project/words";

const cmd = (command: string, folder = "", kind: ProjectCommand["kind"] = "script", name = command.split(" ").pop() ?? "", more: Partial<ProjectCommand> = {}): ProjectCommand => ({ id: `${folder}\n${command}`, name, command, folder, kind, ...more });
const TEST = cmd("npm test"), BUILD = cmd("npm run build"), SLOW = cmd("npm run test:slow"), DOCS = cmd("make docs", "", "make"), UI = cmd("npm test", "packages/ui");
const ALL = [TEST, BUILD, SLOW, DOCS, UI];
const NOW = 1_700_000_000_000, MIN = 60_000;

describe("what is kept", () => {
  it("counts a command's runs and how the last one went, newest first", () => {
    let m = ran(NOTHING, TEST, { at: 1, exit: 1, ms: 12_000 });
    m = ran(m, BUILD, { at: 2, exit: 0, ms: 5 });
    m = ran(m, TEST, { at: 3, exit: 0, ms: 9 });
    expect(m.runs).toEqual([{ command: "npm test", folder: "", kind: "script", count: 2, at: 3, exit: 0, ms: 9 }, { command: "npm run build", folder: "", kind: "script", count: 1, at: 2, exit: 0, ms: 5 }]);
    expect(readMemory(JSON.parse(JSON.stringify(m)))).toEqual(m);
  });
  it("reads anything odd as nothing", () => {
    expect(readMemory(undefined)).toEqual(NOTHING);
    expect(readMemory({ runs: [{ command: "a\nb", folder: "", kind: "script", at: 1 }, { command: "a", folder: "", kind: "nope", at: 1 }, 3, { command: "a", folder: "", kind: "make", at: "x" }], pins: [1, "x"] })).toEqual({ runs: [], pins: ["x"] });
  });
  it("holds three on buttons, and says which one made room", () => {
    let m = NOTHING;
    for (const c of [TEST, BUILD, SLOW]) m = pin(m, c.id).memory;
    const r = pin(m, DOCS.id);
    expect(r.let).toBe(TEST.id);
    expect(r.memory.pins).toEqual([BUILD, SLOW, DOCS].map((c) => c.id));
    expect(pin(r.memory, SLOW.id).memory.pins).toEqual([BUILD.id, DOCS.id]);
  });
});

describe("the list", () => {
  it("puts the last one first, then what is used most and lately, then the project's own order", () => {
    let m = NOTHING;
    for (let i = 0; i < 5; i++) m = ran(m, BUILD, { at: NOW - 50 * MIN + i, exit: 0, ms: 1 });
    m = ran(m, SLOW, { at: NOW - 40 * MIN, exit: 0, ms: 1 });
    m = ran(m, DOCS, { at: NOW - MIN, exit: 0, ms: 1 });
    expect(inOrder(ALL, m, NOW)).toEqual([DOCS, BUILD, SLOW, TEST, UI]);
  });
  it("takes the words after a name as the command's own, and still finds by any word", () => {
    expect(rowsFor(ALL, "test price")).toEqual([{ c: TEST, args: "price" }, { c: UI, args: "price" }]);
    expect(rowsFor(ALL, "test").map((r) => r.c)).toEqual([TEST, UI, SLOW]);
    expect(rowsFor(ALL, "ui test").map((r) => r.c)).toEqual([UI]);
    expect(rowsFor(ALL, "test:slow --x y")[0]).toEqual({ c: SLOW, args: "--x y" });
    expect(rowsFor(ALL, "test a\u0007b")).toEqual([]);
    expect(rowsFor(ALL, "zzz")).toEqual([]);
  });
  it("hands words on the way each program wants them", () => {
    expect(withArgs(TEST, "price")).toBe("npm test -- price");
    expect(withArgs(TEST, "-- price")).toBe("npm test -- price");
    expect(withArgs(cmd("pnpm test"), "price")).toBe("pnpm test price");
    expect(withArgs(cmd("yarn run dev"), "--host")).toBe("yarn run dev --host");
    expect(withArgs(cmd("cargo test", "", "cargo"), "price")).toBe("cargo test price");
    expect(withArgs(cmd("cargo run", "", "cargo"), "a.txt")).toBe("cargo run -- a.txt");
    expect(withArgs(cmd("composer run test", "", "php"), "x")).toBe("composer run test -- x");
    expect(withArgs(cmd("task build", "", "task"), "x")).toBe("task build -- x");
    expect(withArgs(cmd("just tag", "", "just"), "1.2")).toBe("just tag 1.2");
  });
});

describe("the line", () => {
  it("is the command itself in its own folder, and below it where the program looks up", () => {
    expect(lineFor(TEST, "", "", ALL, "unix")).toBe("npm test");
    expect(lineFor(TEST, "", "src/deep", ALL, "unix")).toBe("npm test");
    expect(lineFor(TEST, "", "packages/ui/src", ALL, "unix")).toBe("(cd ../../.. && npm test)"); // npm would find the nearer package
    expect(lineFor(UI, "", "packages/ui/src", ALL, "unix")).toBe("npm test");
  });
  it("goes there and leaves the shell where it is", () => {
    expect(lineFor(DOCS, "", "src", ALL, "unix")).toBe("(cd .. && make docs)");
    expect(lineFor(UI, "a b", "", ALL, "unix")).toBe("(cd packages/ui && npm test -- a b)");
    expect(lineFor(cmd("npm test", "my app"), "", "", ALL, "unix")).toBe("(cd 'my app' && npm test)");
    expect(lineFor(UI, "", "", ALL, "powershell")).toBe("Push-Location packages/ui; npm test; Pop-Location");
    expect(lineFor(UI, "", "", ALL, "cmd")).toBe("pushd packages/ui && npm test & popd");
    expect(lineFor(UI, "", "", ALL, "fish")).toBe("sh -c 'cd packages/ui && npm test'"); // fish reads ( ) another way
    expect(whichRan("sh -c 'cd packages/ui && npm test -- x'", "", ALL, "fish")).toBe(UI);
    expect(wayTo("a/b", "a/c/d")).toBe("../c/d");
    expect(wayTo("", "")).toBe(".");
  });
  it("is known again when it ran, typed or picked, with or without words after it", () => {
    expect(whichRan("npm test", "", ALL, "unix")).toBe(TEST);
    expect(whichRan("npm test -- price", "src", ALL, "unix")).toBe(TEST);
    expect(whichRan("npm run test:slow", "", ALL, "unix")).toBe(SLOW);
    expect(whichRan("(cd packages/ui && npm test -- a)", "", ALL, "unix")).toBe(UI);
    expect(whichRan("npm testing", "", ALL, "unix")).toBeNull();
    expect(whichRan("git status", "", ALL, "unix")).toBeNull();
    for (const l of ["npm test", "(cd x && make y)", "./gradlew test", "cargo test", ".venv/bin/python -m pytest"]) expect(mayBeProjects(l), l).toBe(true);
    for (const l of ["ls", "git push", null]) expect(mayBeProjects(l)).toBe(false);
  });
  it("says how it went", () => {
    const k = { command: "npm test", folder: "", kind: "script" as const, count: 1, at: NOW - 5 * MIN, exit: 1, ms: 12_000 };
    expect(lastWords(k, NOW)).toEqual({ text: "Failed 5 min ago, 12 s", how: "danger" });
    expect(lastWords({ ...k, exit: 0, ms: 1_840 }, NOW - 5 * MIN).text).toBe("Passed just now, 1.8 s");
    expect(lastWords({ ...k, exit: 130, ms: null }, NOW).text).toBe("Stopped 5 min ago");
    expect([took(20), took(9_960), took(59_700), took(125_000), took(3_900_000)]).toEqual(["0.1 s", "10 s", "1 min", "2 min 5 s", "1 h 5 min"]);
    expect([ago(3 * 3_600_000), ago(30 * 3_600_000), ago(80 * 3_600_000)]).toEqual(["3 h ago", "yesterday", "3 days ago"]);
  });
  it("knows a script by the short way people type it", () => {
    const test = cmd("npm run test"), dev = cmd("yarn run dev"), build = cmd("npm run build", "packages/ui"), all = [test, dev, build];
    expect(whichRan("npm test -- price", "", all, "unix")).toBe(test);
    expect(whichRan("yarn dev", "", all, "unix")).toBe(dev);
    expect(whichRan("npm build", "packages/ui", all, "unix")).toBeNull(); // npm has no such short form
  });
  it("lists what ran lately first, then file by file, named only when there is more than one", () => {
    const row = (c: ProjectCommand) => ({ c, args: "" }), a = cmd("npm run a", "", "script", "a", { file: "package.json" }), b = cmd("make b", "", "make", "b", { file: "Makefile" }), c = cmd("npm run c", "web", "script", "c", { file: "package.json" });
    const where = (f: string) => f || "shop";
    expect(groups([a].map(row), () => false, where)).toEqual([{ title: "", files: true, rows: [row(a)] }]);
    expect(groups([a, b].map(row), () => false, where).map((g) => g.title)).toEqual(["package.json", "Makefile"]);
    expect(groups([b, a, c].map(row), (x) => x === b, where).map((g) => [g.title, g.rows.length])).toEqual([["Run lately", 1], ["package.json in shop", 1], ["package.json in web", 1]]);
  });
  it("keeps the id of the project's own commands", () => { expect(idOf(UI)).toBe(UI.id); });
});

// ------------------------------------------------------------------ where the project is

/** Folders as {path: names}, `top` being the workspace's own. Past it Mini refuses. */
const disk = (top: string, tree: Record<string, string[]>) => {
  const asked: string[] = [];
  return { asked, files: {
    list: async (p: string) => { asked.push(p); const at = p === "${workspace}" ? top : p; if (at !== top && !at.startsWith(`${top}/`)) throw Object.assign(new Error("no"), { code: "forbidden" }); const names = tree[at]; if (!names) throw Object.assign(new Error("no"), { code: "not_found" }); return names.map((name) => ({ name, kind: tree[`${at}/${name}`] ? "dir" : "file", size: 10, mtime: at.length })); },
    stat: async (p: string) => { const at = p === "${workspace}" ? top : p; if (at !== top && !at.startsWith(`${top}/`)) throw Object.assign(new Error("no"), { code: "forbidden" }); return tree[at] ? { exists: true, kind: "dir", name: at.split("/").pop() ?? "" } : { exists: false }; },
    read: async () => "",
  } };
};
describe("where the project is", () => {
  it("looks up to the workspace folder and not past it", async () => {
    const d = disk("/w", { "/w": ["shop"], "/w/shop": [".git", "package.json", "src"], "/w/shop/src": ["a.js"] });
    expect(await lookAt(d.files, "/w/shop/src/")).toEqual({ ok: true, project: { top: "/w", outside: false, here: "shop/src", root: "/w/shop", name: "shop", has: true } });
    expect(new Set(d.asked)).toEqual(new Set(["${workspace}", "/w/shop/src", "/w/shop"]));
  });
  it("knows a folder that is no project, and one that is gone", async () => {
    const d = disk("/w", { "/w": ["notes"], "/w/notes": ["a.txt"] });
    expect(await lookAt(d.files, "/w/notes")).toMatchObject({ ok: true, project: { has: false } });
    expect(await lookAt(d.files, "/w/gone")).toEqual({ ok: false, why: "gone" });
  });
  it("offers what the workspace folder has when the shell is somewhere else, and says where that is", async () => {
    const d = disk("/w", { "/w": ["package.json"] });
    for (const at of ["/etc", ""]) expect(await lookAt(d.files, at)).toMatchObject({ ok: true, project: { outside: true, top: "${workspace}", here: "", has: true } });
  });
  it("asks once when the permission is not there", async () => {
    const list = vi.fn(async () => { throw Object.assign(new Error("no"), { code: "capability_not_granted" }); }), stat = vi.fn();
    expect(await lookAt({ list, stat, read: async () => "" }, "/w/a")).toEqual({ ok: false, why: "access" });
    expect(list).toHaveBeenCalledTimes(1);
    expect(stat).not.toHaveBeenCalled();
    expect(closedBy({ code: "forbidden", detail: { reason: "no_workspace_folder" } })).toBe("folder");
    expect(closedBy(new Error("This workspace has no folder"))).toBe("folder");
  });
  it("reads a Windows folder", async () => {
    const d = disk("C:/w", { "C:/w": ["package.json"], "C:/w/src": [] });
    const stat = async (p: string) => d.files.stat(p.replace(/\\/g, "/"));
    expect(await lookAt({ ...d.files, stat }, "C:\\w\\src")).toMatchObject({ ok: true, project: { top: "C:/w", here: "src", root: "C:/w" } });
  });
  it("does not read a file too long to be a list of scripts", async () => {
    const read = vi.fn(async () => "{}"), list = async () => [{ name: "package.json", kind: "file", size: 10_000_000 }];
    expect(await commandsOf({ list, read, stat: async () => null }, { top: "/w", outside: false, here: "", root: "/w", name: "w", has: true }, false)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ run again when a file changes

describe("which commands may run again by themselves", () => {
  const no = (line: string, own: ProjectCommand | null = null, all: ProjectCommand[] = []) => whyNotWatch(line, own, all, "linux");
  it("lets tests, checks and builds", () => {
    for (const l of ["npm test", "npm run build -- --fast", "(cd packages/ui && npm test)", "cargo test", "make docs", "pytest -x", "npm run test:e2e", "go vet ./..."]) expect(no(l), l).toBeNull();
  });
  it("never one that sends, publishes, deletes or changes something shared, by its own line, its name or what it runs", () => {
    for (const l of ["npm publish", "npm run deploy", "npm run release:minor", "git push", "make deploy", "rm -rf dist && tsc", "terraform apply", "npm run db:migrate", "docker push x", "kubectl apply -f x", "npm run a\nnpm run b"]) expect(no(l), l).not.toBeNull();
    expect(no("npm run ship-it", cmd("npm run ship-it", "", "script", "ship-it", { does: "aws s3 sync dist s3://shop" }))).toMatch(/only runs when you press/);
    expect(no("npm run clean", cmd("npm run clean", "", "script", "clean", { does: "rm -rf dist" }))).toMatch(/delete/);
  });
  it("follows a script into the ones it calls", () => {
    const all = [cmd("npm run all", "", "script", "all", { does: "npm run lint && npm run last" }), cmd("npm run lint", "", "script", "lint", { does: "eslint ." }), cmd("npm run last", "", "script", "last", { does: "vercel --prod" })];
    expect(no("npm run all", all[0], all)).not.toBeNull();
    expect(no("npm run lint", all[1], all)).toBeNull();
  });
});

describe("which files count", () => {
  it("leaves out what programs make and what .gitignore names", () => {
    const i = ignoring("# made\n/generated\nreport.txt\n*.x\n");
    expect(["node_modules", ".git", "dist", "generated", "target"].every((n) => i.folder(n))).toBe(true);
    expect(["src", "test", "bin", "packages"].some((n) => i.folder(n))).toBe(false);
    expect([".DS_Store", "a.log", "a.js~", ".a.js.swp", "4913", "package-lock.json", "report.txt", "tsconfig.tsbuildinfo"].every((n) => i.file(n))).toBe(true);
    expect(["a.js", "Makefile", ".env", "price.rs", "style.css"].some((n) => i.file(n))).toBe(false);
  });
  it("watches the top and the folders changed last when there are too many", () => {
    const found = [{ path: "/p", newest: 0, files: 0 }, { path: "/p/a", newest: 1, files: 1 }, { path: "/p/b", newest: 3, files: 1 }, { path: "/p/c", newest: 2, files: 1 }, { path: "/p/none", newest: 0, files: 0 }];
    expect(chooseFolders(found, 3)).toEqual(["/p", "/p/b", "/p/c"]);
    expect(chooseFolders(found)).toEqual(["/p", "/p/b", "/p/c", "/p/a"]);
  });
  it("says so in words", () => {
    const clock = () => "11:42";
    expect(watchWords({ phase: "waiting", last: { ok: true, at: 1 } }, clock)).toBe("Watching, last passed 11:42");
    expect(watchWords({ phase: "running", last: { ok: false, at: 1 } }, clock)).toBe("Watching, running, last failed 11:42");
    expect(watchWords({ phase: "waiting", last: null }, clock)).toBe("Watching for changes");
  });
});

describe("a run that is started by its own files", () => {
  it("ends after a few, and one save during a run does not count as that", () => {
    let t: Turn = START;
    const round = (files: string[]) => { const r = ends(changed(starts(t), files)); t = r.turn; return r; };
    for (let i = 0; i < LOOP_MAX; i++) expect(round(["/p/made.js"])).toMatchObject({ run: true, loop: null });
    expect(round(["/p/made.js"])).toMatchObject({ run: false, loop: "/p/made.js" });
    t = START;
    for (let i = 0; i < 8; i++) expect(round([`/p/${i}.js`])).toMatchObject({ run: true, loop: null });
    expect(round([])).toMatchObject({ run: false, loop: null, turn: START });
  });
});

const tree = (dirs: Record<string, Record<string, number>>) => {
  const heard = new Map<string, (c: { name?: string; kind: "created" | "modified" | "removed" }[]) => void>(), off = vi.fn();
  const files: WatchFiles = {
    list: async (p) => { const d = dirs[p]; if (!d) throw new Error("no"); const under = Object.keys(dirs).filter((x) => x.startsWith(`${p}/`) && !x.slice(p.length + 1).includes("/")).map((x) => ({ name: x.slice(p.length + 1), kind: "dir" as const, mtime: 0 })); return [...Object.entries(d).map(([name, mtime]) => ({ name, kind: "file" as const, mtime })), ...under]; },
    read: async () => "",
    watch: async (p, cb) => { heard.set(p, cb); return () => { heard.delete(p); off(p); }; },
  };
  return { files, heard, off, dirs };
};
describe("watching a project", () => {
  it("watches its folders without the made ones, tells what changed, and stops all of it", async () => {
    const t = tree({ "/p": { "a.js": 1 }, "/p/src": { "b.js": 2 }, "/p/node_modules": { "x.js": 1 }, "/p/empty": {} }), got = vi.fn();
    const w = await watchProject(t.files, "/p", () => 15, got);
    expect([...t.heard.keys()].sort()).toEqual(["/p", "/p/src"]);
    expect(w.folders).toEqual({ watched: 2, of: 2 });
    t.heard.get("/p/src")?.([{ name: "b.js", kind: "modified" }, { name: "b.js~", kind: "created" }]);
    expect(got.mock.calls).toEqual([[["/p/src/b.js"]]]);
    w.stop();
    expect(t.off).toHaveBeenCalledTimes(2);
  });
  it("looks at the folders it could not watch when Terminal is in sight again", async () => {
    const t = tree({ "/p": { "a.js": 1 }, "/p/new": { "b.js": 9 }, "/p/old": { "c.js": 2 } }), got = vi.fn();
    const w = await watchProject(t.files, "/p", () => 2 - t.heard.size, got);
    expect(w.folders).toEqual({ watched: 2, of: 3 });
    await w.look();
    expect(got).not.toHaveBeenCalled();
    t.dirs["/p/old"] = { "c.js": 5 };
    await w.look();
    expect(got.mock.calls).toEqual([[["/p/old/c.js"]]]);
    w.stop();
  });
  it("ends what it began when the first folder can't be watched", async () => {
    const t = tree({ "/p": { "a.js": 1 } });
    await expect(watchProject({ ...t.files, watch: async () => { throw new Error("no"); } }, "/p", () => 15, () => {})).rejects.toThrow("no");
  });
});

describe("one watched command", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const make = (run: WatchingDeps["run"] = () => "ran") => {
    let tell: (p: string[]) => void = () => {};
    const off = vi.fn(), over = vi.fn(), ran = vi.fn(run);
    const w = new Watching("npm test", true, { now: () => 1, open: async (cb) => { tell = cb; return { folders: { watched: 1, of: 1 }, look: async () => {}, stop: off }; }, run: ran, changed: () => {}, over, explain: () => "" });
    return { w, off, over, ran, save: (p = "/p/a.js") => tell([p]) };
  };
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  it("runs once for files saved together, and once more for one saved while it ran", async () => {
    const t = make();
    await wait(0);
    t.save(); t.save("/p/b.js"); await wait(1000);
    expect(t.ran).toHaveBeenCalledTimes(1);
    t.w.started("npm test"); t.save(); t.save(); await wait(3000);
    expect(t.ran).toHaveBeenCalledTimes(1);
    t.w.ended("npm test", 1);
    expect(t.w.now).toEqual({ phase: "waiting", last: { ok: false, at: 1 } });
    await wait(2000);
    expect(t.ran).toHaveBeenCalledTimes(2);
  });
  it("stops with a word when it would run for ever, also when its file is told of a moment after the end", async () => {
    const t = make();
    await wait(0);
    t.save();
    for (let i = 0; i < 9 && !t.over.mock.calls.length; i++) { await wait(500); t.w.started("npm test"); t.w.ended("npm test", 0); await wait(SETTLE_MS / 2); t.save("/p/made.js"); await wait(SETTLE_MS); }
    expect(t.over.mock.calls).toEqual([["Stopped watching: the command changes made.js itself, so it would run for ever"]]);
    expect(t.off).toHaveBeenCalledTimes(1);
  });
  it("ends when something else is run, typed or stopped there, and never runs after that", async () => {
    for (const end of [(w: Watching) => w.started("ls"), (w: Watching) => { w.started("npm test"); w.ended("npm test", 130); }, (w: Watching) => { w.started(null); w.ended("ls", 0); }, (w: Watching) => w.stop("typed")]) {
      const t = make();
      await wait(0);
      end(t.w); t.save(); await wait(5000);
      expect(t.over).toHaveBeenCalledTimes(1);
      expect(t.ran).not.toHaveBeenCalled();
    }
  });
  it("does not type over what is at the prompt, and waits while the shell is not connected", async () => {
    const typed = make(() => "typed");
    await wait(0); typed.save(); await wait(1000);
    expect(typed.over.mock.calls[0]?.[0]).toMatch(/typed at the prompt/);
    const gone = make(() => "gone");
    await wait(0); gone.save(); await wait(1000);
    expect(gone.over).not.toHaveBeenCalled();
    gone.save(); await wait(1000);
    expect(gone.ran).toHaveBeenCalledTimes(2);
  });
  it("stops the watching that was still being set up", async () => {
    const t = make();
    t.w.stop();
    await wait(0);
    expect(t.off).toHaveBeenCalledTimes(1);
  });
});

// ------------------------------------------------------------------ more kinds of project

const project = (files: Record<string, string>) => ({
  names: async (folder: string) => { const at = folder ? `${folder}/` : "", out = new Set<string>(); for (const p of Object.keys(files)) if (p.startsWith(at) && p !== at) out.add(p.slice(at.length).split("/")[0] ?? ""); return out.size || !folder ? [...out] : null; },
  read: async (path: string) => files[path] ?? null,
});
const find = async (files: Record<string, string>, opts: Parameters<typeof findProjectCommands>[1] = {}) => (await findProjectCommands(project(files), opts)).map((c) => `${c.folder ? `${c.folder}: ` : ""}${c.name} = ${c.command}${c.needs ? ` (${c.needs})` : ""}`);
describe("more kinds of project", () => {
  it("just: recipes a person may run, and what they cannot run without", async () => {
    const text = "set shell := ['bash']\nversion := '1'\nalias t := test\n\n# all of it\ndefault: test\n\ntest *args:\n    cargo test {{args}}\n[private]\nhelp:\n    x\n_hidden:\n    x\n@tag version kind='minor':\n    git tag {{version}}\n";
    expect(await find({ justfile: text })).toEqual(["default = just default", "test = just test", "tag = just tag (version)"]);
    expect((await findProjectCommands(project({ justfile: text }))).find((c) => c.name === "tag")?.does).toBe("git tag {{version}}");
  });
  it("Task, without the ones it keeps to itself", async () => {
    const text = "version: '3'\nvars:\n  A: 1\ntasks:\n  default:\n    deps: [build]\n  build:\n    cmds:\n      - go build ./...\n      - cmd: echo done\n  setup:\n    internal: true\n    cmds: [x]\n  'db:reset': dropdb shop\n";
    expect(await find({ "Taskfile.yml": text })).toEqual(["default = task default", "build = task build", "db:reset = task db:reset"]);
    expect((await findProjectCommands(project({ "Taskfile.yml": text })))[1]?.does).toBe("go build ./... && echo done");
  });
  it("Docker Compose, one line for each service", async () => {
    expect(await find({ "compose.yaml": "name: x\nservices:\n  # the database\n  db:\n    image: postgres\n    ports:\n      - 1:1\n  web:\n    build: .\nvolumes:\n  data:\n" }))
      .toEqual(["up = docker compose up", "up db = docker compose up db", "up web = docker compose up web", "logs = docker compose logs --follow", "stop = docker compose stop"]);
  });
  it("Deno, Rake, RSpec, Mix, .NET and Bun", async () => {
    expect(await find({ "deno.jsonc": '{\n  // tasks\n  "tasks": { "dev": "deno run -A main.ts", "fmt": { "command": "deno fmt" }, },\n}' })).toEqual(["dev = deno task dev", "fmt = deno task fmt", "test = deno test"]);
    expect(await find({ Rakefile: "require 'rake/testtask'\nRake::TestTask.new do |t|\nend\ntask default: :test\ndesc 'x'\ntask :seed do\nend\nnamespace :db do\n  task :drop\nend\n", Gemfile: "" })).toEqual(["test = bundle exec rake test", "seed = bundle exec rake seed"]);
    expect(await find({ Gemfile: "", "spec/a_spec.rb": "" })).toEqual(["rspec = bundle exec rspec"]);
    expect(await find({ "mix.exs": "{:phoenix, \"~> 1\"}" })).toEqual(["test = mix test", "compile = mix compile", "format = mix format", "phx.server = mix phx.server"]);
    expect(await find({ "Shop.sln": "", "src/Shop.csproj": "" }, { at: "src" })).toEqual(["src: test = dotnet test", "src: build = dotnet build", "src: run = dotnet run", "test = dotnet test", "build = dotnet build"]);
    expect(await find({ "bun.lock": "", "package.json": '{"scripts":{"dev":"x"}}' })).toEqual(["dev = bun run dev", "bun test = bun test"]);
  });
  it("starts from a folder without a file, and says what a target runs", async () => {
    const files = { "package.json": '{"scripts":{"a":"x"}}', Makefile: "deploy: build\n\t@scp dist host:\n\techo done\n", "src/deep/x.js": "" };
    expect(await find(files, { at: "src/deep" })).toEqual(["a = npm run a", "deploy = make deploy"]);
    expect((await findProjectCommands(project(files), { at: "src/deep" }))[1]?.does).toBe("scp dist host: && echo done");
  });
  it("lists a monorepo's other packages after its own, only when asked", async () => {
    const files = { "pnpm-lock.yaml": "", "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n  # tools\n  - tools\n  - '!apps/old'\n", "package.json": '{"scripts":{"build":"x"}}', "apps/web/package.json": '{"scripts":{"test":"vitest"}}', "apps/README.md": "", "apps/none/a.txt": "", "tools/package.json": '{"scripts":{"gen":"x"}}' };
    expect(await find(files, { packages: true })).toEqual(["build = pnpm run build", "apps/web: test = pnpm run test", "tools: gen = pnpm run gen"]);
    expect(await find(files)).toEqual(["build = pnpm run build"]);
    expect(await find(files, { at: "apps/web", packages: true })).toEqual(["apps/web: test = pnpm run test", "build = pnpm run build", "tools: gen = pnpm run gen"]);
    expect(await find({ "package.json": '{"workspaces":{"packages":["libs/*","../out"]}}', "libs/a/package.json": '{"scripts":{"t":"x"}}' }, { packages: true })).toEqual(["libs/a: t = npm run t"]);
  });
});
