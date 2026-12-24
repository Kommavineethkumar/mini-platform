// What came in after a pull: what git wrote down, read with a real git, and what each project then asks for.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { CameInAsk } from "@mini/sdk/came-in";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cameWords, countIn, fromHere, leftWords, lookAround, mayMove, moveIn, moveOf, type PullIo, settingsWords } from "../src/afterPull";
import { quoteFor } from "../src/drop";

let base = "";
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Zoë", GIT_AUTHOR_EMAIL: "z@x.y", GIT_COMMITTER_NAME: "Zoë", GIT_COMMITTER_EMAIL: "z@x.y" };
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-C", join(base, dir), "-c", "init.defaultBranch=main", ...a], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const put = (dir: string, files: Record<string, string>, say?: string) => {
  for (const [p, text] of Object.entries(files)) { const at = join(base, dir, p); mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); }
  if (say) { git(dir, "add", "-A"); git(dir, "commit", "-qm", say); }
};
const asked: CameInAsk[] = [], known = new Map<string, string>();
const shas = (dir: string, a: CameInAsk) => git(dir, "log", "--no-merges", "--format=%H", `${a.from}..${a.tip ?? a.to}`).split("\n").filter(Boolean).length;
/** The files as the host answers for them, and the Editor's answer from git itself; `editor` false: it is not open. */
const io = (dir: string, editor = true, deny: string[] = []): PullIo => ({
  stat: async (p) => { try { const s = statSync(p); return { exists: true, kind: s.isDirectory() ? "dir" : "file", size: s.size }; } catch { return { exists: false }; } },
  list: async (p) => readdirSync(p).map((name) => { const s = statSync(join(p, name)); return { name, kind: s.isDirectory() ? "dir" : "file", size: s.size, mtime: s.mtimeMs }; }),
  read: async (p) => { if (deny.some((d) => p.endsWith(d))) throw new Error("no"); return readFileSync(p, "utf8"); },
  end: async (p, n) => readFileSync(p).subarray(-n).toString("utf8"),
  ask: async (a) => {
    asked.push(a);
    if (!editor) return null;
    const files = git(dir, "diff", "--name-only", a.from, a.to).split("\n").filter(Boolean);
    const names = a.examples.flatMap((e): string[] => { const at = (rev: string): string[] => { try { return git(dir, "show", `${rev}:${e}`).match(/^\w+(?==)/gm) ?? []; } catch { return []; } }; const was = at(a.from); return at(a.to).filter((n) => !was.includes(n)); });
    return { files: files.length, commits: shas(dir, a), changed: a.paths.filter((p) => files.some((f) => f === p || f.startsWith(`${p}/`))), names };
  },
});
const ran = async (dir: string, args: string[], o: { cwd?: string; io?: PullIo } = {}) => {
  const from = Date.now(), printed = git(dir, ...args), cwd = join(base, dir, o.cwd ?? ""), use = o.io ?? io(dir);
  const move = await moveOf(cwd, from, Date.now(), use, known);
  if (!move) return null;
  const came = await lookAround(move, { cwd, shell: "posix", quote: (p) => quoteFor(p, "posix") }, use);
  return { move, ...came, words: cameWords(move, came.cameIn, countIn(printed.split("\n"))) };
};
const says = (r: Awaited<ReturnType<typeof ran>>) => r?.todos.map((t) => `${t.label}: ${t.command ?? ""}`);

