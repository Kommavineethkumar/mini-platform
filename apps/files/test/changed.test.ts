// What changed since your last commit (Labs, `labsGitMarks`): git's answer as marks and rows, one file in two commits, and the hand-off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askChanges, askPaths } from "../src/changed/ask";
import { changesIn, changesOf, countsOf, listText, markOf, newestFirst, rowOf, whereWords, type Change } from "../src/changed/model";
import { inCommit, sinceCommit, type Compared } from "../src/changed/versions";
import { MAX_ASK_TEXT } from "../src/handoff/sends";
import { gitDisk } from "./gitDisk";

const m = vi.hoisted(() => ({ disk: null as unknown as ReturnType<typeof import("./gitDisk").gitDisk> }));
vi.mock("@mini/sdk", () => ({ mini: { get git() { return m.disk.git; }, get fs() { return m.disk.fs; } } }));
vi.setConfig({ testTimeout: 30_000 });

const file = (path: string, xy: string, origPath?: string) => ({ path, origPath, index: xy[0] ?? ".", worktree: xy[1] ?? ".", staged: false, unstaged: false, untracked: xy === "??", conflicted: xy === "UU" });

describe("the marks", () => {
  const changes = changesOf({ files: [
    file("a/one.ts", ".M"), file("a/b/two.ts", "??"), file("gone.ts", " D".replace(" ", ".")), file("c/now.ts", "R.", "a/was.ts"), file("both.ts", "UU"),
    file("vendor/tool/", "??"), file(".mini-trash/x/old.ts", "??"), file(".mini-checkpoints/a/files/x.ts", "??"), file("added then gone.ts", "AD"), file("kept.ts", "D."), file("kept.ts", "??"),
  ] });
  it("says each in one word, counts folders however deep, and leaves Files' own Trash out", () => {
    expect([...changes.values()].map((c) => `${c.path} ${c.mark}`)).toEqual(["a/one.ts changed", "a/b/two.ts new", "gone.ts deleted", "c/now.ts renamed", "both.ts conflict", "vendor/tool new", "kept.ts changed"]);
    const counts = countsOf(changes);
    expect(markOf(changes, counts, "a", "dir")?.words).toBe("2 changed");
    expect(markOf(changes, counts, "a/b", "dir")?.words).toBe("1 changed");
    expect(markOf(changes, counts, "vendor/tool", "dir")?.words).toBe("New");
    expect(markOf(changes, counts, "quiet", "dir")).toBeUndefined();
    expect(counts.get("")).toBe(7);
    expect(changesIn(changes, "a").map((c) => c.path)).toEqual(["a/one.ts", "a/b/two.ts"]);
  });
  it("puts the last to change first, and files without a time last, by path", () => {
    const list = [...changes.values()];
    expect(newestFirst(list, new Map([["both.ts", 5], ["a/one.ts", 9]])).slice(0, 4).map((c) => c.path)).toEqual(["a/one.ts", "both.ts", "a/b/two.ts", "c/now.ts"]);
    expect(whereWords(rowOf(changes.get("c/now.ts") as Change, new Map()))).toBe("c · was a/was.ts");
    expect(listText([changes.get("c/now.ts") as Change, changes.get("gone.ts") as Change])).toBe("c/now.ts (renamed from a/was.ts)\ngone.ts (deleted)");
    expect(rowOf({ path: "x/.env", mark: "new" }, new Map()).blocked).toBe(true);
  });
});

