import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FrameDef } from "./registry";
import { FRAMES, frameDef } from "./registry";

const stub: FrameDef = { id: "lamp", Chrome: () => null, field: "none" };

describe("frame registry", () => {
  let saved: FrameDef | undefined;
  beforeEach(() => {
    saved = FRAMES.lamp;
  });
  afterEach(() => {
    if (saved === undefined) delete FRAMES.lamp;
    else FRAMES.lamp = saved;
  });

  it("has no def for classic: that frame is Frame.tsx's own path", () => {
    expect(frameDef("classic")).toBeNull();
  });

  it("has no def for a frame that is not registered", () => {
    delete FRAMES.lamp;
    expect(frameDef("lamp")).toBeNull();
  });

  it("returns the def of a registered frame", () => {
    FRAMES.lamp = stub;
    expect(frameDef("lamp")).toBe(stub);
  });

  it("keys every def by its own id", () => {
    FRAMES.lamp = stub;
    for (const [key, def] of Object.entries(FRAMES)) expect(def.id).toBe(key);
  });
});
