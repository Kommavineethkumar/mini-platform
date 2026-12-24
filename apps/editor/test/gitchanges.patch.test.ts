// Changes since your last commit (Labs, `labsGitChanges`): patches read, and the last commit's text worked out from them. The
// patches come from git itself (as the host runs it), in a folder of the test's own, so the text can be held against `git show`.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collapse, diffLines, diffStats } from "../src/diff";
import { breaksChanged, firstLine, patchOf, readPatch, rowsOf, takeOut, textBefore } from "../src/gitchanges/patch";

let dir = "";
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (...args: string[]): string => execFileSync("git", ["-C", dir, "-c", "core.quotepath=off", ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const put = (path: string, text: string | Uint8Array) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
const disk = (path: string) => readFileSync(join(dir, path), "utf8");
const commit = () => { git("add", "-A"); git("commit", "-qm", "x"); };
const patch = (context = 3, ...more: string[]) => git("diff", "--no-color", "--no-ext-diff", "-M", "HEAD", `-U${context}`, ...more, "--");
const was = (path: string) => textBefore(disk(path), patchOf(readPatch(patch()), path));

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "ed-git-")); git("init", "-q"); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** The same answers each run. */
const random = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

describe("the last commit's text, from the file on disk and git's patch", () => {
  it("is exact for hundreds of made-up edits: line breaks of both kinds, missing last breaks, empty files, any context", () => {
    const next = random(7), pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
    const line = () => pick(["", "a", "b", "  c", "- d", "+ e", "-- f", "++ g", "@@ -1 +1 @@", "diff --git a/x b/x", "\\ No newline", "é ✓", "tab\there"]);
    const text = (n: number) => { const br = pick(["\n", "\r\n"]); return Array.from({ length: n }, line).join(br) + (next() < 0.7 && n ? br : ""); };
    for (let round = 0; round < 40; round++) {
      const names = ["one.txt", "two words.txt", "drei.txt"], first = names.map(() => text(Math.floor(next() * 30)));
      names.forEach((n, i) => { put(n, first[i] ?? ""); });
      git("add", "-A"); git("commit", "-qm", "x", "--allow-empty");
      names.forEach((n, i) => {
        const br = (first[i] ?? "").includes("\r\n") ? "\r\n" : "\n", lines = (first[i] ?? "").split(br);
        for (let k = Math.floor(next() * 4); k >= 0; k--) { const at = Math.floor(next() * (lines.length + 1)); next() < 0.5 ? lines.splice(at, Math.floor(next() * 3)) : lines.splice(at, Math.floor(next() * 2), line(), line()); }
        put(n, next() < 0.1 ? text(5) : lines.join(br));
      });
      const context = round % 4, files = readPatch(patch(context));
      names.forEach((n, i) => { expect(textBefore(disk(n), patchOf(files, n)), `round ${round}, ${n}, context ${context}`).toBe(first[i]); });
    }
  }, 60_000);

  it("holds for one edit, at the top, in the middle and at the end", () => {
    const text = Array.from({ length: 40 }, (_, i) => `line ${i}\n`).join("");
    put("a.ts", text); commit();
    for (const [from, to] of [["line 0\n", ""], ["line 20\n", "x\ny\n"], ["line 39\n", "line 39"], ["line 39\n", "line 39\nmore\n"]] as const) { put("a.ts", text.replace(from, to)); expect(was("a.ts")).toBe(text); }
  });

  it("follows a file git renamed, changed or not, and one with odd letters in its name", () => {
    const text = Array.from({ length: 12 }, (_, i) => `row ${i}\n`).join("");
    const other = text.replace(/row/g, "col");
    put("old name.txt", text); put('say "hi"\t\\ é.txt', other); put("a/b/a.txt", text); commit();
    git("mv", "old name.txt", "new näme.txt"); git("mv", 'say "hi"\t\\ é.txt', 'say "bye"\n.txt');
    expect(was("new näme.txt")).toBe(text);
    put("new näme.txt", text.replace("row 3", "ROW 3")); put('say "bye"\n.txt', `${other}more\n`); put("a/b/a.txt", text.replace("row 0\n", ""));
    expect(was("new näme.txt")).toBe(text);
    expect(was('say "bye"\n.txt')).toBe(other);
    expect(was("a/b/a.txt")).toBe(text);
    expect(readPatch(patch()).find((f) => f.now === "new näme.txt")?.old).toBe("old name.txt");
    // `b/a.txt` is not `a/b/a.txt`, though one ends as the other.
    expect(patchOf(readPatch(patch()), "b.txt")).toEqual({});
  });

  it("reads names with git's letters changed or left out by a setting", () => {
    put("a/x y.txt", "1\n2\n"); commit(); put("a/x y.txt", "1\nTWO\n");
    for (const set of ["diff.noprefix=true", "diff.mnemonicPrefix=true"]) {
      const p = git("-c", set, "diff", "HEAD", "--");
      expect(textBefore(disk("a/x y.txt"), patchOf(readPatch(p), "a/x y.txt")), set).toBe("1\n2\n");
    }
  });

  it("says a new file is new, gives a deleted one back whole, and knows both when git forgot a file that is still there", () => {
    put("gone.txt", "a\r\nb"); put("kept.txt", "one\ntwo\n"); put("empty.txt", ""); commit();
    put("fresh.txt", "hello\n"); git("add", "fresh.txt"); rmSync(join(dir, "gone.txt")); rmSync(join(dir, "empty.txt")); git("rm", "-q", "--cached", "kept.txt");
    const files = readPatch(patch());
    expect(was("fresh.txt")).toBe("new");
    expect(textBefore("", patchOf(files, "gone.txt"))).toBe("a\r\nb");
    expect(textBefore("", patchOf(files, "empty.txt"))).toBe("");
    put("kept.txt", "one\nTWO\n");
    expect(was("kept.txt")).toBe("one\ntwo\n");
  });

  it("tells a file of which only the permissions changed", () => {
    put("run.sh", "x\n"); commit(); chmodSync(join(dir, "run.sh"), 0o755);
    expect(readPatch(patch())[0]).toMatchObject({ mode: true, hunks: [] });
    expect(was("run.sh")).toBe("x\n");
  });

  it("gives nothing for a file that is no text, a patch that was cut, or a text that moved on meanwhile", () => {
    put("pic.bin", new Uint8Array([0, 1, 2, 0])); put("a.txt", "1\n2\n3\n4\n5\n6\n7\n8\n9\n"); put("latin.txt", new Uint8Array([0x63, 0x61, 0x66, 0xe9, 10])); commit();
    put("pic.bin", new Uint8Array([0, 9, 0])); put("a.txt", "1\n2\n3\n4\nfive\n6\n7\n8\n9\n"); put("latin.txt", "café\n");
    const all = patch(), files = readPatch(all);
    expect(patchOf(files, "pic.bin").now?.binary).toBe(true);
    expect(textBefore("", patchOf(files, "pic.bin"))).toBeNull();
    expect(textBefore(disk("latin.txt"), patchOf(files, "latin.txt"))).toBeNull();
    const a = patchOf(files, "a.txt").now;
    if (!a) throw new Error("no patch");
    expect(takeOut(disk("a.txt"), a)).toBe("1\n2\n3\n4\n5\n6\n7\n8\n9\n");
    for (const moved of ["1\n2\n3\n4\nFIVE\n6\n7\n8\n9\n", "0\n1\n2\n3\n4\nfive\n6\n7\n8\n9\n", "1\n2\n3\n", ""]) expect(takeOut(moved, a), moved).toBeNull();
    for (let n = a.text.length; n > 0; n--) for (const f of readPatch(a.text.slice(0, n), true)) expect(takeOut(disk("a.txt"), f)).toBeNull();
  });

  it("goes by the lines when git writes Windows line breaks to disk and keeps plain ones", () => {
    git("config", "core.autocrlf", "true"); put("w.txt", "one\r\ntwo\r\nthree\r\n"); commit(); put("w.txt", "one\r\nTWO\r\nthree\r\n");
    expect(String(was("w.txt")).replace(/\r/g, "")).toBe("one\ntwo\nthree\n");
  });
});

