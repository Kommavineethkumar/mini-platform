// linux.css and the Linux half of textFont.ts and platform.ts: what WebKitGTK needs that the other engines do not.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { desktopFontName, FONT_FAMILIES, fontInstalled, fontOptions, fontStackOf, LINUX_STACK } from "./textFont";
import { applyPlatform } from "./platform";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "linux.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = readFileSync(join(here, "tokens.css"), "utf8");
const tokenOf = (name: string) => css.match(new RegExp(`${name}: ([^;]+);`))?.[1] ?? "";

afterEach(() => { vi.unstubAllGlobals(); });

describe("linux.css stays on Linux", () => {
  it("scopes every rule to the Linux platform mark", () => {
    const selectors = [...css.matchAll(/(^|[{};])\s*([^{};@]+)\{/g)].map((m) => (m[2] ?? "").trim()).filter(Boolean);
    expect(selectors.length).toBeGreaterThan(10);
    for (const s of selectors) for (const one of s.split(/,(?![^()]*\))/)) expect(one).toContain('[data-platform="linux"]');
  });

  it("is loaded after the shared sheets", () => {
    const sheets = [...readFileSync(join(here, "index.ts"), "utf8").matchAll(/^import "\.\/(.+\.css)";/gm)].map((m) => m[1]);
    expect(sheets.at(-1)).toBe("linux.css");
  });
});

describe("the browser's own tick boxes", () => {
  it("draws an empty one in Mini's colours, with no weight, so a box with its own look keeps it", () => {
    for (const [kind, empty] of [["checkbox", ":not(:checked, :indeterminate)"], ["radio", ":not(:checked)"]] as const) {
      const at = css.indexOf(`:where(:root[data-platform="linux"]) :where(input[type="${kind}"]${empty})`);
      expect(at, kind).toBeGreaterThan(-1);
      expect(css.slice(at, css.indexOf("}", at))).toMatch(/appearance: none; width: 12px; height: 12px; border: 1px solid var\(--muted\);.*background: var\(--field\)/);
    }
  });
});

