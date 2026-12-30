// The Canvas stylesheet keeps to the theme's tokens: no raw hex colours and no type smaller than 12 px, and the newer
// pieces (colour bar, Layers rows, loading blocks, first-run card, slide counter, zoom line, resolved markers) keep an edge or a state under forced colours.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(__dirname, "..", "src", "styles.css"), "utf8");
const forced = css.slice(css.lastIndexOf("@media (forced-colors: active)"));

describe("the Canvas stylesheet", () => {
  it("uses colour tokens, never a raw hex colour", () => {
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(bare.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
  });

  it("keeps the note of a nudged shape above the agent's pill at the foot of the board", () => {
    expect(/^\.canvas-app \.hop-note \{([^}]*)\}/m.exec(css)?.[1]).toMatch(/bottom: calc\(var\(--sp-6\) \+ var\(--bottom-inset, 0px\)\)/);
  });

  it("never sets type smaller than 12 px", () => {
    const sizes = [...css.matchAll(/font-size:\s*([0-9.]+)px/g)].map((m) => Number(m[1]));
    expect(sizes.filter((n) => n < 12)).toEqual([]);
  });

  it("keeps the newer pieces visible under forced colours, with system colours", () => {
    expect(forced).toMatch(/\.colour-bar \{ outline: 1px solid CanvasText; \}/);
    expect(forced).toMatch(/\.colour-chip\[aria-pressed="true"\] \{[^}]*background: Highlight;[^}]*color: HighlightText;/);
    expect(forced).toMatch(/\.layers button\[aria-pressed="true"\] \{[^}]*background: Highlight;/);
    expect(forced).toMatch(/\.board-skeleton span \{ border: 1px solid GrayText; \}/);
    expect(forced).toMatch(/\.hint\.first-run \{ border: 1px solid CanvasText; \}/);
    expect(forced).toMatch(/\.canvas-present-counter \{ border: 1px solid CanvasText; \}/);
    expect(forced).toMatch(/\.zoom-readout::after \{ forced-color-adjust: none; background: ButtonText; \}/);
    // A resolved comment marker is told apart by its edge, not by a fade that drops below contrast.
    expect(forced).toMatch(/\.fb-pin\[data-resolved\] \{ border-style: dashed; \}/);
    // System colours only: no theme token stands in for a colour the system now owns.
    expect(forced.slice(0, forced.indexOf("\n}") + 2)).not.toMatch(/var\(--/);
  });

  it("keeps Chat's New messages button calm: an edge in forced colours, a finger-sized target, still with less motion", () => {
    expect(forced).toMatch(/\.chat-new \{ border: 1px solid ButtonText; \}/);
    const coarse = css.slice(css.indexOf("@media (pointer: coarse)"));
    expect(coarse.slice(0, coarse.indexOf("\n}"))).toMatch(/\.chat-new \{ min-height: var\(--hit\); \}/);
    const rule = /\.canvas-app \.chat-new \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/transition: background-color var\(--dur-fast\) var\(--ease\)/);
    expect(rule).not.toMatch(/\d(ms|s)\b|#[0-9a-f]{3}|z-index/i);
    // Both switches for less motion: the person's setting and the system's.
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.canvas-app \.chat-new \{ animation: none; transition: none; \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.canvas-app \.chat-log ol \{ scroll-behavior: auto; \}/);
    const media = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    const block = media.slice(0, media.indexOf("\n}"));
    expect(block).toMatch(/\.canvas-app \.chat-new \{ animation: none; transition: none; \}/);
    expect(block).toMatch(/\.canvas-app \.chat-log ol \{ scroll-behavior: auto; \}/);
    expect(block).toMatch(/\.fb-count\[data-pop\] \{ animation: none; \}/);
  });

  it("stops under the in-app less-motion setting what the system setting stops", () => {
    const reduced = (sel: string) => css.split("\n").some((l) => l.startsWith(':root[data-motion="reduced"]') && l.includes(sel) && /animation: none/.test(l));
    for (const sel of [".hint", ".hint.first-run", ".chat-msg", ".text-edit", ".layer-flash"]) expect(reduced(sel), sel).toBe(true);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.canvas-app \.hint\.first-run\[data-leaving\] \{ animation: none; visibility: hidden; \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.canvas-app \.layers button \{ transition: none; \}/);
    const feedback = readFileSync(join(__dirname, "..", "src", "feedback.css"), "utf8");
    expect(feedback).toMatch(/:root\[data-motion="reduced"\] \.canvas-app :is\(\.fb-quiet, \.fb-bot \.ib\) \{ transition: none; \}/);
  });

  it("gives the colour chips and Layers rows a focus ring that is not drawn inside a clipping box", () => {
    expect(css).toMatch(/\.colour-chip:focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: 1px; \}/);
    expect(css).toMatch(/\.layers button:focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: -2px; \}/);
    const bar = /\.canvas-app \.colour-bar \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(bar).not.toMatch(/overflow:\s*hidden/);
  });

  it("keeps the whole list of where frames stand within reach, and the words beside a long name", () => {
    const stands = readFileSync(join(__dirname, "..", "src", "frameState.css"), "utf8");
    expect(stands).toMatch(/\.chat-log:has\(> \.state-list\) \{ overflow: auto; \}/);
    expect(stands).toMatch(/\.state-list li > button \{ flex: 0 1 auto; min-width: 0; \}/);
  });

  it("lets the field for a board's name give way, so naming it does not move More to a second row", () => {
    expect(css).toMatch(/\.board-name-in \{ flex: 10 1 64px; width: 0;/);
  });
});