describe("rows and places", () => {
  it("reads as the Diff view's own comparison does, stretches that did not change counted", () => {
    const text = Array.from({ length: 60 }, (_, i) => `line ${i}`), now = [...text];
    now.splice(50, 1); now.splice(20, 1, "twenty", "and more"); now.splice(2, 0, "new");
    put("a.ts", `${text.join("\n")}\n`); commit(); put("a.ts", `${now.join("\n")}\n`);
    const [f] = readPatch(patch());
    if (!f) throw new Error("no patch");
    const own = collapse(diffLines(text.join("\n"), now.join("\n")));
    expect(rowsOf(f, now.length)).toEqual(own);
    expect(diffStats(rowsOf(f))).toEqual({ added: 3, removed: 2 });
    expect(firstLine(f)).toBe(3);
  });

  it("names the first line that changed, where lines went too, at the top and in an emptied file", () => {
    put("a.ts", "1\n2\n3\n"); commit();
    const at = (text: string) => { put("a.ts", text); return firstLine(readPatch(patch())[0]); };
    expect(at("1\n2\n")).toBe(3);
    expect(at("2\n3\n")).toBe(1);
    expect(at("")).toBe(1);
    expect(at("1\n2\n3\n4\n")).toBe(4);
    expect(firstLine(undefined)).toBeUndefined();
  });

  it("tells a file whose line breaks alone went from one kind to the other", () => {
    put("a.txt", "1\n2\n"); commit(); put("a.txt", "1\r\n2\r\n");
    const [f] = readPatch(patch());
    expect(f && breaksChanged(f)).toBe(true);
    put("a.txt", "1\n3\n");
    const [g] = readPatch(patch());
    expect(g && breaksChanged(g)).toBe(false);
  });

  it("reads the host's own patch for a file git does not know yet, an empty one too, and one after a part that was cut", () => {
    const fresh = (path: string, n: number, body: string) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${n} @@\n${body}`;
    const files = readPatch(`${fresh("my notes.md", 2, "+# Hi\n+there\n\\ No newline at end of file\n")}${fresh("e", 0, "")}`);
    expect(files.map((f) => [f.now, f.added, f.cut])).toEqual([["b/my notes.md", true, false], ["b/e", true, false]]);
    expect(rowsOf(files[0] as never)).toEqual([{ kind: "add", b: 1, text: "# Hi" }, { kind: "add", b: 2, text: "there" }]);
    expect(readPatch("")).toEqual([]);
  });
});
