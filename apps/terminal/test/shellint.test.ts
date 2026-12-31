import { describe, expect, it } from "vitest";
import { CommandMarks, findFileLinks, jumpTarget, parseOsc133, parseOsc7, resolvePath } from "../src/shellint";

describe("OSC 133", () => {
  it("parses the four marks and the exit code", () => {
    expect(parseOsc133("A")).toEqual({ kind: "promptStart" });
    expect(parseOsc133("B")).toEqual({ kind: "commandStart" });
    expect(parseOsc133("C")).toEqual({ kind: "commandExecuted" });
    expect(parseOsc133("D;2")).toEqual({ kind: "commandFinished", exitCode: 2 });
    expect(parseOsc133("D")).toEqual({ kind: "commandFinished", exitCode: null });
    expect(parseOsc133("D;aid=4")).toEqual({ kind: "commandFinished", exitCode: null });
    expect(parseOsc133("Z")).toBeNull();
  });
  it("records finished commands at their prompt line", () => {
    const m = new CommandMarks();
    m.feed({ kind: "promptStart" }, 3);
    m.feed({ kind: "commandStart" }, 3);
    m.feed({ kind: "commandExecuted" }, 3);
    expect(m.running).toBe(true);
    const r = m.feed({ kind: "commandFinished", exitCode: 1 }, 9, 100);
    expect(r).toEqual({ line: 3, exitCode: 1, at: 100 });
    expect(m.lastExit).toBe(1);
    expect(m.running).toBe(false);
    // A D without a prompt or a command (some shells send one at startup) is not a command.
    expect(m.feed({ kind: "commandFinished", exitCode: 0 }, 12)).toBeNull();
    m.feed({ kind: "promptStart" }, 10);
    expect(m.jump(20, -1)).toBe(10);
    expect(m.jump(5, 1)).toBe(10);
    expect(m.jump(3, -1)).toBeNull();
  });
  it("jumps between prompt lines", () => {
    expect(jumpTarget([30, 10, 20], 25, -1)).toBe(20);
    expect(jumpTarget([30, 10, 20], 25, 1)).toBe(30);
    expect(jumpTarget([10], 10, -1)).toBeNull();
    expect(jumpTarget([], 0, 1)).toBeNull();
  });
});

describe("OSC 7", () => {
  it("decodes local folders and refuses other hosts", () => {
    expect(parseOsc7("file://mac.local/Users/v/my%20dir")).toBe("/Users/v/my dir");
    expect(parseOsc7("file:///tmp")).toBe("/tmp");
    expect(parseOsc7("file://other/tmp", "mac.local")).toBeNull();
    expect(parseOsc7("file://localhost/tmp", "mac.local")).toBe("/tmp");
    expect(parseOsc7("http://x/y")).toBeNull();
    expect(parseOsc7("file://h/%E0%A4%A")).toBeNull();
  });
});

describe("file links", () => {
  const paths = (s: string) => findFileLinks(s).map((l) => [l.path, l.line, l.col]);
  it("finds compiler and test-runner references", () => {
    expect(paths("src/app.ts:12:4 - error TS2322")).toEqual([["src/app.ts", 12, 4]]);
    expect(paths("  at Object.<anonymous> (/Users/v/x/test.js:88:13)")).toEqual([["/Users/v/x/test.js", 88, 13]]);
    expect(paths("error[E0308]: --> crates/mini-caps/src/git.rs:246:20")).toEqual([["crates/mini-caps/src/git.rs", 246, 20]]);
    expect(paths("File ./tools/run.py:3 failed")).toEqual([["./tools/run.py", 3, undefined]]);
    expect(paths("C:/x Foo.cs(10,5): warning")).toEqual([["Foo.cs", 10, 5]]);
    expect(paths("see lib/mod.go")).toEqual([["lib/mod.go", undefined, undefined]]);
  });
  it("skips URLs, versions and bare names without a line", () => {
    expect(paths("open https://example.com/a/b.html:80 now")).toEqual([]);
    expect(paths("node v20.11.1 and npm 10.2.4")).toEqual([]);
    expect(paths("wrote notes.txt")).toEqual([]);
    expect(paths("wrote notes.txt:4")).toEqual([["notes.txt", 4, undefined]]);
  });
  it("reads folders with brackets and letters of any language whole, never the rest as a path from the top of the disk", () => {
    expect(paths("./src/app/[id]/page.tsx:12:3")).toEqual([["./src/app/[id]/page.tsx", 12, 3]]);
    expect(paths("src/app/(shop)/[[...slug]]/page.tsx(12,3): error TS2322")).toEqual([["src/app/(shop)/[[...slug]]/page.tsx", 12, 3]]);
    expect(paths("routes/users.$id.tsx:3")).toEqual([["routes/users.$id.tsx", 3, undefined]]);
    expect(paths("src/café/menü.ts:3")).toEqual([["src/café/menü.ts", 3, undefined]]);
    expect(paths("[src/a.ts:3] (src/b.ts:4)")).toEqual([["src/a.ts", 3, undefined], ["src/b.ts", 4, undefined]]);
    expect(paths("https://x.example/[a]/b.html:3")).toEqual([]);
  });
  it("reads a line said in words, and files known by a whole name", () => {
    expect(paths('  File "/w/app/x.py", line 12, in <module>')).toEqual([["/w/app/x.py", 12, undefined]]);
    expect(paths("PHP Fatal error: no in /a/b.php on line 7")).toEqual([["/a/b.php", 7, undefined]]);
    expect(paths("Makefile:12: *** missing separator.")).toEqual([["Makefile", 12, undefined]]);
    expect(paths("profile:3 file:4")).toEqual([]);
  });
  it("reads a full path through a folder with a space, when the shell is in it", () => {
    const cwd = "/Users/pat/My Project/web", text = "at /Users/pat/My Project/api/a.ts:3:1 !";
    const [l] = findFileLinks(text, { cwd });
    expect([l.path, l.line, text.slice(l.start, l.end)]).toEqual(["/Users/pat/My Project/api/a.ts", 3, "/Users/pat/My Project/api/a.ts:3:1"]);
    expect(findFileLinks("C:\\Users\\Pat S\\b.ts:3", { windows: true, cwd: "C:\\Users\\Pat S" })[0]?.path).toBe("C:\\Users\\Pat S\\b.ts");
  });
  it("gives columns that cover the link text", () => {
    const line = "x src/a.ts:1:2 y";
    const [l] = findFileLinks(line);
    expect(line.slice(l.start, l.end)).toBe("src/a.ts:1:2");
  });
  it("resolves against the shell's folder", () => {
    expect(resolvePath("src/a.ts", "/w/proj")).toBe("/w/proj/src/a.ts");
    expect(resolvePath("../b/c.ts", "/w/proj/")).toBe("/w/b/c.ts");
    expect(resolvePath("/abs/x.rs", "/w")).toBe("/abs/x.rs");
    expect(resolvePath("~/n.md", "/w", "/Users/v")).toBe("/Users/v/n.md");
  });
});
