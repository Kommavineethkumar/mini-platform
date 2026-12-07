import { describe, expect, it } from "vitest";
import { AVATAR_LOOKS, avatarLook, contrastRatio, initialsOf } from "./avatar";

describe("avatar colours", () => {
  it("measures known ratios", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#d9822b", "#ffffff")).toBeCloseTo(2.93, 2);
  });
  it("gives every palette entry at least 4.5:1 for its text colour", () => {
    for (const l of AVATAR_LOOKS) expect(contrastRatio(l.bg, l.fg), `${l.bg} with ${l.fg}`).toBeGreaterThanOrEqual(4.5);
  });
  it("keeps the same person on the same colour", () => {
    expect(avatarLook("Asha Rao")).toBe(avatarLook("Asha Rao"));
    expect(AVATAR_LOOKS).toContain(avatarLook("x@example.com"));
  });
  it("takes initials from names and addresses", () => {
    expect(initialsOf("asha rao")).toBe("AR");
    expect(initialsOf("dan@example.com")).toBe("DE");
    expect(initialsOf("")).toBe("?");
  });
});
