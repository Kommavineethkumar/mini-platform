// A merge, a rebase and `stash pop` that stop on conflicts: what a real git prints, read into the count and the place to begin.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { clashOf, clashPlace, firstConflict } from "../src/clash";

let dir = "";
const env = { ...process.env, LC_ALL: "C", GIT_CONFIG_GLOBAL: "/dev/null", GIT_EDITOR: "true", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const sh = (c: string, at = dir) => { const r = spawnSync("sh", ["-c", c], { cwd: at, env, encoding: "utf8" }); return { code: r.status, lines: `${r.stdout}${r.stderr}`.split("\n") }; };
const put = (p: string, t: string) => writeFileSync(join(dir, p), t);
const io = { stat: async (p: string) => ({ exists: existsSync(p) }), read: async (p: string) => readFileSync(p, "utf8") };
const all = (t: string) => { put("src/my price.ts", `one\ntwo\n${t}\n`); put("cart.ts", `${t}\n`); };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "te-clash-"));
  mkdirSync(join(dir, "src")); mkdirSync(join(dir, "docs")); put("docs/a.md", "a\n");
  git("init", "-q", "-b", "main"); all("base"); put("gone.ts", "1\n"); git("add", "-A"); git("commit", "-qm", "x");
  git("switch", "-qc", "side"); all("side"); put("gone.ts", "2\n"); git("commit", "-qam", "y"); git("switch", "-q", "main");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("counts the files of a merge and begins at the first conflict of the first one, also from a folder further down", async () => {
  all("main"); git("commit", "-qam", "z");
  const cwd = join(dir, "docs"), r = sh("git merge side", cwd), clash = clashOf("git merge side", r.lines);
  expect(r.code).toBe(1);
  expect(clash).toEqual({ words: "2 files are in conflict", files: ["cart.ts", "src/my price.ts"] });
  expect(await clashPlace(clash?.files ?? [], cwd, io)).toEqual({ at: "file", path: join(dir, "cart.ts"), line: 1 });
  put("cart.ts", "settled\n"); // by hand, before the next press
  expect(await clashPlace(clash?.files ?? [], cwd, io)).toEqual({ at: "file", path: join(dir, "src/my price.ts"), line: 3 });
  put("src/my price.ts", "settled\n");
  expect(await clashPlace(clash?.files ?? [], cwd, io)).toEqual({ at: "settled" });
});

it("reads a rebase, a pull and what was set aside, under an alias too", () => {
  all("main"); git("commit", "-qam", "z");
  expect(clashOf("git rebase side", sh("git rebase side").lines)?.files).toEqual(["cart.ts", "src/my price.ts"]);
  git("rebase", "--abort");
  expect(clashOf("git pull --no-rebase . side", sh("git pull --no-rebase . side").lines)?.words).toBe("2 files are in conflict");
  git("merge", "--abort");
  put("cart.ts", "mine\n"); git("stash", "-q"); put("cart.ts", "other\n"); git("commit", "-qam", "w");
  const pop = sh("git stash pop");
  expect(pop.code).toBe(1);
  expect(clashOf("gsp", pop.lines)).toEqual({ words: "1 file is in conflict", files: ["cart.ts"] });
});

it("counts a file that one side deleted, and opens the one with two versions in it first", async () => {
  put("cart.ts", "main\n"); git("rm", "-q", "gone.ts"); git("commit", "-qam", "z");
  const clash = clashOf("git merge side", sh("git merge side").lines);
  expect(clash?.files.sort()).toEqual(["cart.ts", "gone.ts"]);
  expect(await clashPlace(["gone.ts", "cart.ts"], dir, io)).toEqual({ at: "file", path: join(dir, "cart.ts"), line: 1 });
});

it("says nothing of another failure, or of a program that prints git's words", () => {
  expect(clashOf("git merge nope", ["merge: nope - not something we can merge"])).toBeNull();
  expect(clashOf("npm test", ["CONFLICT (content): Merge conflict in a.ts"])).toBeNull();
  expect(firstConflict("<<<<<<< a\nno end\n")).toBeNull();
  expect(firstConflict("Title\n=======\n>>>>>>> x\n")).toBeNull();
});

it("opens the file itself where Terminal may not read it", async () => {
  const no = async () => { throw new Error("denied"); };
  expect(await clashPlace(["a.ts"], "/w", { stat: no, read: no })).toEqual({ at: "file", path: "/w/a.ts" });
});
