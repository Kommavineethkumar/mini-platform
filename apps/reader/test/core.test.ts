import { describe, expect, it } from "vitest";
import { cleanPrefs, DEFAULT_PREFS, effectiveMode, effectiveView, nextLineHeight, NARROW_PX } from "../src/core";
import { basename, isBlockedPath, normalizePath, requirePdfPath } from "../src/policy";

describe("preferences", () => {
  it("drops unknown keys and fixes wrong types", () => {
    expect(cleanPrefs({ mode: 5, hdr: "yes", view: "page", fontPx: "big", zoom: 10, evil: true })).toEqual({ ...DEFAULT_PREFS, view: "page", zoom: 3 });
    expect(cleanPrefs(null)).toEqual(DEFAULT_PREFS);
  });
  it("auto follows Mini's theme; explicit modes do not", () => {
    expect(effectiveMode("auto", "dark")).toBe("dark");
    expect(effectiveMode("auto", "light")).toBe("light");
    expect(effectiveMode("sepia", "dark")).toBe("sepia");
  });
  it("auto view reflows in a narrow pane, draws pages otherwise, explicit wins", () => {
    expect(effectiveView("auto", NARROW_PX - 1)).toBe("reflow");
    expect(effectiveView("auto", NARROW_PX)).toBe("page");
    expect(effectiveView("auto", 0)).toBe("page");
    expect(effectiveView("page", 320)).toBe("page");
    expect(effectiveView("reflow", 1600)).toBe("reflow");
  });
  it("line height cycles tight, cosy, airy and wraps", () => {
    expect([1.45, 1.7, 2.0].map(nextLineHeight)).toEqual([1.7, 2.0, 1.45]);
    expect(nextLineHeight(1.33)).toBe(1.45);
  });
});

describe("paths", () => {
  it("accepts workspace-relative and ${workspace}-prefixed PDFs", () => {
    expect(requirePdfPath("a/b.PDF")).toBe("a/b.PDF");
    expect(requirePdfPath("${workspace}/a//./b.pdf")).toBe("a/b.pdf");
    expect(basename("a/b/c.pdf")).toBe("c.pdf");
  });
  it("rejects escapes, folders, other types and secrets", () => {
    expect(() => normalizePath("a/../../b")).toThrow(/leaves the active workspace/);
    expect(() => normalizePath("C:\\Users\\x.pdf")).toThrow(/inside the active workspace/);
    expect(() => normalizePath("a\0.pdf")).toThrow(/NUL/);
    expect(() => normalizePath(5)).toThrow();
    expect(() => requirePdfPath("")).toThrow(/not the workspace folder/);
    expect(() => requirePdfPath("a/readme.md")).toThrow(/not a PDF/);
    expect(isBlockedPath("keys/server.pem")).toMatch(/private-key/);
    expect(isBlockedPath("Library/Application Support/Mini/x.pdf")).toMatch(/Mini's private/);
    expect(() => requirePdfPath(".ssh/x.pdf")).toThrow(/Credential/);
  });
});

import { openTarget } from "../src/policy";
describe("openTarget (view params, open.file, open.pdf)", () => {
  it("reads the path and page from every shape that reaches the view", () => {
    expect(openTarget({ path: "a.pdf", page: 4 })).toEqual({ path: "a.pdf", page: 4 });
    expect(openTarget({ intent: "open.file", data: { path: "${workspace}/a.pdf", mime: "application/pdf" } })).toEqual({ path: "${workspace}/a.pdf" });
    expect(openTarget({ intent: "open.pdf", data: { path: "b.pdf", page: 2 } })).toEqual({ path: "b.pdf", page: 2 });
    expect(openTarget(null)).toEqual({ path: "" });
    expect(openTarget({ data: { path: 5 } })).toEqual({ path: "" });
  });
});
