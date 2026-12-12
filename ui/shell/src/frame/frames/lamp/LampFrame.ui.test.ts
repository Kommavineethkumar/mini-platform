// @vitest-environment happy-dom
// Lamp (frames/lamp/LampFrame.tsx): its registration. Which titles its strip lists and marks is model.ts (focusedRows,
// rowState, model.test.ts); the drawn geometry is checked in a real browser (frames.browser.mjs, CASES.lamp).
import { describe, expect, it } from "vitest";
import { FRAME_FIELD } from "../../../state/frameOptions";
import { frameDef } from "../registry";
import { ICONS } from "@mini/kit";
import { railGlyph } from "./LampFrame";

describe("lamp frame", () => {
  it("is registered, and reads its field where FRAME_FIELD says", () => {
    const def = frameDef("lamp");
    expect(def?.id).toBe("lamp");
    expect(def?.field).toBe(FRAME_FIELD.lamp);
    expect(def?.PaneHead).toBeTypeOf("function");
  });
});

describe("lamp rail glyphs", () => {
  const app = (id: string, category?: string) => ({ id, manifest: { name: id, category } }) as unknown as Parameters<typeof railGlyph>[0];
  it("draws each of Mini's apps as a kit line glyph", () => {
    for (const id of ["dev.mini.dashboard", "dev.mini.browser", "dev.mini.agent", "dev.mini.notes", "dev.mini.files", "dev.mini.terminal", "dev.mini.editor", "dev.mini.recipes", "dev.mini.sysmon", "dev.mini.vault", "dev.mini.builder", "dev.mini.teamboard"]) {
      expect(ICONS[railGlyph(app(id))], id).toBeTruthy();
    }
  });
  it("gives any other app its category's glyph, and a box when it has none", () => {
    expect(railGlyph(app("com.example.mail", "communication"))).toBe("mail");
    expect(railGlyph(app("com.example.x"))).toBe("box");
  });
});
