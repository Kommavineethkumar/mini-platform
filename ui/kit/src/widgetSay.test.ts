import { describe, expect, it } from "vitest";
import { sayIn, shorter } from "./widgetSay";

const upTo = (n: number) => (s: string) => s.length <= n;
const LINE = "Couldn't refresh: the portal did not answer. 5 min ago";

describe("the words a state line has room for", () => {
  it("drops its last part first, and never cuts a word", () => {
    expect(sayIn(LINE, upTo(100))).toBe(LINE);
    expect(sayIn(LINE, upTo(50))).toBe("Couldn't refresh: the portal did not answer");
    expect(sayIn(LINE, upTo(20))).toBe("Couldn't refresh");
  });
  it("keeps the first part when nothing fits", () => {
    expect(sayIn("Paused: used too much. Resume it in Settings › Advanced › Diagnostics.", upTo(2))).toBe("Paused");
    expect(sayIn("Out of date", upTo(2))).toBe("Out of date");
  });
  it("ends at a middle dot and a comma, not inside a figure", () => {
    expect(shorter("Not answering · 3 h ago")).toEqual(["Not answering · 3 h ago", "Not answering"]);
    expect(shorter("Used 1,204.5 MB, resting")).toEqual(["Used 1,204.5 MB, resting", "Used 1,204.5 MB"]);
  });
});
