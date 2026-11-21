// Reflow (WCAG 1.4.10) and text resize (1.4.4): with n columns at MIN_PANE each, a window narrower than the docked
// sidebar plus the columns must stack them instead of clipping them. jsdom has no layout, so this reads styles.css:
// the breakpoints are measured against MIN_PANE and the sidebar width, and the stacking rules must not rely on JS.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MIN_PANE, PANE_GAP } from "../state/layout";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf8");
const SIDEBAR = Number(/--sbw:\s*(\d+)px/.exec(css)?.[1]);
const need = (n: number, sidebar: number) => sidebar + n * MIN_PANE + (n - 1) * PANE_GAP;

/** The max-width of the media block that stacks `selector`. */
function breakpoint(selector: string): number {
  for (const m of css.matchAll(/@media \(max-width: (\d+)px\) \{\n\s*([^{]+)\{/g)) if (m[2]!.trim() === selector) return Number(m[1]);
  throw new Error(`styles.css has no stacking block for ${selector}`);
}

describe("panes reflow below the width their columns need", () => {
  it("reads the docked sidebar width from the shell", () => {
    expect(SIDEBAR).toBeGreaterThan(0);
  });

  it("stacks 2 and 3 columns before they would clip, with the sidebar docked or hidden", () => {
    for (const n of [2, 3]) {
      expect(breakpoint(`.shell:not(.nosb) .panes[data-cols="${n}"]`), `${n} columns, sidebar docked`).toBeGreaterThanOrEqual(need(n, SIDEBAR));
      expect(breakpoint(`.shell.nosb .panes[data-cols="${n}"]`), `${n} columns, no sidebar`).toBeGreaterThanOrEqual(need(n, 0));
    }
  });

  it("covers a 320 px viewport (and 200% zoom of 640 px) in every case", () => {
    for (const n of [2, 3]) {
      expect(breakpoint(`.shell:not(.nosb) .panes[data-cols="${n}"]`)).toBeGreaterThanOrEqual(640);
      expect(breakpoint(`.shell.nosb .panes[data-cols="${n}"]`)).toBeGreaterThanOrEqual(need(n, 0) - 1);
    }
  });

  it("stacks in one scrolling column, overriding the inline tracks, and drops the grips", () => {
    const block = css.slice(css.indexOf("/* Reflow (WCAG 1.4.10"), css.indexOf("/* Reflow (WCAG 1.4.10") + 3000);
    expect(block).toMatch(/grid-template-columns: minmax\(0, 1fr\) !important/);
    expect(block).toMatch(/grid-template-rows: none !important/);
    expect(block).toMatch(/overflow-y: auto/);
    expect(block).toMatch(/> :is\(\.pane, \.slot-empty\) \{ grid-column: 1 !important; grid-row: auto !important; \}/);
    expect(block).toMatch(/> \.grip \{ display: none; \}/);
  });

  it("does not touch Panes.tsx's tracks or remount anything (state survives the breakpoint)", () => {
    const panes = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "Panes.tsx"), "utf8");
    expect(panes).not.toMatch(/matchMedia\([^)]*max-width/);
    expect(panes).not.toMatch(/innerWidth\s*[<>]=?\s*\d{3}\b.*cols/);
  });
});
