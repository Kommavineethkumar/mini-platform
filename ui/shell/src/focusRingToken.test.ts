import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type CssFile, readCssTree } from "../../kit/src/kitMotion.scan";

// One keyboard focus colour: a shell `:focus` / `:focus-visible` / `:focus-within` rule draws its outline in `--focus-ring`
// (tokens.css), never in `--sys-accent` or `--accent` read directly. `--focus-ring` is the accent clamped to hold contrast on
// its plane, follows an in-app accent, and turns into `Highlight` under forced colours; the raw accent does none of that.
// Scans every CSS file under ui/shell/src, comments stripped. The kit's own rings are pinned by its tokens tests.
const files = readCssTree(dirname(fileURLToPath(import.meta.url)));

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const RAW_ACCENT = /var\(\s*--(?:sys-)?accent\s*[,)]/;

/** `value` with every `var(--focus-ring, …)` taken out: the token is always defined, so a fallback inside it never shows. */
function withoutFocusRing(value: string): string {
  let out = value;
  for (;;) {
    const at = out.search(/var\(\s*--focus-ring\b/);
    if (at < 0) return out;
    let depth = 0;
    let end = at + 3;
    for (; end < out.length; end++) {
      if (out[end] === "(") depth++;
      else if (out[end] === ")" && --depth === 0) break;
    }
    out = out.slice(0, at) + out.slice(end + 1);
  }
}

/** `file: selector` for every focus rule whose `outline` or `outline-color` reads the raw accent. */
function rawAccentRings(records: CssFile[]): string[] {
  const out: string[] = [];
  for (const { f, text } of records)
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = norm(m[1] ?? "");
      if (!sel.includes(":focus")) continue;
      for (const decl of (m[2] ?? "").split(";")) {
        const [prop, ...rest] = decl.split(":");
        if (!/^outline(?:-color)?$/.test(norm(prop ?? ""))) continue;
        if (RAW_ACCENT.test(withoutFocusRing(rest.join(":")))) out.push(`${f}: ${sel}`);
      }
    }
  return out.sort();
}

describe("shell focus rings use --focus-ring", () => {
  it("the scan reads the shell's CSS and finds rings drawn with the token", () => {
    expect(files.length).toBeGreaterThan(20);
    const tokenRings = files.flatMap(({ text }) => [...text.matchAll(/:focus[^{}]*\{[^{}]*outline(?:-color)?\s*:[^;{}]*var\(--focus-ring\)/g)]);
    expect(tokenRings.length).toBeGreaterThan(10);
  });

  it("no :focus rule outlines with --sys-accent or --accent", () => {
    expect(rawAccentRings(files)).toEqual([]);
  });

  it("flags the raw accent in every shape and passes the token", () => {
    const one = (text: string) => rawAccentRings([{ f: "x.css", text }]);
    expect(one(".a:focus-visible { outline: 2px solid var(--sys-accent); }")).toEqual(["x.css: .a:focus-visible"]);
    expect(one(".a:focus-visible { outline: 2px solid var(--accent, #3b82f6); }")).toHaveLength(1);
    expect(one(".a:focus { outline-color: var(--accent); }")).toHaveLength(1);
    expect(one(".a:focus-within { outline: var(--bw-md) solid var( --sys-accent ); }")).toHaveLength(1);
    expect(one("@media (hover: hover) { .a:focus-visible { outline: 2px solid var(--accent); } }")).toHaveLength(1);
    expect(one(".a:focus-visible { outline: 2px solid var(--focus-ring); }")).toEqual([]);
    expect(one(".a:focus-visible { outline: 2px solid var(--focus-ring, var(--sys-accent)); }")).toEqual([]);
    // Not a focus ring: a selection outline, an accent fill on a focused control, a near-name token.
    expect(one(".a[data-on] { outline: 2px solid var(--accent); }")).toEqual([]);
    expect(one(".a:focus-visible { background: var(--accent); }")).toEqual([]);
    expect(one(".a:focus-visible { outline: 2px solid var(--accent-text); }")).toEqual([]);
  });
});
