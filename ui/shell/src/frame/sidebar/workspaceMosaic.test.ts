import { describe, expect, it } from "vitest";
import { MOSAIC_PALETTES, MOSAIC_SIZE, mosaicHash, mosaicIndices, mosaicSpec } from "./WorkspaceMosaic";

describe("the workspace mosaic", () => {
  it("gives a workspace the same badge every time, and different workspaces different ones", () => {
    expect(mosaicHash("local:home")).toBe(mosaicHash("local:home"));
    expect(mosaicSpec("local:home")).toEqual(mosaicSpec("local:home"));
    const specs = ["local:home", "local:work", "ws_acme", "ws_beta", "proj-1", "proj-2"].map(mosaicSpec);
    expect(new Set(specs.map((s) => MOSAIC_PALETTES.indexOf(s.palette))).size).toBeGreaterThan(1);
    expect(new Set(specs.map((s) => s.angle)).size).toBe(specs.length);
    for (const s of specs) { expect(s.angle).toBeGreaterThanOrEqual(0); expect(s.angle).toBeLessThan(360); }
  });

  it("dithers a three-stop gradient over 14 × 14 pixels", () => {
    const px = mosaicIndices("local:home");
    expect(px).toHaveLength(MOSAIC_SIZE * MOSAIC_SIZE);
    expect([...px].every((v) => v >= 0 && v <= 2)).toBe(true);
    // Every stop shows, and the dither mixes neighbours (it is not three flat bands).
    expect(new Set(px).size).toBe(3);
    let changes = 0;
    for (let y = 0; y < MOSAIC_SIZE; y++) for (let x = 1; x < MOSAIC_SIZE; x++) if (px[y * MOSAIC_SIZE + x] !== px[y * MOSAIC_SIZE + x - 1]) changes++;
    expect(changes).toBeGreaterThan(MOSAIC_SIZE * 2);
  });
});
