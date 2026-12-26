import { describe, expect, it } from "vitest";
import { applyDownload, storable, type Download } from "./downloads";
import { appFor, appForDownload, canKeep, keepProblem, keptLine, mimeFor, placeFor, placeLine, readFolder, readKeepId, readKept, readKeptPath } from "./keepDownload";

const row = (over: Partial<Download> = {}): Download => ({ id: "d1", name: "q3.csv", url: "https://a.test/q3.csv", path: "/home/me/Downloads/q3.csv", state: "completed", startedAt: 1, tabId: "t1", keepId: "kd_0011223344", ...over });
const project = (folder?: string) => ({ name: "Launch", color: "", ids: new Set(["t1"]), pages: [], ...(folder ? { folder } : {}) });

describe("which app a download opens in", () => {
  it("goes by the ending", () => {
    for (const n of ["a.csv", "a.TSV", "a.b.xlsx"]) expect(appFor(n), n).toBe("tables");
    expect(appFor("Report (1).PDF")).toBe("reader");
    for (const n of ["a.txt", "notes.md", "a.json", "main.py", "x.tsx", "page.html"]) expect(appFor(n), n).toBe("editor");
    for (const n of ["a.png", "a.zip", "a.docx", "a.xls", "README", ".bashrc", "csv", "a.", ""]) expect(appFor(n), n).toBe("files");
  });
  it("never opens anything that can run", () => {
    for (const e of ["exe", "msi", "bat", "cmd", "com", "scr", "ps1", "vbs", "js", "jse", "jar", "lnk", "hta", "sh", "bash", "zsh", "fish", "command", "pkg", "dmg", "iso", "img", "deb", "rpm", "appimage", "apk", "xlsm", "xltm", "xlam", "xlsb", "docm", "pptm", "scpt", "desktop", "reg"]) {
      expect(appFor(`report.${e}`), e).toBe("files");
      expect(appFor(`report.pdf.${e}`), e).toBe("files");
    }
  });
  it("believes the file on disk over the name shown", () => {
    expect(appForDownload(row({ name: "q3.csv", path: "/d/q3.csv.exe" }))).toBe("files");
    expect(appForDownload(row({ path: undefined }))).toBe("tables");
  });
  it("says a type only the named app takes", () => {
    expect([mimeFor("a.csv"), mimeFor("a.tsv"), mimeFor("a.xlsx"), mimeFor("a.pdf"), mimeFor("a.rs"), mimeFor("a.zip")])
      .toEqual(["application/csv", "application/tab-separated-values", undefined, "application/pdf", "text/plain", undefined]);
  });
});

describe("where the copy goes", () => {
  it("is the project's folder for a page in it, else downloads", () => {
    expect(placeLine(placeFor(row(), project("marketing")))).toBe("Keeps a copy in Launch, in marketing/downloads");
    const plain = { folder: "downloads" };
    expect(placeFor(row(), null)).toEqual(plain);
    expect(placeFor(row(), project())).toEqual(plain);
    expect(placeFor(row({ tabId: "t2" }), project("marketing"))).toEqual(plain);
    for (const bad of ["../up", "/etc", ".git", "~/x"]) expect(placeFor(row(), project(bad)), bad).toEqual(plain);
    expect(placeFor(row({ name: "a.pdf", path: "/d/a.pdf" }), null)).toEqual({ folder: "PDFs" });
    expect(placeFor(row({ name: "a.pdf", path: "/d/a.pdf" }), project("marketing")).folder).toBe("marketing/downloads");
    expect(placeLine(plain)).toBe("Keeps a copy in this workspace, in downloads");
    expect(keptLine({ path: "a/b/c.csv", workspace: "w" })).toBe("Kept in this workspace, in a/b");
    expect(keptLine({ path: "c.csv", workspace: "w" })).toBe("Kept in this workspace’s own folder");
  });
  it("reads a typed folder, and says why one can't be", () => {
    expect(readFolder(" reports\\2026/ ")).toEqual({ folder: "reports/2026" });
    expect(readFolder("./a//b")).toEqual({ folder: "a/b" });
    expect(readFolder("")).toEqual({ folder: "" });
    for (const bad of ["..", "a/../../b", "/Users/me/x", "C:\\x", "\\\\server\\x", "~/x", "$HOME", ".git/hooks", "a/.b", "a\u202eb", "x".repeat(300)]) expect(readFolder(bad), bad).toHaveProperty("problem");
  });
});

describe("what comes back is read as untrusted", () => {
  it("paths, ids and saved copies", () => {
    expect(readKeptPath("a/b.csv")).toBe("a/b.csv");
    for (const bad of [null, 3, "", "/etc/passwd", "../a", "a/../b", "a//b", "C:\\a", "~/a", "a\nb", "x".repeat(1001)]) expect(readKeptPath(bad), String(bad)).toBeUndefined();
    expect(readKept({ path: "a/b.csv", workspace: "w", more: 1 })).toEqual({ path: "a/b.csv", workspace: "w" });
    for (const bad of [null, "a", { path: "a" }, { path: "../a", workspace: "w" }, { path: "a", workspace: "" }]) expect(readKept(bad)).toBeUndefined();
    expect(readKeepId("kd_0011223344")).toBe("kd_0011223344");
    for (const bad of ["../x", "kd_", 3, null, `kd_${"a".repeat(65)}`]) expect(readKeepId(bad)).toBeUndefined();
  });
});

describe("which downloads can be kept", () => {
  it("only finished ones the host gave an id for, or with a copy in this workspace", () => {
    expect(canKeep(row(), "w")).toBe(true);
    expect(canKeep(row({ keepId: undefined }), "w")).toBe(false);
    expect(canKeep(row({ keepId: undefined, kept: { path: "a.csv", workspace: "w" } }), "w")).toBe(true);
    expect(canKeep(row({ keepId: undefined, kept: { path: "a.csv", workspace: "v" } }), "w")).toBe(false);
    for (const no of [{ private: true }, { blocked: true }, { state: "failed" as const }, { path: undefined }]) expect(canKeep(row(no), "w"), JSON.stringify(no)).toBe(false);
  });
  it("the id is taken from a finished event only, never for a private or blocked one", () => {
    const ctx = { now: 1, id: () => "d1" };
    const done = { state: "completed", path: "/d/a.csv", keepId: "kd_0011223344" };
    expect(applyDownload([], done, ctx)[0]?.keepId).toBe("kd_0011223344");
    expect(applyDownload([], { ...done, state: "started" }, ctx)[0]).not.toHaveProperty("keepId");
    expect(applyDownload([], { ...done, keepId: "../x" }, ctx)[0]).not.toHaveProperty("keepId");
    expect(applyDownload([], done, { ...ctx, private: true })[0]).not.toHaveProperty("keepId");
    expect(applyDownload([], done, { ...ctx, blocked: true })[0]).not.toHaveProperty("keepId");
    expect(storable([row({ kept: { path: "a.csv", workspace: "w" } })])[0]).toMatchObject({ keepId: "kd_0011223344", kept: { path: "a.csv", workspace: "w" } });
  });
});

it("says why there is no copy, and never the host's own words", () => {
  expect(keepProblem({ code: "forbidden", message: "no folder is available for this app", detail: { reason: "no_workspace_folder" } })).toMatch(/has no folder on this computer/);
  expect(keepProblem({ code: "forbidden", message: "copy: permission denied" })).toMatch(/may not write/);
  expect(keepProblem({ code: "internal", message: "EIO 5" })).toBe("Couldn’t keep a copy. Try again.");
  expect(keepProblem(null)).toBe("Couldn’t keep a copy. Try again.");
});
