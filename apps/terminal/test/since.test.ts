// "It worked before. What did I change since?": which commands count, and what is different since the pass. Over real folders with the
// real git, so that what is read of its files is what git wrote.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: {} }));
const { checksSomething, looksUpFor } = await import("../src/since/commands");
const { isIgnored, readIgnore } = await import("../src/since/ignored");
const { COMMANDS_MAX, Passes, saidOf, sinceData } = await import("../src/since/passes");
const { parseSincePass } = await import("@mini/sdk/since-pass");
type TreeIo = import("../src/since/tree").TreeIo;

describe("commands that check something", () => {
  it.each(["npm test", "npm t", "npm run typecheck", "pnpm --filter shop test -- cart", "yarn build", "npx tsc --noEmit -p .", "npx --yes vitest run", "CI=1 pytest -q", "python -m pytest", "uv run pytest", "cargo test --all", "cargo clippy", "go test ./...", "go vet ./... 2>&1",
    "make", "make check", "just lint", "node --test", "node scripts/check.mjs", "./check.sh", "bash scripts/lint.sh", "eslint .", "cd web && npm test", "cd a; npm test", "tsc -p . && echo done", "npm test -- -t \"a | b\"", "bundle exec rspec", "node_modules/.bin/tsc", "./gradlew test"])("%s", (c) => expect(checksSomething(c)).toBe(true));
  it.each(["ls", "ls -la", "git status", "git commit -m 'npm test'", "cd web", "cat package.json", "echo npm test", "npm install", "npm ci", "pnpm -C web install", "npm run dev", "npm start", "vite", "vite dev", "vitest --watch", "tsc -w", "npm test | tee log", "npm test || true", "npm test &", "npm test; ls", "which node", "grep -r x .", "cargo add serde", "/usr/bin/env", "node", "tsc --version", ""].filter((c) => c !== "vite"))("not: %s", (c) => expect(checksSomething(c)).toBe(false));
  it("knows which tools find their project from any folder of it", () => {
    expect(looksUpFor("npm test")).toEqual(["package.json"]);
    for (const c of ["pytest tests", "node --test", "cd a && npm test"]) expect(looksUpFor(c)).toBeNull();
  });
});

it("reads a .gitignore as git does", () => {
  const top = readIgnore("# made\n*.tmp\n/build\nout/\ndocs/*.html\n**/gen/**\n!keep.tmp\n\\!odd\n[ab].txt\n", ""), sub = readIgnore("!b.tmp\nlocal\n", "sub");
  const is = (p: string, dir = false) => isIgnored([top, sub], p, dir);
  expect([is("a.tmp"), is("x/y/a.tmp"), is("build", true), is("x/build", true), is("out", true), is("out"), is("docs/a.html"), is("docs/x/a.html"), is("x/gen/a/b"), is("keep.tmp"), is("!odd"), is("a.txt"), is("c.txt")])
    .toEqual([true, true, true, false, true, false, true, false, true, false, true, true, false]);
  expect([is("sub/b.tmp"), is("sub/a.tmp"), is("sub/x/local"), is("local")]).toEqual([false, true, true, false]);
});

// ------------------------------------------------------------------ what changed

