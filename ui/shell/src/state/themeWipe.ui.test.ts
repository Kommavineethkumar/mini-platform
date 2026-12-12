// @vitest-environment happy-dom
// The Theme wipe's parts that touch the page and the pack format: the handle drawn for a pack's reveal (a pack's name is
// text, never markup), the optional `wipe` block in a theme file (checked by type, kept on export), the packs that ship
// with a reveal of their own, and the short list of themes used last that holding both Shift keys walks back through.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { BUILTIN_PACKS, packFile, parseThemePack } from "./themePack";
import { handleElement } from "./themeWipe";
import { noteRecentTheme, readRecentThemes, RECENT_THEMES_LS, RECENT_THEMES_MAX } from "./themeWipeShell";

const here = dirname(fileURLToPath(import.meta.url));
const night = () => JSON.parse(readFileSync(join(here, "../themes/night/theme.json"), "utf8")) as { kind: string; theme: Record<string, unknown> };
const withWipe = (wipe: unknown) => { const f = night(); f.theme.wipe = wipe; return parseThemePack(f); };

describe("theme wipe: the handle", () => {
  it("is drawn in the pack's line token, with the knob it asks for and the label as plain text", () => {
    const el = handleElement(document, { from: "left", line: "x-rule", handle: "round", label: "<img src=x onerror=alert(1)>" });
    expect(el.dataset.from).toBe("left");
    expect(el.dataset.handle).toBe("round");
    expect(el.style.getPropertyValue("--wipe-line")).toBe("var(--x-rule)");
    expect(el.querySelector(".theme-wipe-line")).not.toBeNull();
    expect(el.querySelector(".theme-wipe-knob")).not.toBeNull();
    expect(el.querySelector(".theme-wipe-label")!.textContent).toBe("<img src=x onerror=alert(1)>");
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector(".theme-wipe-swatch")).not.toBeNull();
  });

  it("a point sweep has no line and sits where it opens; a handle of none is the line alone", () => {
    const p = handleElement(document, { from: "point", line: "ink", handle: "square", at: { x: 40, y: 60 } });
    expect(p.querySelector(".theme-wipe-line")).toBeNull();
    expect(p.style.getPropertyValue("--wipe-x")).toBe("40px");
    const n = handleElement(document, { from: "top", line: "ink", handle: "none" });
    expect(n.querySelector(".theme-wipe-knob")).toBeNull();
    expect(n.querySelector(".theme-wipe-label")).toBeNull();
  });

  it("a line that is not a token name is left at the default", () => {
    const el = handleElement(document, { from: "right", line: "red; background: url(x)", handle: "square" });
    expect(el.style.getPropertyValue("--wipe-line")).toBe("");
  });
});

describe("theme wipe: a pack's reveal", () => {
  it("is optional, read by type, and written back on export", () => {
    expect(withWipe(undefined)).toMatchObject({ ok: true });
    const r = withWipe({ from: "bottom", line: "accent", handle: "none" });
    expect(r.ok && r.pack.wipe).toEqual({ from: "bottom", line: "accent", handle: "none" });
    if (r.ok) expect(parseThemePack(packFile(r.pack))).toEqual(r);
    const empty = withWipe({});
    expect(empty.ok && empty.pack.wipe).toBeUndefined();
  });

  it("refuses anything but its words and token names", () => {
    const errs = (w: unknown) => { const r = withWipe(w); return r.ok ? [] : r.errors; };
    expect(errs("left")).toEqual(["theme.wipe must be an object"]);
    expect(errs({ from: "diagonal" })[0]).toMatch(/^wipe.from must be one of/);
    expect(errs({ handle: "star" })[0]).toMatch(/^wipe.handle must be one of/);
    expect(errs({ line: "#ff0000" })[0]).toMatch(/^wipe.line must be/);
    expect(errs({ line: "x-nope" })[0]).toMatch(/own tokens in both light and dark/);
    expect(errs({ speed: 2 })).toEqual(["wipe.speed is not part of a wipe"]);
  });

  it("three of the packs that ship with Mini arrive their own way", () => {
    const byId = Object.fromEntries(BUILTIN_PACKS.map((p) => [p.id, p.wipe]));
    expect(byId.pencil).toEqual({ from: "left", line: "x-rule", handle: "none" });
    expect(byId.poster).toEqual({ from: "top", line: "x-c1", handle: "square" });
    expect(byId.shapes).toEqual({ from: "point", handle: "round" });
    expect(byId.night).toBeUndefined();
  });
});

describe("theme wipe: the themes used last", () => {
  beforeEach(() => localStorage.clear());
  it("keeps the most recent first, once each, Mini's own as well, up to a few", () => {
    noteRecentTheme("night"); noteRecentTheme(null); noteRecentTheme("pencil"); noteRecentTheme("night");
    expect(readRecentThemes()).toEqual(["night", "pencil", null]);
    for (let i = 0; i < RECENT_THEMES_MAX + 3; i++) noteRecentTheme(`p${i}`);
    expect(readRecentThemes()).toHaveLength(RECENT_THEMES_MAX);
  });
  it("a hand-edited list that is not one reads as empty", () => {
    localStorage.setItem(RECENT_THEMES_LS, "{\"x\":1}");
    expect(readRecentThemes()).toEqual([]);
    localStorage.setItem(RECENT_THEMES_LS, "[3, \"night\"]");
    expect(readRecentThemes()).toEqual(["night"]);
  });
});
