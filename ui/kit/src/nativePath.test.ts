import { describe, expect, it } from "vitest";
import { csvForSaving, examplePath, fileNameProblem, isSystemClutter, isWindowsPath, keepLineEndings, pathName, tidyPath, tildePath, unquotePath, usesCrlf } from "./nativePath";

describe("paths as people read them, Windows and Unix side by side", () => {
  it("knows a Windows path from any other", () => {
    for (const p of ["C:\\Users\\pat", "c:/x", "C:", "\\\\server\\share", "\\\\?\\C:\\x", "/C:/Users"]) expect(isWindowsPath(p), p).toBe(true);
    for (const p of ["/Users/pat", "~/code", "src/app.ts", "/c/Users/pat", "", "a:b", "note: x"]) expect(isWindowsPath(p), p).toBe(false);
  });

  it("drops the long-path prefix, mixed slashes and doubled slashes", () => {
    expect(tidyPath("\\\\?\\C:\\Users\\Pat\\mini")).toBe("C:\\Users\\Pat\\mini");
    expect(tidyPath("\\\\?\\UNC\\nas\\work\\mini")).toBe("\\\\nas\\work\\mini");
    expect(tidyPath("C:\\Users\\Pat/mini//src\\\\a.ts")).toBe("C:\\Users\\Pat\\mini\\src\\a.ts");
    expect(tidyPath("/C:/Users/Pat")).toBe("C:\\Users\\Pat");
    expect(tidyPath("c:")).toBe("C:\\");
    expect(tidyPath("\\\\nas\\work")).toBe("\\\\nas\\work");
  });

  it("leaves Unix and relative paths alone, a backslash in a name included", () => {
    for (const p of ["/Users/pat/mini", "/home/pat//x", "~/code", "src/app.ts", "/tmp/a\\b", ""]) expect(tidyPath(p)).toBe(p);
  });

  it("names the last folder", () => {
    expect(pathName("C:\\Users\\pat\\code\\mini")).toBe("mini");
    expect(pathName("\\\\?\\C:\\Users\\pat\\mini\\")).toBe("mini");
    expect(pathName("C:\\")).toBe("C:\\");
    expect(pathName("/home/pat/mini/")).toBe("mini");
    expect(pathName("/tmp/a\\b")).toBe("a\\b");
    expect(pathName("/")).toBe("/");
  });

  it("shortens the home folder", () => {
    expect(tildePath("\\\\?\\C:\\Users\\Pat\\mini", "c:\\users\\pat")).toBe("~\\mini");
    expect(tildePath("C:\\Users\\Patricia\\mini", "C:\\Users\\Pat")).toBe("C:\\Users\\Patricia\\mini");
    expect(tildePath("/home/pat/mini", "/home/pat")).toBe("~/mini");
    expect(tildePath("/home/patricia", "/home/pat")).toBe("/home/patricia");
    expect(tildePath("/home/pat", "/home/pat/")).toBe("~");
  });

  it("writes examples and reads quoted paths for each system", () => {
    expect(examplePath("~/projects/mini", "windows")).toBe("C:\\Users\\you\\projects\\mini");
    expect(examplePath("/Users/you/builds/notes.minipkg", "windows")).toBe("C:\\Users\\you\\builds\\notes.minipkg");
    expect(examplePath("~/projects/mini", "mac")).toBe("~/projects/mini");
    expect(examplePath("~/projects/mini", "linux")).toBe("~/projects/mini");
    expect(unquotePath('  "C:\\My files\\a.minipkg" ')).toBe("C:\\My files\\a.minipkg");
    expect(unquotePath('"/tmp/a"')).toBe('"/tmp/a"');
  });
});

describe("file names Windows refuses", () => {
  it("says why in words, on Windows only", () => {
    expect(fileNameProblem("plan 10:30.md", "windows")).toBe("Windows does not allow : in a name. Try a dash instead.");
    expect(fileNameProblem("what?.txt", "windows")).toContain("?");
    expect(fileNameProblem("notes.", "windows")).toBe("On Windows a name cannot end with a dot or a space.");
    expect(fileNameProblem("aux.txt", "windows")).toBe("Windows keeps the name AUX for itself. Pick another name.");
    for (const ok of ["notes.md", "console.log", ".gitignore", "com10", "a, b (1).txt"]) expect(fileNameProblem(ok, "windows"), ok).toBeNull();
    for (const p of ["mac", "linux", "other"]) expect(fileNameProblem("plan 10:30?.md", p)).toBeNull();
  });

  it("knows the files Explorer hides", () => {
    for (const n of ["desktop.ini", "Thumbs.db", "$RECYCLE.BIN", "System Volume Information", "NTUSER.DAT"]) expect(isSystemClutter(n, "windows"), n).toBe(true);
    for (const n of ["desktop.ini.md", "thumbs", "notes.md"]) expect(isSystemClutter(n, "windows"), n).toBe(false);
    expect(isSystemClutter("desktop.ini", "mac")).toBe(false);
  });

  it("marks a CSV as UTF-8 for Excel on Windows, once", () => {
    expect(csvForSaving("name\nZoë", "windows")).toBe("\ufeffname\nZoë");
    expect(csvForSaving("\ufeffname", "windows")).toBe("\ufeffname");
    expect(csvForSaving("name", "mac")).toBe("name");
  });
});

describe("line endings", () => {
  it("knows a CRLF file and gives it its line endings back on Windows", () => {
    expect(usesCrlf("a\r\nb\r\n")).toBe(true);
    expect(usesCrlf("a\nb\r\nc\n")).toBe(false);
    expect(usesCrlf("one line")).toBe(false);
    expect(keepLineEndings("a\nB\n", "a\r\nb\r\n", "windows")).toBe("a\r\nB\r\n");
    expect(keepLineEndings("a\r\nB\n", "a\r\nb\r\n", "windows")).toBe("a\r\nB\r\n");
    expect(keepLineEndings("a\nB\n", "a\nb\n", "windows")).toBe("a\nB\n");
    expect(keepLineEndings("a\nB\n", "a\r\nb\r\n", "mac")).toBe("a\nB\n");
  });
});