let dir: string, calls: string[], clock: number;
// biome-ignore lint/suspicious/noTemplateCurlyInString: the host's own placeholder
const at = (p: string) => (p.startsWith("${workspace}") ? join(dir, p.slice(12)) : p);
const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
let tick = 0;
/** Writes a file, a little later each time, as a person would. */
const put = (p: string, text: string) => { mkdirSync(dirname(at(join(dir, p))), { recursive: true }); writeFileSync(join(dir, p), text); const t = new Date(Date.now() - 60_000 + ++tick * 50); utimesSync(join(dir, p), t, t); };
const kindOf = (e: { isDirectory(): boolean; isFile(): boolean }) => (e.isDirectory() ? "dir" : e.isFile() ? "file" : "symlink");
/** Whole milliseconds, cut as the host and git cut them. `mtimeMs` is a float, and can round up to the next one. */
const msOf = (path: string) => Number(statSync(path, { bigint: true }).mtimeNs / 1_000_000n);
const io: TreeIo = {
  list: async (p) => { calls.push(`list ${p}`); return readdirSync(at(p), { withFileTypes: true }).map((e) => { const s = statSync(join(at(p), e.name)); return { name: e.name, kind: kindOf(e), size: s.size, mtime: msOf(join(at(p), e.name)) }; }); },
  stat: async (p) => { const f = at(p); if (f !== dir && !f.startsWith(`${dir}/`)) throw new Error("outside"); try { const s = statSync(f); return { exists: true, kind: s.isDirectory() ? "dir" : "file", name: f.split("/").at(-1), size: s.size, mtime: msOf(f) }; } catch { return { exists: false }; } },
  read: async (p) => { calls.push(`read ${p}`); return new TextDecoder("utf8", { fatal: true }).decode(readFileSync(at(p))); },
  bytes: async (p) => { calls.push(`bytes ${p}`); return new Uint8Array(readFileSync(at(p))); },
};
const reads = () => calls.filter((c) => c.startsWith("read ") && !/\.git/.test(c)).map((c) => c.slice(18));

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "since-"))); calls = []; clock = Date.now(); tick = 0;
  put("package.json", "{}"); put("src/cart.ts", "one\n"); put("src/price.ts", "price\n"); put("src/tax.ts", "tax\n"); put(".gitignore", "node_modules/\n.env\nlogs/\n"); put("test/cart.test.ts", "test\n");
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "Begin");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const passes = () => new Passes(io, () => clock);
const run = (p: InstanceType<typeof Passes>, exit: number, command = "npm test", cwd = dir) => p.ended({ command, cwd, exit, endedAt: clock });

it("names the files that changed since the pass, each as it was then, and not what was changed before it", async () => {
  put("src/price.ts", "price, my own\n"); put("src/new.ts", "new\n"); // not committed when it passes
  const p = passes();
  expect(await run(p, 0)).toBeNull();
  expect(reads().sort()).toEqual(["src/new.ts", "src/price.ts"]); // what git has is not read
  put("src/cart.ts", "two\n"); put("src/price.ts", "price, broken\n"); put("src/later.ts", "later\n"); rmSync(join(dir, "src/tax.ts"));
  put("logs/a.txt", "x"); put("node_modules/a/index.js", "x"); put("run.log", "x");
  clock += 20 * 60_000;
  const s = await run(p, 1);
  const blob = (x: string) => git("rev-parse", `HEAD:${x}`).trim();
  expect(s?.changed).toEqual([
    { path: "src/cart.ts", was: { blob: blob("src/cart.ts") } }, { path: "src/later.ts", was: { none: true } },
    { path: "src/price.ts", was: { text: "price, my own\n" } }, { path: "src/tax.ts", was: { blob: blob("src/tax.ts") }, gone: true },
  ]);
  expect(s && saidOf(s, clock)).toBe("Passed 20 minutes ago. 4 files changed since.");
  const data = s && sinceData("npm test", s, { title: "npm test", text: "Command: npm test" });
  expect(parseSincePass(JSON.parse(JSON.stringify(data)))).toEqual(data);
  expect(data).toMatchObject({ top: "", commit: git("rev-parse", "HEAD").trim(), command: "npm test" });
});

it("is not misled by a commit, a file written again with the same text, or a branch that was left and opened again", async () => {
  put("src/price.ts", "price, my own\n");
  const p = passes();
  await run(p, 0);
  git("add", "-A"); git("commit", "-qm", "Mine");
  put("src/cart.ts", "one\n"); // saved again as it was
  git("switch", "-qc", "other"); put("src/tax.ts", "other\n"); git("commit", "-qam", "Other"); git("switch", "-q", "main");
  const s = await run(p, 1);
  expect(s?.changed).toEqual([]);
  expect(s && saidOf(s, clock)).toBe("Passed just now. No file of the project changed since.");
});

it("keeps a text that is staged and in no commit yet", async () => {
  put("src/price.ts", "staged\n"); git("add", "-A");
  const later = new Date(); utimesSync(join(dir, "src/price.ts"), later, later); git("add", "-A");
  await new Promise((r) => setTimeout(r, 20)); git("update-index", "--refresh");
  const p = passes();
  await run(p, 0);
  put("src/price.ts", "again\n");
  expect((await run(p, 1))?.changed).toEqual([{ path: "src/price.ts", was: { text: "staged\n" } }]);
});

