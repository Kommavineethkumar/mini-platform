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
