// The look is Mini's: no colour or font of our own, corners that follow the concentric rule, motion that is opacity only.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("styles.css", () => {
  it("does not style the bare .ready class: the kit puts it on every tab list and switch once it has measured", () => {
    expect(css).not.toMatch(/(^|[\s,}])\.ready\b/m);
  });
  it("does not style the bare .st class: it is the kit's line under a sheet's title, which would get a card's box", () => {
    expect(css).not.toMatch(/(^|[\s,}])\.st\s*[{,]/m);
  });
  it("writes no colour: only tokens", () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/);
    expect(css).not.toMatch(/font-family\s*:/);
  });
  it("every radius is a token, a calc of tokens or 50%", () => {
    // A look hook `var(--c-x-r, fallback)` is read through: its fallback is the radius this rule has with no look, and that must be a token too.
    const radii = [...css.matchAll(/border-radius\s*:\s*([^;]+);/g)].map((m) => m[1]!.trim().replace(/^var\(--c-[a-z-]+-r,\s*(.+)\)$/, "$1"));
    expect(radii.length).toBeGreaterThan(20);
    for (const r of radii) expect(r, r).toMatch(/^(var\(--[a-z-]+\)|calc\(var\(--[a-z-]+\) [+-] var\(--[a-z-]+\)\)|50%|0)$/);
  });
  it("is concentric: panel radius = control radius + padding, inset radius = control radius - inset", () => {
    expect(css).toMatch(/--r-panel:\s*calc\(var\(--r-in\) \+ var\(--pad\)\)/);
    expect(css).toMatch(/--r-tile:\s*calc\(var\(--r-in\) - var\(--pad-in\)\)/);
    expect(css).toMatch(/\.panel \{[^}]*border-radius: var\(--c-card-r, var\(--r-panel\)\)[^}]*padding: var\(--pad\)/);
    expect(css).toMatch(/\.bp \{[^}]*padding: var\(--pad-in\)[^}]*border-radius: var\(--c-row-r, var\(--r-in\)\)|\.bp \{[^}]*border-radius: var\(--c-row-r, var\(--r-in\)\)[^}]*padding: var\(--pad-in\)/);
    expect(css).toMatch(/\.bp-tile \{[^}]*border-radius: var\(--c-tile-r, var\(--r-tile\)\)/);
  });
  it("only animates opacity (and colour), never size or position", () => {
    const t = [...css.matchAll(/transition\s*:\s*([^;]+);/g)].map((m) => m[1]!);
    expect(t.length).toBeGreaterThan(0);
    for (const x of t) expect(x, x).toMatch(/^(opacity|background-color|none)\b/);
    expect(css).not.toMatch(/@keyframes/);
  });
  it("swaps Copy and Copied in one grid cell so nothing moves", () => {
    expect(css).toMatch(/\.copy \{[^}]*display: inline-grid/);
    expect(css).toMatch(/\.copy \.swap \{[^}]*grid-area: 1 \/ 1/);
    expect(css).toMatch(/\.copy \.swap\[data-on="false"\] \{[^}]*opacity: 0/);
  });
  it("holds up in a narrow pane: the side nav lies down as a row, code and preview stack", () => {
    expect(css).toMatch(/@media \(max-width: 1039px\) \{ \.bd-split \{ grid-template-columns: minmax\(0, 1fr\)/);
    expect(css).toMatch(/@media \(max-width: 720px\) \{[^@]*\.bd-side \{[^}]*flex-direction: row/);
    expect(css).toMatch(/\.bd-side \{ width: var\(--nav-w\)/);
  });
});

describe("studio.css look hooks", () => {
  const studio = readFileSync(new URL("../src/studio.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  it("block palette buttons read the button radius and layer rows read the row radius, both falling back to 7px", () => {
    expect(studio).toMatch(/\.block-grid button \{\s*border-radius: var\(--c-btn-r, 7px\);\s*\}/);
    expect(studio).toMatch(/\.studio-layer,\s*\.layer-tree button \{\s*border-radius: var\(--c-row-r, 7px\);\s*\}/);
  });
  it("the pressed layer row reads the selected row fill, falling back to the plain selection", () => {
    expect(studio).toMatch(/\.layer-tree button\[aria-pressed="true"\] \{\s*background: var\(--c-row-sel-c, var\(--sel\)\);/);
  });
});

describe("StarterPictures.css, the pictures on Start", () => {
  const pictures = readFileSync(new URL("../src/ui/StarterPictures.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  it("writes no colour: only tokens, so a picture is right in light, dark and a theme pack", () => {
    expect(pictures).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(pictures).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/);
    expect(readFileSync(new URL("../src/ui/StarterPictures.tsx", import.meta.url), "utf8")).not.toMatch(/\b(fill|stroke|style)=/);
  });
  it("moves a card by transform on kit tokens, and not at all under reduced motion", () => {
    for (const [, t] of pictures.matchAll(/transition\s*:\s*([^;]+);/g)) expect(t).toMatch(/^(none|transform var\(--dur-[a-z]+\) var\(--ease-[a-z]+\))$/);
    expect(pictures).not.toMatch(/@keyframes/);
    expect(pictures).toMatch(/:root\[data-motion="reduced"\] \.bd-start-card \.bd-start-pic \{ transform: none; transition: none; \}/);
    expect(pictures).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) \.bd-start-card \.bd-start-pic \{ transform: none; transition: none; \} \}/);
  });
  it("tilts a box that stays still, so the card under the pointer does not slip away as it straightens", () => {
    expect(pictures).toMatch(/\.bd-start-tilt \{[^}]*transform: rotate\(var\(--tilt\)\)/);
    expect(pictures).not.toMatch(/(:hover|:focus-visible)\)? \.bd-start-tilt \{[^}]*transform/);
  });
  it("Start's tinted ground is mixed from tokens, and is left out on Liquid Glass and in a contrast theme", () => {
    expect(css).toMatch(/radial-gradient\([^;]*color-mix\(in srgb, var\(--progress\)/);
    expect(css).toMatch(/:root\[data-material="liquid"\] \.bd-start \{ background-image: none; \}/);
    expect(css).toMatch(/@media \(forced-colors: active\) \{ \.bd-start \{ background-image: none; \} \}/);
  });
});

describe("AppFirst.css", () => {
  const room = readFileSync(new URL("../src/ui/AppFirst.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  it("writes no colour and no font: only tokens", () => {
    expect(room).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(rgb|rgba|hsl|hsla)\(|font-family\s*:/);
  });
  it("the box at rest is as high as its place in the row under the app, so it covers nothing", () => {
    expect(room).toMatch(/\.bd-docked \{[^}]*height: 48px/);
    expect(room).toMatch(/\.bd-docked\[data-open="false"\] \.bd-thread-composer \{[^}]*min-height: 48px/);
  });
  it("goes without the tint in Liquid Glass and in contrast themes", () => {
    expect(room).toMatch(/:root\[data-material="liquid"\] \.bd-working\[data-room\] \{ background: none/);
    expect(room).toMatch(/@media \(forced-colors: active\) \{ \.bd-working\[data-room\] \{ background: Canvas/);
  });
});