describe("one file in two states", () => {
  beforeEach(() => { m.disk = gitDisk(); m.disk.run("init", "-q", "-b", "main"); });
  afterEach(() => m.disk.end());
  const lines = (c: Compared) => c.rows?.filter((r) => r.kind !== "same").map((r) => r.kind === "changed" ? `~${r.right.map((p) => p.text).join("")}` : `${r.kind === "left" ? "-" : "+"}${r.text}`);
  const LONG = Array.from({ length: 60 }, (_, i) => `row ${i}\n`).join("");

  it("works an old commit out of the file as it is now, whatever was done to it since", async () => {
    const d = m.disk;
    d.put("f.txt", LONG); d.commit("one");
    d.put("f.txt", LONG.replace("row 5\n", "row five\n")); d.commit("two");
    d.put("f.txt", `top\n${LONG.replace("row 5\n", "row five\n").replace("row 50\n", "")}`); d.commit("three");
    d.put("f.txt", `other\n${LONG.replace("row 7\n", "").replace("row 5\n", "row 5 again\n")}end`);
    const log = await d.git.log({ paths: ["f.txt"] });
    const seen = []; for (const c of log) seen.push(await inCommit("f.txt", c));
    expect(log.map((c) => c.subject)).toEqual(["three", "two", "one"]);
    expect(lines(seen[0] as Compared)).toEqual(["+top", "-row 50"]);
    expect(lines(seen[1] as Compared)).toEqual(["~row five"]);
    expect((seen[2] as { line: string }).line).toBe("This commit added the file");
    expect(seen[2]?.rows).toHaveLength(60);
  });
  it("tells the commit that deleted a file, and the history of one that is deleted now", async () => {
    const d = m.disk;
    d.put("f.txt", "a\n"); d.put("g.txt", "g\n"); d.commit("one"); d.remove("f.txt"); d.commit("two");
    const [two] = await d.git.log({ paths: ["f.txt"] });
    expect(two && await inCommit("f.txt", two)).toMatchObject({ line: "This commit deleted the file", added: 0, removed: 1 });
    d.remove("g.txt");
    expect(await sinceCommit({ path: "g.txt", mark: "deleted" })).toMatchObject({ line: "Deleted since your last commit", removed: 1 });
  });
  it("compares a renamed file with what it was, and says when only its name, its permissions or its line endings changed", async () => {
    const d = m.disk;
    d.put("f.txt", LONG); d.put("run.sh", "x\n"); d.put("ends.txt", "a\nb\n"); d.commit("one");
    d.run("mv", "f.txt", "now.txt");
    expect(await sinceCommit({ path: "now.txt", from: "f.txt", mark: "renamed" })).toEqual({ title: "Only its name changed" });
    d.put("now.txt", LONG.replace("row 9\n", "row nine\n"));
    expect(lines(await sinceCommit({ path: "now.txt", from: "f.txt", mark: "renamed" }))).toEqual(["~row nine"]);
    d.put("ends.txt", "a\r\nb\r\n");
    expect(await sinceCommit({ path: "ends.txt", mark: "changed" })).toMatchObject({ title: "Only the line endings differ" });
  });
  it("says so where lines can't be compared, and takes the text being written here", async () => {
    const d = m.disk;
    d.put("pic.bin", "a\0b\n"); d.put("f.txt", "a\nb\n"); d.commit("one"); d.put("pic.bin", "a\0c\n");
    expect(await sinceCommit({ path: "pic.bin", mark: "changed" })).toMatchObject({ title: "Its lines can't be compared" });
    expect(await sinceCommit({ path: "f.txt", mark: "changed" })).toEqual({ title: "No changes since your last commit" });
    expect(lines(await sinceCommit({ path: "f.txt", mark: "changed" }, "a\nb\nmine\n"))).toEqual(["+mine"]);
  });
});

describe("Ask the Agent what changed here", () => {
  const part = (name: string, body: string) => `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-x\n+${body}\n`;
  const of = (...paths: string[]): Change[] => paths.map((path) => ({ path, mark: "changed" }));
  it("never asks for a file that may hold keys, under its old name either, and names it", () => {
    const changes: Change[] = [...of("a.ts", ".env"), { path: "plain.txt", from: "server.pem", mark: "renamed" }];
    expect(askPaths(changes)).toEqual(["a.ts"]);
    const sent = askChanges(part("a.ts", "y") + part(".env", "KEY"), changes, "src");
    expect(sent?.data.prompt).toBe("Tell me what changed in `src` since my last commit, and what stands out. Not attached, because they may hold passwords or keys: `.env`, `plain.txt`.");
    expect(JSON.stringify(sent?.data.attachments)).not.toContain("KEY");
    expect(askChanges("", of(".env"), "")).toBeNull();
  });
  it("keeps within what the Agent takes, and says what is missing", () => {
    const big = "z".repeat(MAX_ASK_TEXT);
    const sent = askChanges(part("a.ts", "y") + part("big.ts", big) + part("c.ts", "y"), of("a.ts", "big.ts", "c.ts"), "");
    const attached = (s: typeof sent) => (s?.data.attachments as { text: string }[] | undefined)?.[0]?.text ?? "";
    const text = attached(sent);
    expect(text.length).toBeLessThanOrEqual(MAX_ASK_TEXT);
    expect(text).toContain("b/c.ts");
    expect(sent?.data.prompt).toContain("1 more changed file is not attached: too long, or not text.");
    const only = askChanges(part("big.ts", big), of("big.ts"), "");
    expect(attached(only).length).toBeLessThanOrEqual(MAX_ASK_TEXT);
    expect(only?.data.prompt).toContain("Only the first part of `big.ts` is attached.");
  });
});
