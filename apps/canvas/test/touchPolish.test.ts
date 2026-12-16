// Touch and small screens: under a finger every toolbar button, colour swatch and panel close button is a 44 px target
// and answers a press; on a phone-sized pane Layers and Comments open as a sheet from the bottom; and less motion turns
// all of that off, both for the system setting and for Mini's own (html[data-motion="reduced"]).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BAR_FILLS, BAR_SIZE, BAR_TOUCH_SIZE, fingerSized } from "../src/recolour";
import { requireFixture } from "./fixtures/requireFixture";

const css = readFileSync(join(__dirname, "..", "src", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the first `@media <query> {…}` block that holds `needle`, braces matched. */
function block(query: string, needle: string): string {
  let from = 0;
  for (;;) {
    const at = css.indexOf(`@media ${query} {`, from);
    if (at < 0) return "";
    let depth = 0, i = css.indexOf("{", at);
    const start = i + 1;
    for (; i < css.length; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}" && --depth === 0) break;
    }
    const body = css.slice(start, i);
    if (body.includes(needle)) return body;
    from = i;
  }
}
/** The declarations of every rule in `body` whose selector matches `sel`. */
const decls = (body: string, sel: RegExp) => [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => sel.test(requireFixture(m[1], "CSS selector"))).map((m) => requireFixture(m[2], "CSS declarations")).join(";");

describe("touch targets", () => {
  const coarse = block("(pointer: coarse)", ".colour-chip");
  it("lives behind (pointer: coarse) and honours a host that marks the pointer fine", () => {
    expect(coarse).not.toBe("");
    for (const rule of coarse.match(/[^{}]+\{/g) ?? []) for (const sel of rule.slice(0, -1).split(/,(?![^(]*\))/)) expect(sel.trim()).toMatch(/^:root:not\(\[data-pointer="fine"\]\) /);
  });

  it("gives toolbar buttons, panel close buttons and colour swatches at least the 44 px --hit", () => {
    const hit = decls(coarse, /\.bar :is\(\.btn, \.ib, \.mini-seg > button\)/);
    expect(hit).toMatch(/min-width: var\(--hit\)/);
    expect(hit).toMatch(/min-height: var\(--hit\)/);
    expect(decls(coarse, /:is\(\.layers-head, \.chat-head, \.annot-head\) \.ib/)).toMatch(/min-height: var\(--hit\)/);
    const chip = decls(coarse, /:is\(\.colour-chip, \.review-swatch\) $/);
    expect(chip).toMatch(/width: var\(--hit\)/);
    expect(chip).toMatch(/height: var\(--hit\)/);
  });

  it("gives the presenting bar, the notice's Undo and Dismiss, and the comment markers a 44 px target", () => {
    const hit = decls(coarse, /:is\(\.canvas-present-bar, \.toast-wrap\) :is\(\.btn, \.ib\)/);
    expect(hit).toMatch(/min-width: var\(--hit\)/);
    expect(hit).toMatch(/min-height: var\(--hit\)/);
    // The marker keeps its drawn size; an invisible edge around it takes the finger.
    expect(decls(coarse, /\.fb-pin::before/)).toMatch(/inset: min\(0px, calc\(\(100% - var\(--hit\)\) \/ 2\)\)/);
    expect(css).toMatch(/\.canvas-app \.fb-pin \{[^}]*min-width: 24px; height: 24px;/);
  });

  it("keeps the mouse sizes outside the coarse block", () => {
    expect(css).toMatch(/\.canvas-app \.colour-chip \{[^}]*width: 28px; height: 28px;/);
    expect(css).toMatch(/\.canvas-app \.review-swatch \{ width: 20px; height: 20px;/);
  });

  it("presses toolbar buttons and swatches to .96 with the fast token, on a finger only", () => {
    const pressed = decls(coarse, /:active/);
    expect(pressed).toMatch(/transform: scale\(\.96\)/);
    expect(pressed).toMatch(/transition-duration: var\(--dur-fast\)/);
    const outside = css.replace(coarse, "");
    expect(decls(outside, /:active/)).not.toMatch(/scale\(\.96\)/);
  });

  it("eases colours only with the fast token and the theme's ease", () => {
    for (const m of coarse.matchAll(/transition: ([^;]+);/g)) {
      for (const part of requireFixture(m[1], "transition list").split(/,\s*/)) expect(part).toMatch(/^(color|background-color|transform) var\(--dur-fast\) var\(--ease\)$/);
    }
  });

  it("sizes the colour bar from the same numbers styles.css uses", () => {
    expect(BAR_TOUCH_SIZE.w).toBe(BAR_FILLS.length * 44 + (BAR_FILLS.length - 1) * 2 + 8);
    expect(BAR_TOUCH_SIZE.h).toBe(44 + 8);
    expect(decls(coarse, /\.colour-bar/)).toMatch(/height: calc\(var\(--hit\) \+ 8px\)/);
    expect(BAR_SIZE.h).toBe(36);
  });

  it("asks for the finger-sized bar only for a coarse pointer the host has not marked fine", () => {
    const doc = (pointer?: string) => ({ documentElement: { getAttribute: () => pointer ?? null } }) as unknown as Document;
    const win = (matches: boolean, pointer?: string) => ({ matchMedia: () => ({ matches }), document: doc(pointer) });
    expect(fingerSized(win(true))).toBe(true);
    expect(fingerSized(win(true, "coarse"))).toBe(true);
    expect(fingerSized(win(true, "fine"))).toBe(false);
    expect(fingerSized(win(false))).toBe(false);
    expect(fingerSized({})).toBe(false);
  });
});

describe("Layers and Comments on a phone-sized pane", () => {
  const narrow = block("(max-width: 560px)", "canvas-sheet-in");
  it("open as a sheet from the bottom edge that slides up, and slide back down as Layers or Comments closes", () => {
    const sheet = decls(narrow, /\.layers-pane, \.canvas-app \.chat\.feedback/);
    expect(sheet).toMatch(/inset: auto 0 0 0/);
    expect(sheet).toMatch(/animation-name: canvas-sheet-in/);
    expect(decls(narrow, /\.layers-pane\[data-leaving\]/)).toMatch(/animation-name: canvas-sheet-out/);
    expect(decls(narrow, /\.chat\.feedback\[data-leaving\]/)).toMatch(/animation-name: canvas-sheet-out/);
    // On a wide pane both slide out to the side.
    expect(decls(css, /\.chat\.feedback\[data-leaving\]/)).toMatch(/animation: canvas-slide-out var\(--dur-exit/);
    expect(css).toMatch(/@keyframes canvas-sheet-in \{ from \{ opacity: 0; transform: translateY\(100%\); \}/);
    expect(css).toMatch(/@keyframes canvas-sheet-out \{[^}]*\} to \{ opacity: 0; transform: translateY\(100%\); \}/);
  });
});

describe("touch: sheets and the text being typed", () => {
  it("gives the buttons in the Comments and Chat sheets and the Layers rows a 44 px target under a finger", () => {
    const coarse = block("(pointer: coarse)", ".colour-chip");
    expect(decls(coarse, /\.chat \.btn/)).toMatch(/min-height: var\(--hit\)/);
    expect(decls(coarse, /\.layers button/)).toMatch(/min-height: var\(--hit\)/);
  });

  it("moves the overview aside while a shape's text is edited on a narrow board or under a finger", () => {
    const body = block("(max-width: 760px), (pointer: coarse)", ".text-edit");
    expect(decls(body, /:has\(\.text-edit\) \.canvas-overview\[data-shown\]/)).toMatch(/opacity: 0; pointer-events: none/);
  });
});

describe("less motion", () => {
  const media = block("(prefers-reduced-motion: reduce)", ".colour-chip");
  const reduced = [...css.matchAll(/(:root\[data-motion="reduced"\][^{]*)\{([^}]*)\}/g)];
  const inReduced = (sel: RegExp, decl: RegExp) => reduced.some((m) => sel.test(requireFixture(m[1], "CSS selector")) && decl.test(requireFixture(m[2], "CSS declarations")));

  it("turns the sheets, the press and the swatch transition off for the system setting", () => {
    expect(decls(media, /\.layers-pane, \.canvas-app \.chat\.feedback/)).toMatch(/animation: none/);
    for (const pane of [/\.layers-pane\[data-leaving\]/, /\.chat\.feedback\[data-leaving\]/]) expect(decls(media, pane)).toMatch(/animation: none; visibility: hidden/);
    expect(decls(media, /:is\(\.colour-chip, \.review-swatch\) $/)).toMatch(/transition: none/);
    expect(decls(media, /:active/)).toMatch(/transform: none/);
  });

  it("does the same for Mini's own less-motion setting", () => {
    expect(inReduced(/:is\(\.layers-pane, \.chat, \.chat\.feedback, \.colour-bar\)/, /animation: none/)).toBe(true);
    expect(inReduced(/\.layers-pane\[data-leaving\]/, /visibility: hidden/)).toBe(true);
    expect(inReduced(/\.chat\.feedback\[data-leaving\]/, /visibility: hidden/)).toBe(true);
    expect(inReduced(/\.chat\.feedback\[data-leaving\]/, /animation: none/)).toBe(true);
    expect(inReduced(/:is\(\.colour-chip, \.review-swatch\) $/, /transition: none/)).toBe(true);
    expect(inReduced(/\.bar :is\(\.btn, \.ib\):active/, /transform: none/)).toBe(true);
  });

  it("comes after the rules it turns off, so it wins", () => {
    expect(css.indexOf(media)).toBeGreaterThan(css.indexOf("canvas-sheet-in;"));
    expect(css.lastIndexOf(':root[data-motion="reduced"]:not([data-pointer="fine"])')).toBeGreaterThan(css.indexOf("scale(.96)"));
  });
});
