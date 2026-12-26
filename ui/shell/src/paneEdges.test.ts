// The edges of the window and its panes (docs/design/design-system/edges.md), read from the sheets; the pixels are looked at in the
// running window.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const css = read("./styles.css"), sidebar = read("./sidebar.css");
const rules = [...`${css}\n${sidebar}`.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: (m[1] ?? "").replace(/\s+/g, " ").trim(), body: m[2] ?? "" }));

describe("the edges of the window and its panes", () => {
  it("a pane in the page card's corner is a little rounder than the card, so it does not cover the card's own line", () => {
    expect(css).toMatch(/\.main, \.tools-panel \{ --pane-out-r: calc\(var\(--stage-r\) \* 1\.0625\); \}/);
    const onCard = rules.filter((r) => r.sel.startsWith(":root:is(:not([data-frame])") && /\.(pane|slot-empty)\b/.test(r.sel.split(") ").at(-1) ?? "") && r.body.includes("border-radius"));
    expect(onCard.length).toBeGreaterThan(5);
    for (const r of onCard) expect(r.body, r.sel).not.toContain("--stage-r");
  });

  it("the line round the pane in use is one solid colour, never a clear one that mixes with the lines under it", () => {
    for (const [, v] of css.matchAll(/--pane-ring: ([^;}]+)/g)) expect(v).toMatch(/^color-mix\(in srgb, var\(--ink\) \d+%, var\(--ground\)\)/);
  });

  it("every divider shows the same bar: 3px of the accent, and only the divider in use", () => {
    const bar = (sel: string) => rules.filter((r) => r.sel.includes(sel)).map((r) => r.body).join(";");
    expect(bar(".tools-grip:is(:hover, :focus-visible, :active)::after")).toMatch(/background: var\(--sys-accent\); width: 3px/);
    expect(bar(".band-dock-grip::after")).toMatch(/height: 3px/);
    expect(bar(".band-dock-grip:is(:hover, :focus-visible, :active)::after")).toContain("var(--sys-accent)");
    expect(bar(".sb-grip:hover::after")).toMatch(/width: 3px/);
    expect(rules.filter((r) => /\.is-resizing \.(tools|band-dock)-grip/.test(r.sel) && /background/.test(r.body))).toEqual([]);
  });
});
