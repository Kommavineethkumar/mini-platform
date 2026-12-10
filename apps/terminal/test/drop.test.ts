// Drop files to paste paths (APP-TERM-12): reading a drop, quoting for each shell, and what is pasted and said.
import { describe, expect, it, vi } from "vitest";
import { dragLabel, dropPlan, fileUrlToPath, quoteFor, readDropped, shellKind, uriListPaths, type DropData } from "../src/drop";

/** A DataTransfer stand-in: `data` by type, and files that may or may not carry a native `path`. */
function dt(data: Record<string, string>, files: { name: string; path?: string }[] = []): DropData & { read: ReturnType<typeof vi.fn> } {
  const read = vi.fn();
  const fs = files.map((f) => Object.assign(Object.create({ text: read, arrayBuffer: read, stream: read, slice: read }), f) as unknown as File);
  return {
    read,
    getData: (t) => data[t] ?? "",
    files: fs,
    items: fs.map(() => ({ kind: "file" })),
    types: [...(fs.length ? ["Files"] : []), ...Object.keys(data)],
  };
}

describe("shellKind", () => {
  it("names the shell from the program the host reports", () => {
    expect(shellKind("/bin/zsh", "mac")).toBe("posix");
    expect(shellKind("/usr/local/bin/bash", "linux")).toBe("posix");
    expect(shellKind("/opt/homebrew/bin/fish", "mac")).toBe("fish");
    expect(shellKind("C:\\Program Files\\PowerShell\\7\\pwsh.exe", "win")).toBe("powershell");
    expect(shellKind("powershell.exe", "win")).toBe("powershell");
    expect(shellKind("C:\\Windows\\System32\\cmd.exe", "win")).toBe("cmd");
    expect(shellKind("C:\\Program Files\\Git\\bin\\bash.exe", "win")).toBe("posix");
  });
  it("falls back to the platform's usual shell when none is reported", () => {
    expect(shellKind(undefined, "mac")).toBe("posix");
    expect(shellKind("", "linux")).toBe("posix");
    expect(shellKind(null, "win")).toBe("powershell");
  });
});

describe("quoteFor", () => {
  it("leaves plain paths bare and single-quotes the rest in sh-like shells", () => {
    expect(quoteFor("/usr/local/bin/node", "posix")).toBe("/usr/local/bin/node");
    expect(quoteFor("/Users/sam/Docs/release notes.txt", "posix")).toBe("'/Users/sam/Docs/release notes.txt'");
    expect(quoteFor("/tmp/it's.txt", "posix")).toBe("'/tmp/it'\\''s.txt'");
    expect(quoteFor("/tmp/$HOME `x` !1 *.txt", "posix")).toBe("'/tmp/$HOME `x` !1 *.txt'");
    expect(quoteFor("/Users/sam/Café/日本語.txt", "posix")).toBe("'/Users/sam/Café/日本語.txt'");
    expect(quoteFor("-rf", "posix")).toBe("'-rf'");
    expect(quoteFor("=ls", "posix")).toBe("'=ls'");
  });
  it("escapes backslashes and quotes for fish", () => {
    expect(quoteFor("/tmp/a b", "fish")).toBe("'/tmp/a b'");
    expect(quoteFor("/tmp/it's\\x", "fish")).toBe("'/tmp/it\\'s\\\\x'");
  });
  it("doubles quotes for PowerShell, curly ones too, and uses backslashes on drives and shares", () => {
    expect(quoteFor("C:/Users/sam/notes.txt", "powershell")).toBe("C:\\Users\\sam\\notes.txt");
    expect(quoteFor("C:/Users/sam/my notes.txt", "powershell")).toBe("'C:\\Users\\sam\\my notes.txt'");
    expect(quoteFor("C:/it's ‘odd’.txt", "powershell")).toBe("'C:\\it''s ‘‘odd’’.txt'");
    expect(quoteFor("//server/share/a $b.txt", "powershell")).toBe("'\\\\server\\share\\a $b.txt'");
  });
  it("double-quotes for cmd when needed, and refuses a quote it cannot carry", () => {
    expect(quoteFor("C:/x/y.txt", "cmd")).toBe("C:\\x\\y.txt");
    expect(quoteFor("C:/a b&c.txt", "cmd")).toBe('"C:\\a b&c.txt"');
    expect(quoteFor('/tmp/a"b', "cmd")).toBeNull();
  });
  it("refuses a path with a control character in every shell", () => {
    for (const k of ["posix", "fish", "powershell", "cmd"] as const) {
      expect(quoteFor("/tmp/a\nrm -rf ~", k)).toBeNull();
      expect(quoteFor("/tmp/a\x1b[201~b", k)).toBeNull();
    }
  });
});

describe("file URLs", () => {
  it("decodes file URLs to paths, drives and shares included", () => {
    expect(fileUrlToPath("file:///Users/sam/release%20notes.txt")).toBe("/Users/sam/release notes.txt");
    expect(fileUrlToPath("file:///C:/Users/sam/x.txt")).toBe("C:/Users/sam/x.txt");
    expect(fileUrlToPath("file://server/share/x.txt")).toBe("//server/share/x.txt");
    expect(fileUrlToPath("https://example.com/a.png")).toBeNull();
    expect(fileUrlToPath("file:///")).toBeNull();
  });
  it("takes every file URL in a uri-list and skips comments and web links", () => {
    expect(uriListPaths("# from Files\r\nfile:///a/b.txt\r\nhttps://example.com/x\r\nfile:///c%C3%A9/d.txt\n")).toEqual(["/a/b.txt", "/cé/d.txt"]);
  });
});

