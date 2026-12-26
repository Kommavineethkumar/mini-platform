// Set changes aside: the words, and the command for only some files, given to a real shell and a real git.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { type Change, changesOf } from "../src/commit/model";
import { asideWords, clashWords, hereWords, inTheWay, saveFirst, someCommand, tidyWords } from "../src/setaside/model";
import { gitHost } from "./gitHost";

const hosts: ReturnType<typeof gitHost>[] = [];
afterEach(() => { for (const h of hosts.splice(0)) h.end(); });
const change = (path: string, over: Partial<Change> = {}): Change => ({ path, kind: "changed", paths: [path], untracked: false, staged: "no", ...over });
const file = (path: string) => ({ path, kind: "changed" as const, added: 1, removed: 0, binary: false, rev: "x" });

it("says what is set aside in one line", () => {
  const at = new Date(2026, 4, 5, 15, 14).getTime(), a = { sha: "s", branch: "main", message: "fix rounding", at, files: ["a", "b", "c"].map(file) };
  expect(asideWords(a, "main", at + 1000)).toMatch(/^fix rounding, 3 files, today 3:14\sPM$/);
  expect(asideWords({ ...a, message: null, files: undefined }, "other", at + 1000)).toMatch(/^on main, today 3:14\sPM$/);
  expect(hereWords(a)).toBe("You set 3 files aside here. Bring them back?");
  expect(hereWords({ ...a, files: [file("a")] })).toBe("You set 1 file aside here. Bring it back?");
  expect(saveFirst(["src/a.ts"], "then go on.")).toBe("a.ts has edits that are not saved. Save it first, then go on.");
  expect(inTheWay(["src/a.ts", "b.ts"])).toContain("a.ts and b.ts here have changes that are not committed");
  expect(clashWords(["a.ts"])).toContain("The set-aside copy is kept until you delete it.");
  expect(tidyWords("  two\nlines\t ")).toBe("two lines");
});

it("the command for some files does exactly that, whatever they are called", () => {
  const h = gitHost(); hosts.push(h);
  const odd = ["it's.txt", "a b.txt", "star*.txt", "$(touch hacked).txt", "-n.txt", ":x.txt"];
  h.run("init", "-q", "-b", "main");
  for (const p of [...odd, "star1.txt", "gone.txt"]) h.put(p, "one\n");
  h.commit();
  for (const p of [...odd, "star1.txt"]) h.put(p, "two\n");
  h.put("new file.txt", "n\n"); h.put("other new.txt", "n\n"); h.remove("gone.txt");
  const status = () => changesOf({ files: h.run("status", "--porcelain=v1", "-z", "-uall").split("\0").filter(Boolean).map((r) => ({ path: r.slice(3), index: r[0] === " " ? "." : r[0] ?? ".", worktree: r[1] ?? ".", staged: false, unstaged: false, untracked: r.startsWith("??"), conflicted: false })) });
  const all = status(), c = someCommand(all.filter((x) => x.path !== "star1.txt" && x.path !== "other new.txt"), all, "it's `half` $(touch hacked2) done", false);
  if (!("command" in c)) throw new Error(c.why);
  execFileSync("sh", ["-c", c.command], { cwd: h.dir, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" }, stdio: "ignore" });
  expect(status().map((x) => x.path)).toEqual(["star1.txt", "other new.txt"]);
  expect(h.run("stash", "list", "--format=%gs").trim()).toBe("On main: it's `half` $(touch hacked2) done");
  expect(existsSync(join(h.dir, "hacked")) || existsSync(join(h.dir, "hacked2"))).toBe(false);
});

it("gives no command where git would do half of it, or where it is not safe", () => {
  const a = change("a.ts"), b = change("b.ts", { staged: "all" });
  expect(someCommand([a], [a, b], "", false)).toEqual({ why: expect.stringContaining("staged") });
  expect(someCommand([a], [a], "", false)).toEqual({ command: "git stash push --include-untracked -- a.ts" });
  expect(someCommand([change("a\nb")], [a], "", false)).toEqual({ why: expect.stringContaining("not safe") });
  expect(someCommand([change("src/a b.ts")], [a], "50% \"of\" it", true)).toEqual({ command: 'git stash push --include-untracked -m "50 of it" -- "src/a b.ts"' });
  expect(someCommand([change("%PATH%.ts")], [a], "", true)).toEqual({ why: expect.stringContaining("not safe") });
  expect(someCommand(Array.from({ length: 200 }, (_, i) => change(`some/long/folder/file-${i}.ts`)), [a], "", false)).toEqual({ why: expect.stringContaining("too many") });
});
