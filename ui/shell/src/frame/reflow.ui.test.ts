// Reflow (WCAG 1.4.10) and text resize (1.4.4): a stage too narrow for its columns at MIN_PANE each shows one pane at a
// time with a switcher instead of clipping them or stacking blank boxes. jsdom has no layout, so the rule itself is
// tested in state/layout.narrow.test.ts (columnsFit, shownColumn); this checks the shell wires it and no old CSS fights it.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MIN_PANE, PANE_GAP, columnsFit } from "../state/layout";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "..", "styles.css"), "utf8");
const panes = readFileSync(join(here, "Panes.tsx"), "utf8");

describe("panes reflow below the width their columns need", () => {
  it("a 320 px stage (and 200% zoom of 640 px) never holds two columns", () => {
    expect(columnsFit(320, 2)).toBe(false);
    expect(columnsFit(320, 3)).toBe(false);
    expect(columnsFit(2 * MIN_PANE + PANE_GAP, 2)).toBe(true);
  });

  it("measures the stage instead of guessing from the window width", () => {
    expect(panes).toMatch(/columnsFit\(stageW, l\.mode\)/);
    // The observer body may span lines; it must read the last entry's content width and apply it to the stage.
    expect(panes).toMatch(
      /new ResizeObserver\(\(entries\) => \{\s*const w = entries\[entries\.length - 1\]\?\.contentRect\.width;[\s\S]*?applyStageWidth\(el, w\)/,
    );
    expect(panes).not.toMatch(/matchMedia\([^)]*max-width/);
  });

  it("no viewport media query stacks or reflows the pane grid any more", () => {
    expect(css).not.toMatch(/@media \(max-width: \d+px\) \{\n\s*\.shell[^{]*\.panes\[data-cols/);
  });

  it("narrowed, the grid is one track wide and the switcher sits above it", () => {
    expect(panes).toMatch(/const templateCols = narrow \? "minmax\(0, 1fr\)"/);
    expect(css).toMatch(/\.panes\[data-switch\] \{ top: calc\(var\(--stage-strip, 0px\) \+ var\(--ps-h\)/);
    // The strip (and so each tab) is never shorter than a target plus its padding: 44px tabs under a finger.
    expect(css).toMatch(/--ps-h: max\(var\(--pane-switch-h, 34px\), calc\(var\(--hit\) \+ 2 \* var\(--sp-05\)\)\)/);
  });
});
