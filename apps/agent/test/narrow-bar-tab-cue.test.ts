// The narrow header bar and the inspector's tab row, from the screenshot review of the redesigned Bots screens: at 360px
// the bar wrapped to two rows, and a tab row with more tabs than it holds gave no sign of them (the cut tab is not drawn).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/ui/agent.css", "utf8");
/** The body of the first rule for `selector`, searched from `from` (a block it sits in). */
const rule = (selector: string, from = "") => {
  const start = from ? css.indexOf(from) : 0;
  expect(start, `no block ${from}`).toBeGreaterThanOrEqual(0);
  const at = css.indexOf(`${selector} {`, start);
  expect(at, `no rule for ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
};

describe("the header bar in a phone-width pane", () => {
  const narrow = "@container ag-workspace (max-width: 400px)";
  it("fits one row at 360px: the buttons touch, Following is a square icon button, the sides are narrower", () => {
    // List toggle + Following + eleven 26px icon buttons = 338px; with 8px sides that is 354px of the 360.
    expect(rule(".ag-topbar", narrow)).toContain("gap: 0");
    expect(rule(".ag-topbar", narrow)).toContain("padding-inline: var(--sp-2)");
    expect(rule(".ag-topbar .ag-follow", narrow)).toContain("width: var(--icon-hit)");
    expect(rule(".ag-topbar .ag-follow", narrow)).toContain("padding-inline: 0");
  });

  it("hides no button and leaves the wide bar as it was", () => {
    const block = css.slice(css.indexOf(narrow), css.indexOf("}\n}", css.indexOf(narrow)));
    expect(block).not.toMatch(/display:\s*none/);
    expect(rule(".ag-topbar")).toContain("gap: var(--sp-2)");
    expect(rule(".ag-topbar")).toContain("padding: 0 var(--sp-3)");
  });
});

describe("the inspector's tab row when it holds fewer tabs than there are", () => {
  it("draws a quiet chevron beside the row on the side with more tabs, and none without overflow", () => {
    const base = rule(".ag-insp-tabrow::before, .ag-insp-tabrow::after");
    expect(base).toContain('content: ""');
    expect(base).toContain("display: none");
    expect(base).toContain("border: solid var(--ag-tabs-cue)");
    expect(base).toContain("pointer-events: none");
    expect(rule(".ag-insp-tabrow")).toContain("--ag-tabs-cue: var(--muted)");
    const end = rule('.ag-insp-tabrow:has(> .ag-insp-tabs > .mini-tabs:is([data-more-x="end"], [data-more-x="both"]))::after');
    expect(end).toContain("display: block");
    expect(end).toContain("rotate(-45deg)");
    const start = rule('.ag-insp-tabrow:has(> .ag-insp-tabs > .mini-tabs:is([data-more-x="start"], [data-more-x="both"]))::before');
    expect(start).toContain("display: block");
    expect(start).toContain("rotate(135deg)");
  });

  it("is stronger with more contrast and a system colour in forced colours", () => {
    expect(rule(':root[data-contrast="more"] .ag-insp-tabrow')).toContain("--ag-tabs-cue: var(--ink2)");
    expect(css).toContain("@media (forced-colors: active) { .ag-insp-tabrow { --ag-tabs-cue: CanvasText; } }");
  });

  it("is drawn by CSS around the row, so it is not an element to read or focus", () => {
    const src = readFileSync("src/ui/Inspector.tsx", "utf8");
    const tabs = src.slice(src.indexOf("function InspectorTabs"), src.indexOf("export function Inspector("));
    expect(tabs).toContain('<div class="ag-insp-tabrow">');
    expect(tabs).not.toMatch(/tabIndex|aria-hidden/);
  });
});
