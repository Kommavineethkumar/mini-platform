// @vitest-environment happy-dom
// The frames' account menu must never be sent up from a button that has no room above it: the kit Popover then pushes it back
// down from the window's top edge, over its own button and under macOS's window buttons (Tint's workspace row, 44px down).
import { describe, expect, it } from "vitest";
import { accountMenuSide } from "./actions";

describe("the side the account menu opens on", () => {
  it("hangs below a button in the upper half of the window", () => {
    // Tint's workspace row on a 1280x820 window: 44px down, 32px tall.
    expect(accountMenuSide({ top: 44, bottom: 76 }, 820)).toEqual({ y: 82, up: false });
  });

  it("grows up from a button in the lower half", () => {
    // The account control at the foot of a frame's side surface.
    expect(accountMenuSide({ top: 778, bottom: 810 }, 820)).toEqual({ y: 772, up: true });
  });

  it("starts below the macOS window buttons whenever it opens downwards", () => {
    for (const top of [8, 44, 200]) expect(accountMenuSide({ top, bottom: top + 32 }, 820).y).toBeGreaterThanOrEqual(40);
  });
});
