import { describe, expect, it } from "vitest";
import { discoverKitPalette } from "../src/kitPalette";
import { toCanvas, type SessionBack } from "../src/handoff";
import type { Board } from "../src/model";

describe("Creative portable Board Kit discovery and handoff", () => {
  it("prefers Canvas active kit, falls back to Builder when Canvas is absent, and returns null when neither is installed", async () => {
    const canvasKit = { v: 1, id: "harbor", name: "Harbor", colors: { sky: "#cfe8ff", bad: "javascript:alert(1)" } };
    const builderKit = { v: 1, id: "sage", name: "Sage Studio", colors: { leaf: "#d7f0d4" } };

    const fromCanvas = await discoverKitPalette(async (action) => {
      if (action === "canvas.kit.list.v1") return { kits: [canvasKit], using: "harbor" };
      return { kits: [builderKit], using: "sage" };
    });
    expect(fromCanvas).toEqual({ id: "harbor", name: "Harbor", source: "canvas", colors: { sky: "#cfe8ff" } });

    const fromBuilder = await discoverKitPalette(async (action) => {
      if (action === "canvas.kit.list.v1") throw new Error("Canvas not installed");
      return { kits: [builderKit], using: "sage" };
    });
    expect(fromBuilder).toEqual({ id: "sage", name: "Sage Studio", source: "builder", colors: { leaf: "#d7f0d4" } });

    const neither = await discoverKitPalette(async () => {
      throw new Error("not installed");
    });
    expect(neither).toBeNull();
  });

  it("carries validated kitId on toCanvas only when provided and ignores invalid kit ids", () => {
    const s: SessionBack = { session: "s1", title: "Pitch", kind: "brainstorm" };
    const board: Board = { lanes: [], cards: 0, votes: 0 };

    const plain = toCanvas(s, board, false, "abcd1234", 1000);
    expect("kitId" in plain.handoff).toBe(false);

    const withKit = toCanvas(s, board, false, "abcd1234", 1000, undefined, "studio-harbor");
    expect(withKit.handoff.kitId).toBe("studio-harbor");

    const invalidKit = toCanvas(s, board, false, "abcd1234", 1000, undefined, "../bad");
    expect("kitId" in invalidKit.handoff).toBe(false);
  });
});