describe("readDropped", () => {
  it("takes native paths from dropped files and never reads their contents", () => {
    const d = dt({}, [{ name: "a.txt", path: "/x/a.txt" }, { name: "b c.txt", path: "/x/b c.txt" }]);
    expect(readDropped(d)).toEqual({ paths: ["/x/a.txt", "/x/b c.txt"], skipped: 0, text: null });
    expect(d.read).not.toHaveBeenCalled();
  });
  it("takes file URLs from text/uri-list, once each", () => {
    const d = dt({ "text/uri-list": "file:///x/a.txt\nfile:///x/b%20c.txt", "text/plain": "/x/a.txt" }, [{ name: "a.txt", path: "/x/a.txt" }, { name: "b c.txt" }]);
    expect(readDropped(d)).toEqual({ paths: ["/x/a.txt", "/x/b c.txt"], skipped: 0, text: null });
  });
  it("takes a Mini download drag (a file URL and its path as text)", () => {
    const d = dt({ "text/uri-list": "file:///Users/sam/Downloads/report%202026.pdf", "text/plain": "/Users/sam/Downloads/report 2026.pdf", "application/x-mini-download": "{}" });
    expect(readDropped(d)).toEqual({ paths: ["/Users/sam/Downloads/report 2026.pdf"], skipped: 0, text: null });
  });
  it("takes text that is only file URLs as paths", () => {
    expect(readDropped(dt({ "text/plain": "file:///a/1.txt\nfile:///a/2.txt" })).paths).toEqual(["/a/1.txt", "/a/2.txt"]);
  });
  it("counts files the engine gives no path for, and pastes nothing for them", () => {
    const d = dt({}, [{ name: "photo.png" }, { name: "b.png" }]);
    expect(readDropped(d)).toEqual({ paths: [], skipped: 2, text: null });
    expect(d.read).not.toHaveBeenCalled();
  });
  it("keeps the paths it has and counts the ones it lacks", () => {
    expect(readDropped(dt({}, [{ name: "a", path: "/a" }, { name: "b" }]))).toEqual({ paths: ["/a"], skipped: 1, text: null });
  });
  it("leaves out a path with a control character", () => {
    expect(readDropped(dt({}, [{ name: "x", path: "/tmp/a\nb" }]))).toEqual({ paths: [], skipped: 1, text: null });
  });
  it("hands plain text on as text, and a link as its text", () => {
    expect(readDropped(dt({ "text/plain": "echo hi", "text/html": "<b>echo hi</b>" }))).toEqual({ paths: [], skipped: 0, text: "echo hi" });
    expect(readDropped(dt({ "text/uri-list": "https://example.com/", "text/plain": "https://example.com/" })).text).toBe("https://example.com/");
  });
  it("says a picture from a page with no text has nothing to paste", () => {
    expect(readDropped(dt({ "text/uri-list": "https://example.com/cat.png" }))).toEqual({ paths: [], skipped: 1, text: null });
    expect(readDropped(null)).toEqual({ paths: [], skipped: 0, text: null });
  });
  it("survives an engine that throws on getData", () => {
    const d: DropData = { getData: () => { throw new Error("protected"); }, files: [], items: [], types: ["text/plain"] };
    expect(readDropped(d)).toEqual({ paths: [], skipped: 1, text: null });
  });
});

describe("dragLabel", () => {
  it("says what a drop will do from the types alone", () => {
    expect(dragLabel(dt({}, [{ name: "a" }]))).toBe("Drop to paste path");
    expect(dragLabel(dt({}, [{ name: "a" }, { name: "b" }]))).toBe("Drop to paste paths");
    expect(dragLabel({ types: ["Files"], items: [] })).toBe("Drop to paste path");
    expect(dragLabel(dt({ "text/uri-list": "x" }))).toBe("Drop to paste");
    expect(dragLabel(dt({ "text/plain": "x" }))).toBe("Drop to paste text");
    expect(dragLabel(dt({ "application/x-mini-desk-pane": "{}" }))).toBeNull();
    expect(dragLabel(null)).toBeNull();
  });
});

describe("dropPlan", () => {
  it("pastes quoted paths separated by spaces, never with Enter", () => {
    const p = dropPlan({ paths: ["/Users/sam/Docs/release notes.txt", "/tmp/a.txt"], skipped: 0, text: null }, "posix");
    expect(p).toEqual({ text: "'/Users/sam/Docs/release notes.txt' /tmp/a.txt", note: "2 paths pasted, quoted for the shell" });
    expect(p.text).not.toMatch(/[\r\n]/);
    expect(dropPlan({ paths: ["/a b"], skipped: 0, text: null }, "posix").note).toBe("Path pasted, quoted for the shell");
  });
  it("says what was left out", () => {
    expect(dropPlan({ paths: ["/a"], skipped: 1, text: null }, "posix").note).toBe("Path pasted, quoted for the shell · 1 item had no file path here and was left out");
    expect(dropPlan({ paths: ["/a", '/b"c'], skipped: 1, text: null }, "cmd").note).toBe("Path pasted, quoted for the shell · 2 items had no file path here and were left out");
  });
  it("pastes nothing and says so when nothing has a path", () => {
    expect(dropPlan({ paths: [], skipped: 1, text: null }, "posix")).toEqual({ text: null, note: "Nothing pasted: that has no file path on this computer" });
    expect(dropPlan({ paths: [], skipped: 3, text: null }, "posix")).toEqual({ text: null, note: "Nothing pasted: those items have no file path on this computer" });
    expect(dropPlan({ paths: [], skipped: 0, text: null }, "posix")).toEqual({ text: null, note: "Nothing to paste from that drop" });
  });
  it("passes plain text through untouched, as a normal paste with nothing said", () => {
    expect(dropPlan({ paths: [], skipped: 0, text: "ls -la\npwd" }, "posix")).toEqual({ text: "ls -la\npwd", note: null });
  });
});
