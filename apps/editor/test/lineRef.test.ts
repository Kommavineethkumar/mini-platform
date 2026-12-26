import { describe, expect, it } from "vitest";
import { filesAt, findFiles, parseLineRef } from "../src/lineRef";
import { WORKSPACE } from "../src/paths";

const paths = (hits: { path: string }[]) => hits.map((h) => h.path);

describe("reading a place in a file", () => {
  it.each([
    ["src/a.ts:12", { path: "src/a.ts", line: 12 }],
    ["src/a.ts:12:5", { path: "src/a.ts", line: 12, column: 5 }],
    ["  src/a.ts:12:  ", { path: "src/a.ts", line: 12 }],
    ["src/a.ts:12-18", { path: "src/a.ts", line: 12 }],
    ["src/a.ts:12–18", { path: "src/a.ts", line: 12 }],
    ["src/a.ts:12:5 - error TS2322: Type 'string' is not assignable", { path: "src/a.ts", line: 12, column: 5 }],
    ["src/a.c:7:3: warning: unused variable 'x' [-Wunused]", { path: "src/a.c", line: 7, column: 3 }],
    ["a.ts(12,5)", { path: "a.ts", line: 12, column: 5 }],
    ["a.ts(12)", { path: "a.ts", line: 12 }],
    ["src/a.ts(12,5): error TS2322: no", { path: "src/a.ts", line: 12, column: 5 }],
    ["src/a.ts line 12", { path: "src/a.ts", line: 12 }],
    ["src/a.ts, line 12", { path: "src/a.ts", line: 12 }],
    ["src/a.ts on line 12, column 5", { path: "src/a.ts", line: 12, column: 5 }],
    ["src/a.ts lines 12-18", { path: "src/a.ts", line: 12 }],
    ['File "src/a.py", line 12', { path: "src/a.py", line: 12 }],
    ['  File "/home/me/work/src/a.py", line 12, in <module>', { path: "/home/me/work/src/a.py", line: 12 }],
    ["./src/a.ts#L12", { path: "src/a.ts", line: 12 }],
    ["src/a.ts#L12-L18", { path: "src/a.ts", line: 12 }],
    ["src/a.ts#L12C5", { path: "src/a.ts", line: 12, column: 5 }],
    ["../../src/a.ts:12", { path: "src/a.ts", line: 12 }],
    ["`src/a.ts:12`", { path: "src/a.ts", line: 12 }],
    ['"src/a.ts":12', { path: "src/a.ts", line: 12 }],
    ["(src/a.ts:12:5)", { path: "src/a.ts", line: 12, column: 5 }],
    ["at main (src/a.ts:12:5)", { path: "src/a.ts", line: 12, column: 5 }],
    ["    at file:///home/me/work/src/a.ts:12:5", { path: "/home/me/work/src/a.ts", line: 12, column: 5 }],
    ["--> src/main.rs:12:5", { path: "src/main.rs", line: 12, column: 5 }],
    ["file:///home/me/my%20work/a.ts", { path: "/home/me/my work/a.ts" }],
    ["C:\\work\\src\\a.ts:12:5", { path: "C:/work/src/a.ts", line: 12, column: 5 }],
    ["src\\a.ts:12", { path: "src/a.ts", line: 12 }],
    [`${WORKSPACE}/src/a.ts:12`, { path: "src/a.ts", line: 12 }],
    ["[id]/page.tsx(9)", { path: "[id]/page.tsx", line: 9 }],
    ["see src/a.ts:12.", { path: "see src/a.ts", line: 12 }],
    [":12", { path: "", line: 12 }],
    [":12:5", { path: "", line: 12, column: 5 }],
    ["src/a.ts:0", { path: "src/a.ts", line: 1 }],
    ["Makefile:3", { path: "Makefile", line: 3 }],
    ["app/[id]/page.tsx:9", { path: "app/[id]/page.tsx", line: 9 }],
    ["app/(site)/page.tsx:9", { path: "app/(site)/page.tsx", line: 9 }],
  ])("reads %s", (text, want) => { expect(parseLineRef(text)).toEqual(want); });

  it("reads the first line of a longer paste that says anything", () => {
    expect(parseLineRef("\n\nsrc/a.ts:12\nsrc/b.ts:9")).toEqual({ path: "src/a.ts", line: 12 });
  });

  it.each(["src/a.ts", "a b.md", "line 12", "12", "report 2024", "a:b.txt", "notes (2).md", "notes(2).md", "[id].tsx", "pages/line.ts", ":", "C:/work/a.ts", "app/(site)/page.tsx", "file.ts"])("finds no line in %s", (text) => {
    expect(parseLineRef(text)).toEqual({ path: text });
  });

  it("never throws on odd text", () => {
    for (const text of ["", "   ", "\\", "((((", "file://%zz", "::::", '"', "at ()", "#L", ":0"]) expect(() => findFiles(["a.ts"], text)).not.toThrow();
  });
});

