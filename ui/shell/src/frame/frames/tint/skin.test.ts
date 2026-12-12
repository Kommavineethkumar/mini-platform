import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./tint.css", import.meta.url), "utf8");

describe("tint stage cards", () => {
  it("skins an empty pane slot like the view card, below the strip row", () => {
    const rule = css.match(/\.shell \.panes > \.slot-empty \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/margin-top: var\(--tint-bar\)/);
    expect(rule).toMatch(/border-radius: var\(--tint-r-view\)/);
    expect(rule).toMatch(/box-shadow: var\(--tint-view\)/);
  });

  it("gives the pane the view card's corners, which the framed app's host copies", () => {
    expect(css).toMatch(/> \.pane \{ border-radius: var\(--tint-r-view\) !important; \}/);
  });
});

// At 390 wide the strip's sidebar button, lead, three nav buttons, field, tabs, More and the view's menu need 448px of a 374px
// strip while it keeps 66px for window buttons; off macOS there are none, and a 390px window only exists off macOS.
describe("tint strip in a phone-width pane", () => {
  const narrow = css.match(/@container tint-pane \(max-width: 479px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
  it("keeps only the room the window buttons take, not a fixed 66px", () => {
    const pad = narrow.match(/\.tint-strip:has\(\[data-tint-side-btn\]\) \{([^}]*)\}/)?.[1] ?? "";
    expect(pad).toMatch(/padding-left: max\(var\(--sp-05\), calc\(var\(--frame-traffic-left, 0px\) - var\(--frame-left, 0px\)\)\)/);
    expect(pad).not.toMatch(/66px/);
  });
  it("closes the strip's gaps and lets the field narrow", () => {
    expect(narrow).toMatch(/\.tint-strip \{ gap: 0; \}/);
    expect(narrow).toMatch(/\.tint-field \{ min-width: 72px; \}/);
  });
});

// The strip's width rules live in container queries (jsdom reads no CSS, so the browser suite's "strips stay inside their panes" proves the
// effect; this keeps the rules from being edited away unseen).
describe("tint strip width rules", () => {
  it("shows the lead's name only in a pane of 520px or more", () => {
    expect(css).toMatch(/@container tint-pane \(min-width: 520px\) \{\s*:root\[data-frame="tint"\] \.tint-strip:is\(:hover, :focus-within, :has\(\[aria-expanded="true"\]\)\) \.tint-lead \.tint-lb \{/);
    expect(css).not.toMatch(/^:root\[data-frame="tint"\] \.tint-strip:is\(:hover[^\n]*\.tint-lb \{/m);
  });
  it("lets the address field give up room in a pane under 460px and under 340px", () => {
    expect(css).toMatch(/@container tint-pane \(max-width: 460px\) \{ :root\[data-frame="tint"\] \.tint-field \{ min-width: 80px; \} \}/);
    expect(css).toMatch(/@container tint-pane \(max-width: 340px\) \{ :root\[data-frame="tint"\] \.tint-field \{ min-width: 36px; \} \}/);
  });
  it("drops the tab chip and narrows the field under a finger in a pane under 460px", () => {
    expect(css).toMatch(/\[data-pointer="coarse"\] \.tint-tools \[data-testid="band-tabs"\] \{ display: none; \}/);
    expect(css).toMatch(/\[data-pointer="coarse"\] \.tint-field \{ min-width: 52px; \}/);
  });
});

describe("tint menus beside the window buttons", () => {
  it("caps a menu's height so it cannot reach up under the window buttons", () => {
    expect(css).toMatch(/:root\[data-frame="tint"\]:has\(\.shell\.traffic\) \.mini-menu \{ max-height: calc\(var\(--vvh\) - var\(--traffic-h\) - 16px\); \}/);
  });
});

describe("tint close button states", () => {
  it("hovers lighter than it presses", () => {
    expect(css).toMatch(/\.tint-x:is\(:hover, :focus-visible\)::after \{ background: var\(--tint-hover\); \}/);
    expect(css).toMatch(/\.tint-x:active::after \{ background: var\(--tint-press\); \}/);
  });
});

describe("tint search row hover", () => {
  it("lays the hover tint over the lighter fill so it shows on the white narrow card", () => {
    expect(css).toMatch(/\.tint-search:hover \{ background: var\(--tint-strip-on\) linear-gradient\(var\(--tint-hover\), var\(--tint-hover\)\); \}/);
  });
});

describe("tint reduced motion", () => {
  it("stops the press scale and colour fades of the sidebar rows, tiles and strip buttons too", () => {
    const n = css.split(".tint-glyph, .tint-hit, .tint-ib, .tint-add, .tint-x, .tint-tile, .tint-strip .ib, .panes > .pane) { transition: none; }").length - 1;
    expect(n).toBe(2);
  });
});

describe("tint tab list inset (the mock's .br-tabs)", () => {
  it("insets list rows 6px and lines the heading up at x=24 in the 256px side", () => {
    expect(css).toMatch(/\.tint-sec ul \{ margin: 0; padding: 0 var\(--sp-15\);/);
    expect(css).toMatch(/padding: var\(--sp-3\) calc\(var\(--sp-25\) \+ var\(--sp-1\)\) var\(--sp-1\);/);
  });
});
