// The Matte pack's colours keep their contrast: white on the lit key (text 4.5:1), the lit key against the desk and the ground
// (icons and shapes 3:1), and the muted and faint inks on every surface the pages put small text on.
import { describe, expect, it } from "vitest";
import pack from "./theme.json";

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe.each(["light", "dark"] as const)("matte %s", (mode) => {
  const t = pack.theme.tokens[mode] as Record<string, string>;
  it("text on the lit key is 4.5:1", () => expect(ratio(t["on-accent"]!, t["x-lit"]!)).toBeGreaterThanOrEqual(4.5));
  it("the lit key stands 3:1 off the desk and the ground", () => {
    expect(ratio(t["x-lit"]!, t.desk!)).toBeGreaterThanOrEqual(3);
    expect(ratio(t["x-lit"]!, t.ground!)).toBeGreaterThanOrEqual(3);
  });
  it("muted and faint ink are 4.5:1 on the ground, raised, field and desk", () => {
    for (const ink of ["muted", "faint"]) for (const s of ["ground", "raised", "field", "desk"]) expect(ratio(t[ink]!, t[s]!), `${ink} on ${s}`).toBeGreaterThanOrEqual(4.5);
  });
  // The gate measured the segmented control's unselected label (muted ink) on the track's fill, #3c3e3f in dark, at 4.46:1 as drawn.
  it("muted ink clears 4.6:1 (4.5 plus the anti-aliasing margin) on the kit's segmented-control track", () => {
    if (mode === "dark") expect(ratio(t.muted!, "#3c3e3f")).toBeGreaterThanOrEqual(4.6);
  });
});
