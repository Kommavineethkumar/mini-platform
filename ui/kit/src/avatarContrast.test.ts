import { describe, expect, it } from "vitest";
import { AVATAR_COLORS } from "./components";
import { contrastRatio } from "./contrast";

describe("avatar fills", () => {
  it("keep the white initials at 4.5:1", () => {
    for (const c of AVATAR_COLORS) expect(contrastRatio("#ffffff", c), c).toBeGreaterThanOrEqual(4.5);
  });
});
