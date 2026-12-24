// git would not change the branch: what a real git prints, read into the words and the command, and the command run.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { switchRefused } from "../src/setAside";

let dir = "";
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
const env = { ...process.env, LC_ALL: "C", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const sh = (c: string) => { const r = spawnSync("sh", ["-c", c], { cwd: dir, env, encoding: "utf8" }); return { code: r.status, lines: `${r.stdout}${r.stderr}`.replace(/\t/g, "        ").split("\n") }; };
const put = (p: string, t: string) => writeFileSync(join(dir, p), t);

it("counts the files, new ones too, and the command sets them aside and then changes the branch", () => {
  dir = mkdtempSync(join(tmpdir(), "te-aside-"));
  git("init", "-q", "-b", "main"); put("a", "1\n"); put("b c", "1\n"); git("add", "-A"); git("commit", "-qm", "x");
  git("switch", "-qc", "side"); put("a", "2\n"); put("b c", "2\n"); put("new", "side\n"); git("add", "-A"); git("commit", "-qm", "y"); git("switch", "-q", "main");
  put("a", "mine\n"); put("b c", "mine\n"); put("new", "mine\n");
  const r = sh("git switch side"), refused = switchRefused("git switch side", r.lines, true);
  expect(r.code).not.toBe(0);
  expect(refused?.words).toMatch(/^Your changes to [23] files would be lost, so git did not switch$/);
  expect(refused?.command).toBe("git stash push --include-untracked && git switch side");
  expect(sh(refused?.command ?? "").code).toBe(0);
  expect(git("branch", "--show-current").trim()).toBe("side"); expect(readFileSync(join(dir, "new"), "utf8")).toBe("side\n"); expect(existsSync(join(dir, "a"))).toBe(true);
  expect(git("show", "stash@{0}:a")).toBe("mine\n"); expect(git("show", "stash@{0}^3:new")).toBe("mine\n");
});

it("says nothing of other failures, and adds nothing to a command it can't read whole", () => {
  const lines = ["error: Your local changes to the following files would be overwritten by checkout:", "        a.ts", "Please commit your changes or stash them before you switch branches.", "Aborting"];
  expect(switchRefused("git switch x; rm -r y", lines, true)).toEqual({ words: "Your changes to 1 file would be lost, so git did not switch", command: "git stash push --include-untracked" });
  expect(switchRefused("git fetch && git switch x", lines, true)?.command).toBe("git stash push --include-untracked");
  expect(switchRefused("git switch x", lines, false)?.command).toBe("git stash push --include-untracked");
  expect(switchRefused("git switch x", ["fatal: invalid reference: x"], true)).toBeNull();
  expect(switchRefused("npm test", lines, true)).toBeNull(); expect(switchRefused(null, lines, true)).toBeNull();
});
