// The bar's dock (frames/sheet/dock.ts): where a drag of the tray leaves the bar.
import { describe, expect, it } from "vitest";
import { dockAfterDrag, dockOption, otherDock } from "./dock";

// A sheet 8px from the top and 784px tall: its middle is at 400.
const SHEET = [8, 784] as const;

describe("the bar's dock", () => {
  it("keeps the dock for a press or a drag under 4px", () => {
    expect(dockAfterDrag("bottom", 3, 700, ...SHEET)).toBe("bottom");
    expect(dockAfterDrag("top", -3, 26, ...SHEET)).toBe("top");
    expect(dockAfterDrag("bottom", 0, 100, ...SHEET)).toBe("bottom");
  });
  it("docks top when the bar's middle is in the upper half, bottom otherwise", () => {
    expect(dockAfterDrag("bottom", -600, 100, ...SHEET)).toBe("top");
    expect(dockAfterDrag("top", 600, 640, ...SHEET)).toBe("bottom");
  });
  it("decides on the bar's middle: top + 32 against the sheet's middle", () => {
    expect(dockAfterDrag("bottom", -5, 367, ...SHEET)).toBe("top");
    expect(dockAfterDrag("bottom", -5, 368, ...SHEET)).toBe("bottom");
  });
  it("toggles to the other dock, and reads the option", () => {
    expect(otherDock("top")).toBe("bottom");
    expect(otherDock("bottom")).toBe("top");
    expect(dockOption("top")).toBe("top");
    expect(dockOption("bottom")).toBe("bottom");
    expect(dockOption(undefined)).toBe("bottom");
    expect(dockOption("left")).toBe("bottom");
  });
});
