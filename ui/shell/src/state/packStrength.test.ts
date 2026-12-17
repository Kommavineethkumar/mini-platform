// Theme strength (state/packStrength.ts): Low and High rescale how strongly a pack's surfaces are tinted, in linear light.
// Medium is the pack as written; Low keeps every surface's luminance; High never breaks a contrast floor; the choice is
// kept per device and unreadable values mean Medium.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseColor, relativeLuminance } from "@mini/kit";
import { BUILTIN_PACKS, checkContrast, type ThemePack } from "./themePack";
import { PACK_STRENGTH_LS, drawnPack, packStrength, readStrength, setPackStrength, strengthenPack } from "./packStrength";
import { must } from "../testSupport";

const SURF = ["ground", "raised", "raised2", "desk", "side", "wash", "field"] as const;
const night = (): ThemePack => must(BUILTIN_PACKS.find((p) => p.id === "night"));
const lum = (hex: string) => relativeLuminance(must(parseColor(hex)).rgb);
const chroma = (hex: string) => { const [r, g, b] = must(parseColor(hex)).rgb; return Math.max(r, g, b) - Math.min(r, g, b); };
const floors = (p: ThemePack, mode: "light" | "dark"): string[] => { const e: string[] = []; checkContrast(p[mode], mode, e); return e; };

let mem = new Map<string, string>();
beforeEach(() => {
  mem = new Map();
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
});
afterEach(() => { vi.unstubAllGlobals(); packStrength.value = "medium"; });

describe("strengthenPack", () => {
  it("returns the very same pack for Medium", () => {
    const p = night();
    expect(strengthenPack(p, "medium")).toBe(p);
  });
  it("Low keeps each surface's luminance and tints it less", () => {
    const low = strengthenPack(night(), "low");
    for (const mode of ["light", "dark"] as const) for (const s of SURF) {
      const was = night()[mode][s]; const now = low[mode][s];
      expect(Math.abs(lum(now) - lum(was))).toBeLessThan(0.01);
      expect(chroma(now)).toBeLessThanOrEqual(chroma(was) + 1 / 255);
    }
  });
  it("High never breaks a contrast floor, for any built-in pack", () => {
    for (const p of BUILTIN_PACKS) for (const mode of ["light", "dark"] as const) {
      expect(floors(strengthenPack(p, "high"), mode)).toEqual(floors(p, mode));
    }
  });
  it("leaves the text, accent and everything else of the pack alone", () => {
    const low = strengthenPack(night(), "low");
    expect(low.dark.ink).toBe(night().dark.ink);
    expect(low.dark.accent).toBe(night().dark.accent);
    expect(low.id).toBe("night");
    expect(low.radius).toBe(night().radius);
  });
  it("does not change the pack it was given", () => {
    const before = JSON.stringify(night());
    strengthenPack(night(), "low"); strengthenPack(night(), "high");
    expect(JSON.stringify(night())).toBe(before);
  });
  it("leaves a grey surface as it is at every strength", () => {
    const p = night();
    const grey: ThemePack = { ...p, dark: { ...p.dark, ground: "#202020" } };
    expect(strengthenPack(grey, "low").dark.ground).toBe("#202020");
    expect(strengthenPack(grey, "high").dark.ground).toBe("#202020");
  });
  it("never leaves a mode with more broken floors than it was written with, whatever the surfaces", () => {
    const p = night();
    for (const c of ["#3a1f6a", "#1f6a3a", "#6a1f1f", "#8a7a20", "#d8e8ff", "#ffe0e0", "#404040"]) {
      const odd: ThemePack = { ...p, dark: { ...p.dark, ground: c, raised: c, raised2: c, desk: c, side: c, wash: c, field: c } };
      expect(floors(strengthenPack(odd, "high"), "dark").length).toBeLessThanOrEqual(floors(odd, "dark").length);
    }
  });
});

describe("the saved choice", () => {
  it("reads Medium when nothing is saved or the value is not one of the three", () => {
    expect(readStrength()).toBe("medium");
    localStorage.setItem(PACK_STRENGTH_LS, JSON.stringify("loud")); expect(readStrength()).toBe("medium");
    localStorage.setItem(PACK_STRENGTH_LS, "{not json"); expect(readStrength()).toBe("medium");
  });
  it("saves Low and High, and removes the key for Medium", () => {
    setPackStrength("low");
    expect(JSON.parse(localStorage.getItem(PACK_STRENGTH_LS) ?? "null")).toBe("low");
    expect(readStrength()).toBe("low");
    setPackStrength("medium");
    expect(localStorage.getItem(PACK_STRENGTH_LS)).toBeNull();
  });
  it("draws a pack at the chosen strength, and null as null", () => {
    expect(drawnPack(null)).toBeNull();
    setPackStrength("low");
    expect(drawnPack("night")).toEqual(strengthenPack(night(), "low"));
    expect(drawnPack("no-such-pack")).toBeNull();
  });
});
