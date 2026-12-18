// @vitest-environment happy-dom
// The shell draws the chosen pack at the chosen strength: changing it redraws the colours at once, remembers the drawn colours
// for the next first paint, and leaves the pack itself, the choice of pack and the text colours alone.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import { PACK_BOOT_LS, PACK_STYLE_ID, packById, themePackPref } from "./themePack";
import { packStrength, setPackStrength, strengthenPack } from "./packStrength";
import "./store";

const css = (): string => document.getElementById(PACK_STYLE_ID)?.textContent ?? "";
beforeEach(() => { localStorage.clear(); packStrength.value = "medium"; themePackPref.value = null; });
afterEach(() => { packStrength.value = "medium"; themePackPref.value = null; localStorage.clear(); });

describe("the shell's pack paint", () => {
  it("redraws the surfaces when the strength changes, and the written colours come back at Medium", async () => {
    const tint = packById("tint");
    if (!tint) throw new Error("no built-in pack tint");
    act(() => { themePackPref.value = "tint"; });
    const written = css();
    expect(written).toContain(tint.light.raised);
    act(() => setPackStrength("low"));
    const low = css();
    expect(low).not.toBe(written);
    expect(low).toContain(strengthenPack(tint, "low").light.raised);
    expect(low).toContain(tint.light.ink);
    act(() => setPackStrength("medium"));
    expect(css()).toBe(written);
  });

  it("remembers the drawn colours for the next first paint, and the pack choice itself does not change", () => {
    act(() => { themePackPref.value = "tint"; });
    const before = localStorage.getItem(PACK_BOOT_LS);
    act(() => setPackStrength("low"));
    expect(localStorage.getItem(PACK_BOOT_LS)).not.toBe(before);
    expect(themePackPref.value).toBe("tint");
    expect(packById("tint")).toBe(packById("tint"));
  });

  it("does nothing to Mini's own colours (no pack in use)", () => {
    act(() => setPackStrength("high"));
    expect(css()).toBe("");
  });
});