/** The files of the last commit are older than the pull, as they are for a person. */
const rest = () => new Promise((ok) => setTimeout(ok, 1100));
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "after-pull-"));
  asked.length = 0; known.clear();
  mkdirSync(join(base, "theirs"));
  git("theirs", "init", "-q");
  put("theirs", { "a.txt": "1\n", "package.json": "{}", "package-lock.json": "{}" }, "start");
  git("", "clone", "-q", "theirs", "mine");
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("what a command moved, with a real git", { timeout: 20_000 }, () => {
  it("a pull: how many files and commits, and nothing when it was up to date", async () => {
    put("theirs", { "a.txt": "2\n", "b.txt": "1\n" }, "one"); put("theirs", { "a.txt": "3\n" }, "two");
    await rest();
    const r = await ran("mine", ["pull", "-q"]);
    expect([r?.words, r?.move.kind, r?.todos]).toEqual(["2 files came in from 2 commits", "pull", []]);
    expect(await ran("mine", ["pull"])).toBeNull(); // in the same second
  });

  it("a pull that joins the person's own commit, and one that puts it on top again: only what came in counts", async () => {
    for (const how of ["--no-rebase", "--rebase"]) {
      put("theirs", { [`from${how}.txt`]: "1\n" }, "theirs"); put("mine", { [`own${how}.txt`]: "1\n" }, "own");
      await rest();
      const r = await ran("mine", ["pull", "-q", "--no-edit", how]);
      expect([how, r?.words, r?.move.kind]).toEqual([how, "1 file came in from 1 commit", "pull"]);
    }
  });

  it("a merge, also one git printed nothing about", async () => {
    git("mine", "switch", "-qc", "work"); put("mine", { "w.txt": "1\n" }, "w"); git("mine", "switch", "-q", "main"); put("mine", { "m.txt": "1\n" }, "m");
    await rest();
    const r = await ran("mine", ["merge", "-q", "--no-edit", "work"]);
    expect([r?.words, r?.move.kind]).toEqual(["1 file came in from 1 commit", "merge"]);
  });

  it("a change of branch, by both commands; a new branch at the same commit is none", async () => {
    git("mine", "switch", "-qc", "work"); put("mine", { "w.txt": "1\n", "a.txt": "9\n" }, "w");
    await rest();
    expect((await ran("mine", ["switch", "-q", "main"]))?.words).toBe("2 files are different on main");
    expect((await ran("mine", ["checkout", "-q", "work"], { io: io("mine", false) }))?.words).toBe("You are on work now");
    expect(await ran("mine", ["switch", "-qc", "other"])).toBeNull();
  });

  it("a commit is not one, nor is what an older command moved", async () => {
    put("theirs", { "a.txt": "2\n" }, "one"); git("mine", "pull", "-q");
    put("mine", { "a.txt": "3\n" });
    expect(await ran("mine", ["commit", "-qam", "own"])).toBeNull();
    expect(await ran("mine", ["status"])).toBeNull();
  });

  it("without the Editor it says what git printed", async () => {
    put("theirs", { "a.txt": "2\n" }, "one");
    await rest();
    expect((await ran("mine", ["pull"], { io: io("mine", false) }))?.words).toBe("1 file came in");
  });
});

describe("what is left to do", { timeout: 20_000 }, () => {
  it("the most important first, from the folder the person is in", async () => {
    put("mine", { "src/x.txt": "", ".env": "OLD=1\nPORT=9\n" });
    put("theirs", { "package-lock.json": '{"a":1}', ".nvmrc": "v22.4\n", ".env.example": "OLD=\nPORT=1\nMAIL_FROM=\nAPI_KEY=\n", "package.json": '{"dependencies":{"@prisma/client":"6"}}', "prisma/migrations/2_b/migration.sql": "x" }, "more");
    await rest();
    const r = await ran("mine", ["pull", "-q"], { cwd: "src" });
    expect(says(r)).toEqual(["Get Node 22.4: (cd .. && nvm install)", "Install packages: (cd .. && npm ci)", "Add 2 missing settings: ", "Update the database: (cd .. && npx prisma migrate dev)"]);
    const s = r?.todos[2]?.settings;
    expect(s && settingsWords(s)).toBe("2 new settings are missing from .env");
    expect(JSON.stringify([r?.todos, asked])).not.toMatch(/OLD=1|PORT=9/);
  });

  it("a script that was added to package.json asks for no packages", async () => {
    put("theirs", { "package.json": '{"scripts":{"a":"b"}}' }, "script");
    await rest();
    expect(says(await ran("mine", ["pull", "-q"]))).toEqual([]);
  });

  it("a lock file that only the person's own commit changed asks for nothing, after a pull with rebase", async () => {
    put("mine", { "package-lock.json": '{"own":1}' }, "own"); put("theirs", { "a.txt": "5\n" }, "theirs");
    await rest();
    expect(says(await ran("mine", ["pull", "-q", "--rebase"]))).toEqual([]);
  });

  it.each([
    ["pnpm", { "pnpm-lock.yaml": "a", "package-lock.json": "{\"x\":1}" }, ["Install packages: pnpm install"]],
    ["uv", { "uv.lock": "a", "requirements.txt": "a", "manage.py": "", "shop/migrations/0002_b.py": "" }, ["Install packages: uv sync", "Update the database: uv run python manage.py migrate"]],
    ["pip", { "requirements.txt": "a", ".python-version": "3.13\n" }, ["Get Python 3.13: pyenv install --skip-existing", "Install packages: python3 -m pip install -r requirements.txt"]],
    ["rails", { Gemfile: "", "Gemfile.lock": "a", "bin/rails": "", "db/migrate/1_a.rb": "" }, ["Install gems: bundle install", "Update the database: bin/rails db:migrate"]],
    ["alembic", { "alembic.ini": "[alembic]\nscript_location = %(here)s/migrations\n", "migrations/versions/a.py": "", "poetry.lock": "a" }, ["Install packages: poetry install", "Update the database: poetry run alembic upgrade head"]],
    ["knex", { "package.json": '{"devDependencies":{"knex":"3"}}', "knexfile.js": "", "migrations/1.js": "" }, ["Update the database: npx knex migrate:latest"]],
    ["others", { "go.mod": "a", "composer.lock": "a", "Cargo.lock": "a", ".tool-versions": "x 1" }, ["Get the tool versions it asks for: asdf install", "Get Go modules: go mod download", "Install packages: composer install"]],
    ["migrations of no known tool", { "migrations/1.js": "", "db/migrate/1.rb": "" }, []],
    ["a folder of a monorepo", { "package.json": '{"workspaces":["apps/*"]}', "apps/api/package.json": "{}", "apps/api/requirements.txt": "a" }, ["Install packages in api: (cd apps/api && python3 -m pip install -r requirements.txt)"]],
  ] as [string, Record<string, string>, string[]][])("%s", async (_, files, want) => {
    put("theirs", files, "more");
    await rest();
    expect(says(await ran("mine", ["pull", "-q"]))).toEqual(want);
  });

  it("settings: none without a .env, not ones that were missing before, and only the example's words where .env can't be read", async () => {
    put("theirs", { ".env.example": "A=\nB=\n" }, "env");
    await rest();
    expect(says(await ran("mine", ["pull", "-q"]))).toEqual([]);
    put("mine", { ".env": "A=hush\n" }); put("theirs", { ".env.example": "A=\nB=\nC=\n" }, "env 2");
    await rest();
    expect((await ran("mine", ["pull", "-q"]))?.todos[0]?.settings?.names).toEqual(["C"]);
    put("theirs", { ".env.example": "A=\nB=\nC=\nD=\n" }, "env 3");
    await rest();
    const s = (await ran("mine", ["pull", "-q"], { io: io("mine", true, ["/.env"]) }))?.todos[0]?.settings;
    expect(s && [settingsWords(s), s.file.endsWith(".env.example")]).toEqual(["New in .env.example: D. Your own file can't be read here, so check it yourself", true]);
  });
});

