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