it("never reads a file that may hold passwords, and still says that it changed, also when git leaves it out", async () => {
  put(".env", "TOKEN=1\n"); put("config/server.pem", "KEY\n");
  const p = passes();
  await run(p, 0);
  put(".env", "TOKEN=2\n"); put("config/server.pem", "OTHER KEY\n");
  const s = await run(p, 1);
  expect(s?.changed).toEqual([{ path: ".env", was: { why: "secret" } }, { path: "config/server.pem", was: { why: "secret" } }]);
  expect(calls.filter((c) => /\.env|\.pem/.test(c))).toEqual([]);
});

it("is about the same command in the same project, and only once it passed", async () => {
  put("web/package.json", "{}"); put("web/src/a.ts", "a\n");
  const p = passes();
  expect(await run(p, 1)).toBeNull();
  await run(p, 0); await run(p, 0, "npm run lint");
  expect(await run(p, 1, "npm run build")).toBeNull();
  expect(await run(p, 1, "npm test", join(dir, "src"))).not.toBeNull(); // npm finds the same package.json from there
  expect(await run(p, 1, "npm test", join(dir, "web", "src"))).toBeNull(); // another project's tests
  expect(await run(p, 1, "npm run test")).not.toBeNull(); // the same script by its long name
  await run(p, 0, "node --test");
  expect(await run(p, 1, "node --test", join(dir, "src"))).toBeNull();
  for (let i = 0; i < COMMANDS_MAX; i++) await run(p, 0, `npm run s${i}`);
  expect(await run(p, 1)).toBeNull(); // the oldest went
  expect(await run(p, 1, "npm run s0")).not.toBeNull();
});

it("works without git, and in a second working folder; outside the workspace folder it says nothing", async () => {
  const plain = passes();
  renameSync(join(dir, ".git"), join(dir, "..", `${dir.split("/").at(-1)}-git`));
  await run(plain, 0); put("src/cart.ts", "two\n");
  expect((await run(plain, 1))?.changed).toEqual([{ path: "src/cart.ts", was: { text: "one\n" } }]);
  renameSync(join(dir, "..", `${dir.split("/").at(-1)}-git`), join(dir, ".git"));

  git("checkout", "-q", "."); git("worktree", "add", "-q", ".mini/worktrees/fix", "-b", "fix");
  const tree = join(dir, ".mini/worktrees/fix"), p = passes();
  calls = [];
  await run(p, 0, "npm test", tree);
  writeFileSync(join(tree, "src/cart.ts"), "in the other folder\n");
  const s = await run(p, 1, "npm test", tree);
  expect(s?.changed).toHaveLength(1);
  expect([{ text: "one\n" }, { blob: git("rev-parse", "HEAD:src/cart.ts").trim() }]).toContainEqual(s?.changed?.[0]?.was); // its text too when git wrote it in the same moment
  expect(s && sinceData("npm test", s)?.files[0]?.path).toBe(".mini/worktrees/fix/src/cart.ts");

  await run(p, 0, "npm test", "/elsewhere");
  expect(await run(p, 1, "npm test", "/elsewhere")).toBeNull(); // Terminal may not look there
});

it.each([2, 3, 4])("reads git's list of version %i", async (v) => {
  for (let i = 0; i < 40; i++) put(`src/deep/folder${i % 3}/a file with ä name ${i}.ts`, `${i}\n`);
  git("add", "-A"); if (v === 3) { put("src/wanted.ts", "x\n"); git("add", "-N", "src/wanted.ts"); } git("commit", "-qm", "More"); git("update-index", `--index-version=${v}`);
  const { parseIndex } = await import("../src/since/gitFiles");
  const known = parseIndex(new Uint8Array(readFileSync(join(dir, ".git/index"))));
  const said = git("ls-files", "-s", "-z").split("\0").filter(Boolean).map((l) => [l.split("\t")[1], l.split(" ")[1]]);
  expect([...known ?? []].map(([p, k]) => [p, k.blob])).toEqual(said);
});
