// The fields a 1-shot `init` carries (CONTRACT § 5; the SDK's `InitBundle` reads exactly these names).
import { describe, expect, it } from "vitest";
import { initBundle, type InitBundleInput } from "./initBundle";

const base: InitBundleInput = {
  look: { accent: { accent: null }, contrast: { contrast: null }, pack: { tokens: null, layout: null } },
  visible: true, lifecycle: "active", motion: "system", sidebarVisible: true, audience: { locked: false }, eventsConnected: true,
};

describe("initBundle", () => {
  it("always carries the look, defaults included, and where the frame stands", () => {
    expect(initBundle(base)).toEqual({
      accent: null, onAccent: null, contrast: null, packTokens: null,
      sidebarVisible: true, audience: { locked: false }, visible: true, eventsConnected: true, lifecycle: "active", motion: "system",
    });
  });

  it("carries a chosen accent, more contrast and a pack's tokens and layout", () => {
    const out = initBundle({
      ...base,
      look: { accent: { accent: "#3366ff", onAccent: "#ffffff" }, contrast: { contrast: "more" }, pack: { tokens: { "--radius": "8px" }, layout: { field: "filled" } } },
    });
    expect(out).toMatchObject({ accent: "#3366ff", onAccent: "#ffffff", contrast: "more", packTokens: { "--radius": "8px" }, packLayout: { field: "filled" } });
  });

  it("carries packLook only when it says something", () => {
    const withLook = (look?: { c: Record<string, string>; m: string[] }) => ({ ...base, look: { ...base.look, pack: { ...base.look.pack, look } } });
    expect("packLook" in initBundle(base)).toBe(false);
    expect("packLook" in initBundle(withLook({ c: {}, m: [] }))).toBe(false);
    expect(initBundle(withLook({ c: { "btn-r": "12px" }, m: [] }))).toMatchObject({ packLook: { c: { "btn-r": "12px" }, m: [] } });
    expect(initBundle(withLook({ c: {}, m: ["flat"] }))).toMatchObject({ packLook: { c: {}, m: ["flat"] } });
  });

  it("says a hidden frame is hidden, with the sidebar closed and the event stream down", () => {
    expect(initBundle({ ...base, visible: false, lifecycle: "hidden", sidebarVisible: false, eventsConnected: false }))
      .toMatchObject({ visible: false, lifecycle: "hidden", sidebarVisible: false, eventsConnected: false });
  });

  it("leaves out a pack layout, a motion and layout overrides that say nothing", () => {
    const out = initBundle({ ...base, motion: "sideways", layoutOverrides: {} });
    expect("packLayout" in out).toBe(false);
    expect("motion" in out).toBe(false);
    expect("layoutOverrides" in out).toBe(false);
    expect(initBundle({ ...base, motion: "reduced", layoutOverrides: { density: "compact" } }))
      .toMatchObject({ motion: "reduced", layoutOverrides: { density: "compact" } });
  });

  it("carries Motion off beside reduced, and ignores it for the other levels", () => {
    expect(initBundle({ ...base, motion: "reduced", off: true })).toMatchObject({ motion: "reduced", off: true });
    expect("off" in initBundle({ ...base, motion: "reduced", off: false })).toBe(false);
    expect("off" in initBundle({ ...base, motion: "full", off: true })).toBe(false);
    expect("off" in initBundle({ ...base, motion: "system", off: true })).toBe(false);
  });

  it("carries Text size, density and Reduce transparency when given, nulls included", () => {
    expect(initBundle({ ...base, appearance: { textScale: 1.3, density: "compact", transparency: "reduced" } }))
      .toMatchObject({ textScale: 1.3, density: "compact", transparency: "reduced" });
    expect(initBundle({ ...base, appearance: { textScale: null, density: null, transparency: null } }))
      .toMatchObject({ textScale: null, density: null, transparency: null });
    expect("textScale" in initBundle(base)).toBe(false);
  });
});
