import { describe, expect, it } from "vitest";
import { AVATAR_COLORS, avatarInk } from "./components";

function lum(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("Avatar initials", () => {
  it("read at 4.5:1 or better on every palette colour", () => {
    for (const c of AVATAR_COLORS) expect(ratio(c, avatarInk(c)), c).toBeGreaterThanOrEqual(4.5);
  });
  it("use dark ink on a light custom colour and white on a dark one", () => {
    expect(avatarInk("#f5d76e")).toBe("#111216");
    expect(avatarInk("#1f2a44")).toBe("#ffffff");
  });
  it("fall back to white when the colour is not a hex value", () => {
    expect(avatarInk("var(--agent)")).toBe("#ffffff");
  });
});
