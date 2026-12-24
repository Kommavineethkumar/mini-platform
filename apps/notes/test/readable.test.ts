import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

describe("Notes text and states read", () => {
  it("no rule draws text in a fill colour or dims it under 4.5:1", () => {
    expect(unreadable("src")).toEqual([]);
  });
  it("a past run's mark has a shape for each outcome, not only a colour", () => {
    const css = readFileSync("src/runs/runs.css", "utf8");
    expect(css).toMatch(/\.run-dot\.warn \{[^}]*rotate\(45deg\)/);
    expect(css).toMatch(/\.run-dot\.danger \{[^}]*border-radius: 0/);
  });
  it("forced colours outline the open source and the selected brief section", () => {
    expect(readFileSync("src/styles.css", "utf8")).toMatch(/\.rail-row\[aria-current="page"\], \.notes \.brief-section\.sel \{ outline: 1px solid Highlight/);
  });
});