describe("small rules", () => {
  it("knows git by its usual names, and leaves bisect alone", () => {
    expect(["git pull", "cd x && git switch main", "gl", "git co main", "GIT_TRACE=1 git merge x"].map(mayMove)).toEqual([true, true, true, true, true]);
    expect(["npm test", "echo gitx", "git bisect good", null].map(mayMove)).toEqual([false, false, false, false]);
  });
  it("two pulls and an older git: the steps of this one alone", () => {
    const [a, b, c, d] = ["a", "b", "c", "d"].map((x) => x.repeat(40)), t = 1_700_000_000, line = (from = "", to = "", at = 0, what = "") => `${from} ${to} Zo <z@x.y> ${t + at} +0100\t${what}`;
    const log = [line(a, b, 0, "pull: Fast-forward"), line(b, c, 60, "pull --rebase: checkout ccc"), line(c, d, 61, "pull --rebase: own"), line(d, d, 61, "rebase finished: returning to refs/heads/main")].join("\n");
    expect(moveIn(log, (t + 59) * 1000, (t + 61) * 1000)).toMatchObject({ kind: "pull", from: b, to: d, tip: c });
    expect(moveIn(log, (t + 90) * 1000, (t + 91) * 1000)).toBeNull();
    expect(moveIn("nonsense", 0, 1)).toBeNull();
  });
  it("a folder whose name needs quotes, and other shells", () => {
    const w = (shell: "posix" | "powershell" | "cmd") => ({ top: "/w", cwd: "/w/src", shell, quote: (p: string) => quoteFor(p, shell) });
    expect(fromHere("npm ci", "my app", w("posix"))).toBe("(cd '../my app' && npm ci)");
    expect(fromHere("npm ci", "", w("cmd"))).toMatch(/^cd \/d .*\.\.\S* && npm ci$/);
    expect(fromHere("npm ci", "src", w("posix"))).toBe("npm ci");
  });
  it("says what is left in the words of what was done", () => { expect([leftWords(1, "pull"), leftWords(2, "switch")]).toEqual(["1 thing left to do after the pull", "2 things left to do after changing branch"]); });
});
