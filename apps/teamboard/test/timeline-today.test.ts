// Team board timeline at 700px (tint light): the Today tag sat over its own week's label, which read "De" under it, and
// the sideways-scrolling schedule gave no sign of the days past its right edge.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { weeksClearOfToday } from "../src/TimelineView";

describe("timeline header", () => {
  const weeks = [{ offset: 0, label: "Nov 30" }, { offset: 7, label: "Dec 7" }, { offset: 14, label: "Dec 14" }];
  it("drops the week label the Today tag would cover, keeping the others", () => {
    expect(weeksClearOfToday(weeks, 9).map((w) => w.label)).toEqual(["Nov 30", "Dec 14"]);
    expect(weeksClearOfToday(weeks, 6).map((w) => w.label)).toEqual(["Nov 30", "Dec 14"]);
    expect(weeksClearOfToday(weeks, 11).map((w) => w.label)).toEqual(["Nov 30", "Dec 7", "Dec 14"]);
  });
  it("keeps every label when today is outside the range", () => {
    expect(weeksClearOfToday(weeks, -1)).toHaveLength(3);
  });
  it("fades the edge of the schedule that hides more days", () => {
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.tl-scroll\[data-more-end\] \{[^}]*mask-image/);
    const src = readFileSync(new URL("../src/TimelineView.tsx", import.meta.url), "utf8");
    expect(src).toContain('toggleAttribute("data-more-end"');
  });
});
