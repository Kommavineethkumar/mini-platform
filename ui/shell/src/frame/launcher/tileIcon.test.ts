import { describe, expect, it } from "vitest";
import { iconLayerCount } from "./tileIcon";

const app = (iconLayers?: string[]) => ({ manifest: { iconLayers } }) as Parameters<typeof iconLayerCount>[0];

describe("iconLayerCount", () => {
  it("is 0 for an app that ships no layers", () => {
    expect(iconLayerCount(app())).toBe(0);
    expect(iconLayerCount(app([]))).toBe(0);
  });

  it("is the number of layers the app ships", () => {
    expect(iconLayerCount(app(["icon/1-back.svg", "icon/2-body.svg", "icon/3-detail.svg"]))).toBe(3);
  });

  it("is 0 for a single layer, which is the whole icon", () => {
    expect(iconLayerCount(app(["icon/1-body.svg"]))).toBe(0);
  });
});
