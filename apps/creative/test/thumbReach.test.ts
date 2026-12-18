// Within thumb reach (Labs): the plain rules of the dock at the foot of a narrow session.
import { describe, expect, it } from "vitest";
import { dockOf, dotsOf, slideFrom, thumbReachLab } from "../src/thumbReach";

const lanes = [
  { id: "ideas", title: "Ideas", add: "Add an idea" },
  { id: "shortlist", title: "Shortlist", add: "Add to the shortlist" },
  { id: "next", title: "Next steps", add: "Add a step" },
];

describe("within thumb reach", () => {
  it("is on only when the setting is exactly true", () => {
    expect(thumbReachLab(undefined)).toBe(false);
    expect(thumbReachLab({ labsThumbReach: "yes" })).toBe(false);
    expect(thumbReachLab({ labsThumbReach: true })).toBe(true);
  });

  it("offers the lanes either side, named, and the shown lane's own add wording", () => {
    expect(dockOf(lanes, 0)).toEqual({ prev: null, next: { at: 1, label: "On to Shortlist" }, add: "Add an idea", title: "Ideas" });
    expect(dockOf(lanes, 1)?.prev).toEqual({ at: 0, label: "Back to Ideas" });
    expect(dockOf(lanes, 2)?.next).toBeNull();
    expect(dockOf(lanes, 5)).toBeNull();
    expect(dockOf([], 0)).toBeNull();
  });

  it("draws a dot per lane, the shown one on, and lights only hidden lanes with new cards", () => {
    const fresh = (id: string) => id === "shortlist" || id === "ideas";
    expect(dotsOf(lanes, 0, fresh)).toEqual([
      { id: "ideas", on: true, fresh: false },
      { id: "shortlist", on: false, fresh: true },
      { id: "next", on: false, fresh: false },
    ]);
    expect(dotsOf(lanes, 2).every((d) => !d.fresh)).toBe(true);
  });

  it("slides the name in from the side the lane came from", () => {
    expect(slideFrom(0, 1)).toBe("next");
    expect(slideFrom(2, 0)).toBe("prev");
    expect(slideFrom(1, 1)).toBeNull();
  });
});