describe("the desktop's own font", () => {
  it("asks WebKitGTK for the desktop's font by the one name it knows, then other engines", () => {
    expect(tokenOf("--sans")).toMatch(/^-webkit-system-font, "Mini Emoji", system-ui, var\(--cjk\), sans-serif$/);
    expect(tokenOf("--sans")).toBe(LINUX_STACK);
  });

  it("keeps the desktop's font behind a font chosen in Settings", () => {
    expect(fontStackOf("default", "linux")).toBeNull();
    for (const f of FONT_FAMILIES) {
      const stack = fontStackOf(f, "linux") ?? "";
      expect(stack).toContain(`"${f}", -webkit-system-font, "Mini Emoji"`);
      expect(stack).toMatch(/var\(--cjk\), sans-serif$/);
    }
    expect(fontStackOf("google", "linux")).toMatch(/^"Google Sans", .*-webkit-system-font/);
    for (const p of ["mac", "windows"] as const) for (const f of ["google", "Inter"]) expect(fontStackOf(f, p)).not.toContain("-webkit-system-font");
  });

  it("names the desktop's font in Settings when it is a known one", () => {
    // A measurer where each family has its own width and an unknown one falls through to the next.
    const canvas = (known: Record<string, number>) => ({ createElement: () => ({ getContext: () => { const c = { font: "", measureText: () => ({ width: c.font.replace(/^72px /, "").split(", ").map((f) => known[f.replace(/"/g, "")]).find((w) => w !== undefined) ?? 0 }) }; return c; } }) }) as unknown as Document;
    const base = { monospace: 10, serif: 11, "Ubuntu Sans": 20, Cantarell: 30 };
    expect(desktopFontName(canvas({ ...base, "-webkit-system-font": 20 }))).toBe("Ubuntu Sans");
    expect(desktopFontName(canvas({ ...base, "-webkit-system-font": 77 }))).toBeNull(); // a font not in the list
    expect(desktopFontName(canvas(base))).toBeNull(); // an engine without the keyword
    expect(fontOptions("default", () => false, "linux", "Ubuntu Sans")[0]).toEqual({ value: "default", label: "Ubuntu Sans (Default)" });
    // Segoe UI answered with the default sans is not offered; the same face really installed is.
    const alias = canvas({ ...base, "sans-serif": 40, "Segoe UI": 40 });
    expect(fontInstalled("Segoe UI", alias, "linux")).toBe(false);
    expect(fontInstalled("Segoe UI", alias, "windows")).toBe(true);
    expect(fontInstalled("Segoe UI", canvas({ ...base, "sans-serif": 40, "Segoe UI": 41 }), "linux")).toBe(true);
  });

  it("limits the colour emoji face to the emoji blocks, so text symbols stay text", () => {
    const range = css.match(/unicode-range: ([^;]+);/)?.[1] ?? "";
    const spans = range.split(",").map((r) => r.trim().slice(2).split("-").map((n) => Number.parseInt(n, 16)) as [number, number]);
    const has = (ch: string) => spans.some(([a, b]) => (ch.codePointAt(0) ?? 0) >= a && (ch.codePointAt(0) ?? 0) <= b);
    for (const ch of ["😀", "🎉", "🚀", "🤖", "🫠"]) expect(has(ch), ch).toBe(true);
    for (const ch of ["⚠", "▶", "↩", "✔", "✓", "●", "→", "↵", "⌫", "1", "漢"]) expect(has(ch), ch).toBe(false);
  });

  it("names the Noto faces for each language, that language's own first", () => {
    const first: Record<string, string> = { ja: "JP", ko: "KR", "zh-Hant": "TC", "zh-HK": "HK" };
    expect(css).toMatch(/--cjk: "Noto Sans CJK SC"/);
    for (const [han, region] of Object.entries(first)) {
      expect(css).toContain(`:root[data-platform="linux"][data-han="${han}"] { --cjk: "Noto Sans CJK ${region}"`);
      expect(css).toMatch(new RegExp(`data-han="${han}"\\] \\{[^}]*--cjk-mono: "Noto Sans Mono CJK ${region}"`));
    }
  });

  it("puts the desktop's monospaced face ahead of the Chinese ones, whose box-drawing characters are twice as wide", () => {
    expect(tokenOf("--mono")).toBe('"Google Sans Code", monospace, var(--cjk-mono), var(--cjk)');
  });
});

describe("hairlines below a 2x screen", () => {
  const block = css.slice(css.indexOf("@media (max-resolution: 1.99dppx)"));
  it("gives every half-pixel ring token in light and dark a whole pixel", () => {
    const light = tokens.slice(tokens.indexOf(":root, .mini {"), tokens.indexOf("@media (max-resolution: 1.99dppx)"));
    const earlier = tokens.slice(tokens.indexOf("@media (max-resolution: 1.99dppx)")).split("\n")[0] ?? "";
    const half = [...light.matchAll(/(--[\w-]+):\s*[^;]*0 0 0 \.5px/g)].map((m) => m[1] ?? "");
    expect(half.length).toBeGreaterThan(6);
    for (const name of half) expect(earlier.includes(`${name}:`) || block.includes(`${name}:`), name).toBe(true);
    expect(block.slice(0, block.indexOf("/* "))).not.toMatch(/0 0 0 \.5px/);
  });
  it("lets a theme pack's own shadows win", () => {
    expect(block).toContain(':root:where([data-platform="linux"]:not(.dark)) {');
    expect(block).toContain(':root.dark:where([data-platform="linux"]) {');
  });
});

describe("scrollbars", () => {
  const doc = (room: number, preset?: string) => {
    const attrs = new Map<string, string>(preset ? [["data-scrollbars", preset]] : []);
    const box = { style: { cssText: "" }, offsetWidth: 60, clientWidth: 60 - room, remove: vi.fn() };
    const root = { setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k), hasAttribute: (k: string) => attrs.has(k), appendChild: vi.fn() };
    return { attrs, box, d: { documentElement: root, createElement: () => box } as unknown as Document };
  };
  const on = (platform: string) => vi.stubGlobal("navigator", { platform });

  it("marks which kind the desktop uses, by whether a bar takes room", () => {
    on("Linux x86_64");
    const classic = doc(20); applyPlatform(classic.d);
    expect(classic.attrs.get("data-scrollbars")).toBe("classic");
    expect(classic.box.remove).toHaveBeenCalled();
    const overlay = doc(0); applyPlatform(overlay.d);
    expect(overlay.attrs.get("data-scrollbars")).toBe("overlay");
  });
  it("measures once, and only on Linux", () => {
    on("Linux x86_64");
    const seen = doc(0, "classic"); applyPlatform(seen.d);
    expect(seen.attrs.get("data-scrollbars")).toBe("classic");
    for (const p of ["MacIntel", "Win32"]) { on(p); const x = doc(20); applyPlatform(x.d); expect(x.attrs.has("data-scrollbars")).toBe(false); }
  });
  it("leaves the general rules without weight, so a box that hides its bar keeps it hidden", () => {
    expect(css).toContain(':where(:root[data-platform="linux"]) * { scrollbar-width: thin; }');
    expect(tokens).toContain(':where(:root:not([data-platform="mac"])) * { scrollbar-width: thin; }');
    for (const line of css.split("\n").filter((l) => l.includes("*::-webkit-scrollbar"))) expect(line.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, "")).not.toMatch(/\[|:root/);
  });
});

describe("the browser's own controls", () => {
  it("puts the calendar mark only where the engine draws none", () => {
    const at = css.indexOf("@supports (-webkit-nbsp-mode: space)");
    expect(at).toBeGreaterThan(0);
    expect(css.indexOf("background-image: url(")).toBeGreaterThan(at);
  });
});