describe("finding the file", () => {
  const files = ["a.ts", "src/a.ts", "apps/web/src/a.ts", "src/ab.ts", "docs/src/a.ts.md", "Src/Upper.ts"];

  it("puts the very file first, then ones that end in the path", () => {
    expect(paths(findFiles(files, "src/a.ts:12")).slice(0, 2)).toEqual(["src/a.ts", "apps/web/src/a.ts"]);
    expect(findFiles(files, "src/a.ts:12")[0]).toMatchObject({ line: 12 });
    expect(findFiles(files, "src/a.ts:12:5")[0]).toMatchObject({ line: 12, column: 5 });
  });

  it("finds a file by its full path, the one that shares the most first", () => {
    expect(paths(findFiles(files, "/home/me/work/src/a.ts:12"))).toEqual(["src/a.ts", "a.ts"]);
    expect(paths(findFiles(files, "/home/me/work/src/ab.ts"))).toEqual(["src/ab.ts"]);
    expect(findFiles(files, "/etc/hosts")).toEqual([]);
  });

  it("finds a Windows path whatever its letter case", () => {
    expect(paths(findFiles(files, "c:\\work\\src\\upper.ts:3"))).toEqual(["Src/Upper.ts"]);
  });

  it("finds a file by part of its name with a line", () => {
    expect(findFiles(files, "ab:7")[0]).toMatchObject({ path: "src/ab.ts", line: 7 });
  });

  it("finds a path printed by a tool that ran one folder further out", () => {
    expect(paths(filesAt(["src/a.ts"], "work/src/a.ts"))).toEqual(["src/a.ts"]);
  });

  it("still finds a name that holds a colon, as itself", () => {
    const odd = ["notes:12", "notes.md", "std::vec.md"];
    const hits = findFiles(odd, "notes:12");
    expect(hits[0]).toMatchObject({ path: "notes:12" });
    expect(hits[0]?.line).toBeUndefined();
    expect(hits.some((h) => h.path === "notes.md" && h.line === 12)).toBe(true);
    expect(paths(findFiles(odd, "std::vec"))).toEqual(["std::vec.md"]);
  });

  it(":12 is the file in front, and nothing without one", () => {
    expect(findFiles(files, ":12", "src/ab.ts")).toEqual([{ path: "src/ab.ts", score: 0, positions: [], line: 12 }]);
    expect(findFiles(files, ":12")).toEqual([]);
  });

  it("finds the file after the words of a sentence", () => {
    expect(findFiles(files, "Error in src/ab.ts:12")[0]).toMatchObject({ path: "src/ab.ts", line: 12 });
  });

  it("ranks an ordinary name as before", () => {
    expect(findFiles(files, "ab")[0]).toMatchObject({ path: "src/ab.ts" });
    expect(findFiles(files, "ab")[0]?.line).toBeUndefined();
  });
});
