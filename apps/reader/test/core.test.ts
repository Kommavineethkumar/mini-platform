import { describe, expect, it } from "vitest";
import { cleanPrefs, cleanRotation, DEFAULT_PREFS, effectiveMode, effectiveView, nextLineHeight, NARROW_PX } from "../src/core";
import { basename, isBlockedPath, normalizePath, requirePdfPath } from "../src/policy";

// The word a host path starts with, as the manifest and the calls write it.
const WS = "${workspace}";

describe("preferences", () => {
  it("drops unknown keys and fixes wrong types", () => {
    expect(cleanPrefs({ mode: 5, hdr: "yes", view: "page", fontPx: "big", zoom: 10, evil: true })).toEqual({ ...DEFAULT_PREFS, view: "page", zoom: 4 });
    expect(cleanPrefs(null)).toEqual(DEFAULT_PREFS);
  });
  it("a saved pref without the new fields opens exactly as before", () => {
    const p = cleanPrefs({ mode: "dark", zoom: 1.5, view: "page" });
    expect(p).toMatchObject({ mode: "dark", zoom: 1.5, fit: "width", scroll: "vertical", spread: "none", tool: "select" });
  });
  it("clamps zoom to 0.25–4 and drops bad enum values", () => {
    expect(cleanPrefs({ zoom: 9 }).zoom).toBe(4);
    expect(cleanPrefs({ zoom: 0.1 }).zoom).toBe(0.25);
    expect(cleanPrefs({ fit: "huge", scroll: 3, spread: null, tool: "pen" })).toMatchObject({ fit: "width", scroll: "vertical", spread: "none", tool: "select" });
  });
  it("cleanRotation", () => {
    expect(cleanRotation(270)).toBe(270);
    expect(cleanRotation(45)).toBe(0);
    expect(cleanRotation("90")).toBe(0);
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
    // A scan has no text to lay out: only its pages, unless the person asked for the reading view.
    expect(effectiveView("auto", 320, true)).toBe("page");
    expect(effectiveView("reflow", 320, true)).toBe("reflow");
  });
  it("line height cycles tight, cosy, airy and wraps", () => {
    expect([1.45, 1.7, 2.0].map(nextLineHeight)).toEqual([1.7, 2.0, 1.45]);
    expect(nextLineHeight(1.33)).toBe(1.45);
  });
});

describe("paths", () => {
  it(`accepts workspace-relative and ${WS}-prefixed PDFs`, () => {
    expect(requirePdfPath("a/b.PDF")).toBe("a/b.PDF");
    expect(requirePdfPath(`${WS}/a//./b.pdf`)).toBe("a/b.pdf");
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
    expect(isBlockedPath("AppData/Roaming/Mini/x.pdf")).toMatch(/Mini's private/);
    expect(() => requirePdfPath(".ssh/x.pdf")).toThrow(/Credential/);
  });
});

import { openTarget } from "../src/policy";

describe("openTarget (view params, open.file, open.pdf)", () => {
  it("reads the path and page from every shape that reaches the view", () => {
    expect(openTarget({ path: "a.pdf", page: 4 })).toEqual({ path: "a.pdf", page: 4 });
    expect(openTarget({ intent: "open.file", data: { path: `${WS}/a.pdf`, mime: "application/pdf" } })).toEqual({ path: `${WS}/a.pdf` });
    expect(openTarget({ intent: "open.pdf", data: { path: "b.pdf", page: 2 } })).toEqual({ path: "b.pdf", page: 2 });
    expect(openTarget(null)).toEqual({ path: "" });
    expect(openTarget({ data: { path: 5 } })).toEqual({ path: "" });
  });

  it("opens normally rather than passing an invalid page to a newly opened PDF", () => {
    for (const page of [2.5, 0, -1, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(openTarget({ path: "a.pdf", page })).toEqual({ path: "a.pdf" });
      expect(openTarget({ intent: "open.pdf", data: { path: "a.pdf", page } })).toEqual({ path: "a.pdf" });
    }
  });

  it("only takes the page from the same part of the hand-off as the selected path", () => {
    expect(openTarget({ path: "a.pdf", data: { path: "b.pdf", page: 7 } })).toEqual({ path: "a.pdf" });
    expect(openTarget({ page: 7, data: { path: "b.pdf", page: 3 } })).toEqual({ path: "b.pdf", page: 3 });
  });
});
