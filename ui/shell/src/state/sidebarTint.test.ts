import { describe, expect, it } from "vitest";
import { sidebarTintFromSettings } from "./sidebarTint";

describe("sidebar tint settings", () => {
  it("defaults safely, reads legacy values and prefers the independent setting", () => {
    expect(sidebarTintFromSettings({ appearance: "dark" })).toBe("clear");
    expect(sidebarTintFromSettings({ appearance: { sidebarTint: "invalid" } })).toBe("clear");
    expect(sidebarTintFromSettings({ appearance: { sidebarTint: "blue" } })).toBe("blue");
    for (const tint of ["clear", "orange", "green", "blue"] as const) {
      expect(sidebarTintFromSettings({ "appearance.sidebarTint": tint, appearance: { sidebarTint: "blue" } })).toBe(tint);
    }
  });
});
