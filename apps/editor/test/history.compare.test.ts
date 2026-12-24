// Compare two points of the history (Labs, `labsHistory`): what was typed, and what git says of two points, over real repositories.
import { afterEach, expect, it } from "vitest";
import type { GitBranch } from "@mini/types";
import { makeAsks } from "../src/history/asks";
import { branchFor, compareIn, compareTitle, endName, hasWords, inPathOrder, usualFrom } from "../src/history/compare";
import { historyGit } from "./historyGit";

const open: ReturnType<typeof historyGit>[] = [];
afterEach(() => { for (const g of open.splice(0)) g.end(); });
const repo = () => { const g = historyGit(); g.init(); open.push(g); return { g, asks: makeAsks(g.git, g.fs) }; };
const branch = (name: string, o: Partial<GitBranch> = {}): GitBranch => ({ name, head: "1a2b3c4", upstream: null, current: false, remote: name.startsWith("origin/"), at: 0, subject: "", ...o });

it("reads what was typed after compare, and leaves everything else to the files", () => {
  expect(["compare", " Compare  main ", "compare main with fix/x", "compare main fix/x", "compare main..fix/x", "compare main ... fix/x", "compare with main", "compare 1a2b3c4 to now"].map(compareIn)).toEqual([
    { from: "", to: "" }, { from: "main", to: "" }, { from: "main", to: "fix/x" }, { from: "main", to: "fix/x" }, { from: "main", to: "fix/x" }, { from: "main", to: "fix/x" }, { from: "main", to: "" }, { from: "1a2b3c4", to: "now" }]);
  expect(["compare.ts", "src/compare", "comparer", "compare one two three", ""].map(compareIn)).toEqual([null, null, null, null, null]);
});

it("finds the branch that is meant: its own name first, those here before the server's, then by its parts", () => {
  const all = [branch("origin/main"), branch("fix/main-menu"), branch("main"), branch("Release"), branch("origin/fix/rota")];
  expect(["main", "origin/main", "rel", "rota", "menu", "nothing", " "].map((q) => branchFor(all, q)?.name ?? null)).toEqual(["main", "origin/main", "Release", "origin/fix/rota", "fix/main-menu", null, null]);
});

it("begins at the main line of work, or on it at the server's copy, or else at the last commit", () => {
  expect(usualFrom([branch("fix/x", { current: true }), branch("main")], "fix/x")).toBe("main");
  expect(usualFrom([branch("main", { current: true, upstream: "origin/main" }), branch("origin/main"), branch("master")], "main")).toBe("origin/main");
  expect(usualFrom([branch("main", { current: true, upstream: "origin/main" })], "main")).toBe("HEAD");
  expect(usualFrom([], null)).toBe("HEAD");
});

it("says both ends in words", () => {
  const sha = "0123456789abcdef0123456789abcdef01234567";
  expect([compareTitle({ from: "main", to: null }), compareTitle({ from: "HEAD", to: null }), compareTitle({ from: sha, to: "Fix/X" }), endName(null)]).toEqual(["Compare main with your files now", "Compare last commit with your files now", "Compare 01234567 with Fix/X", "Your files now"]);
  expect([hasWords("Fix the menu", "menu fix"), hasWords("Fix the menu", "menu rota")]).toEqual([true, false]);
  expect(inPathOrder([{ path: "b10.ts" }, { path: "b2.ts" }, { path: "a/z.ts" }]).map((f) => f.path)).toEqual(["a/z.ts", "b2.ts", "b10.ts"]);
});

it("a branch with this one: from where they parted, or all of it; the other way round; and with the files as they are", async () => {
  const { g, asks } = repo(), files = (c: { files: { path: string; status?: string }[] }) => c.files.map((f) => `${f.path} ${f.status}`);
  g.put("a.txt", "one\ntwo\n"); g.put("old.txt", "1\n2\n3\n4\n5\n6\n"); const start = g.commit("Start");
  g.run(["checkout", "-qb", "fix/menu"]);
  g.put("a.txt", "one\nTWO\n"); g.run(["mv", "old.txt", "new.txt"]); const fix = g.commit("Fix the menu");
  g.run(["checkout", "-q", "main"]);
  g.put("main.txt", "m\n"); const main = g.commit("Main moves on");
  g.run(["checkout", "-q", "fix/menu"]);

  const ours = await asks.compared("", { from: "main", to: "fix/menu" }, true);
  expect([files(ours), ours.apart, ours.behind, ours.base, ours.from.sha, ours.to?.sha]).toEqual([["a.txt modified", "new.txt renamed"], true, false, start, main, fix]);
  const all = await asks.compared("", { from: "main", to: "fix/menu" }, false);
  expect([files(all), all.apart, all.base]).toEqual([["a.txt modified", "main.txt deleted", "new.txt renamed"], false, main]);
  // Nothing to say one way: the first commit is in both.
  const none = await asks.compared("", { from: "main", to: start }, true);
  expect([none.files, none.behind]).toEqual([[], true]);

  g.put("a.txt", "one\nTWO\nthree\n"); g.put("notes.txt", "n\n");
  const now = await asks.compared("", { from: "main", to: null }, true);
  expect([files(now), now.to, now.behind]).toEqual([["a.txt modified", "new.txt renamed", "notes.txt added"], undefined, false]);
  const [a, moved, fresh] = now.files;
  if (!a || !moved || !fresh) throw new Error("three files");
  expect((await asks.changeBetween("", now.base, null, a)).rows.flatMap((r) => (r.kind === "add" || r.kind === "del" ? [`${r.kind} ${r.text}`] : []))).toEqual(["del two", "add TWO", "add three"]);
  expect(await asks.changeBetween("", now.base, null, moved)).toMatchObject({ none: "renamed" });
  expect((await asks.changeBetween("", now.base, null, fresh)).rows.flatMap((r) => ("text" in r ? [r.text] : []))).toEqual(["n"]);
  // A file as it is now is read each time, one in a commit once.
  g.put("notes.txt", "n\nmore\n");
  expect((await asks.changeBetween("", now.base, null, fresh)).rows.length).toBe(2);
  const asked = () => g.asked.filter((o) => o === "diff").length;
  await asks.changeBetween("", start, fix, a); const before = asked(); await asks.changeBetween("", start, fix, a);
  expect(asked()).toBe(before);
  await expect(asks.compared("", { from: "gone", to: null }, true)).rejects.toMatchObject({ detail: { reason: "no_such_revision" } });
  // A branch with no commit in common is compared whole.
  g.run(["stash", "-qu"]); g.run(["checkout", "-q", "--orphan", "alone"]); g.commit("Alone");
  expect((await asks.compared("", { from: "main", to: "alone" }, true)).base).toBe(main);
}, 60_000);
