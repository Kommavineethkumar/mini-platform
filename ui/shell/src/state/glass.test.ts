// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import {
  effectiveLook, GLASS_DEFAULTS, glassClarity, glassFromSettings, glassReflection, glassSnapshot, glassTintStrength, lookPref, materialField, reduceTransparency, REFLECTION_PRESETS,
  reflectionPreset, setGlassClarity, setGlassReflection, setGlassSupported, setGlassTintStrength, setGlassWallpaper, setLook, syncGlassPrefs,
} from "./glass";
import "./store";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const flush = () => new Promise((r) => setTimeout(r, 0));
const saved = () => vi.mocked(api.saveCoreSettings).mock.calls.map(([patch]) => patch);

let server: Record<string, unknown> = {};
beforeEach(() => {
  server = {};
  vi.mocked(api.saveCoreSettings).mockClear();
  vi.mocked(api.saveCoreSettings).mockImplementation(async (patch) => { Object.assign(server, patch); return server; });
  vi.mocked(api.coreSettings).mockImplementation(async () => ({ ...server }));
});
afterEach(async () => {
  await flush();
  syncGlassPrefs({}, glassSnapshot());
  setGlassSupported(false);
  reduceTransparency.value = false;
});

describe("glass settings", () => {
  it("defaults to Classic with the reflections off, and ignores unknown or out-of-range values", () => {
    expect(glassFromSettings({})).toEqual(GLASS_DEFAULTS);
    expect(GLASS_DEFAULTS.look).toBe("classic");
    expect(GLASS_DEFAULTS.reflection).toEqual(REFLECTION_PRESETS.off);
    expect(GLASS_DEFAULTS.reflection.follow).toBe(false);
    expect(GLASS_DEFAULTS.clarity).toBe(50); // halfway between the full legibility floor and bare glass (glassBridge.ts floorAlpha)
    const bad = glassFromSettings({
      "appearance.look": "glass", "appearance.glass.wallpaper": "  ", "appearance.glass.style": "frosted", "appearance.glass.tint": "red",
      "appearance.glass.tintStrength": 140, "appearance.glass.clarity": -3, "appearance.glass.motion": "none", "appearance.glass.reflection.angle": -1, "appearance.glass.reflection.follow": "yes",
    });
    expect(bad).toEqual(GLASS_DEFAULTS);
  });

  it("reads every value it knows", () => {
    expect(glassFromSettings({
      "appearance.look": "liquid", "appearance.glass.wallpaper": "/pics/dunes.jpg", "appearance.glass.style": "clear", "appearance.glass.tint": "accent",
      "appearance.glass.tintStrength": 0, "appearance.glass.clarity": 100, "appearance.glass.motion": "reduced", "appearance.glass.reflection.rim": 10, "appearance.glass.reflection.sheen": 20,
      "appearance.glass.reflection.bloom": 30, "appearance.glass.reflection.angle": 360, "appearance.glass.reflection.follow": false,
    })).toEqual({
      look: "liquid", wallpaper: "/pics/dunes.jpg", style: "clear", tint: "accent", tintStrength: 0, clarity: 100, motion: "reduced",
      reflection: { rim: 10, sheen: 20, bloom: 30, angle: 360, follow: false },
    });
  });

  it("reads the nested shape too, preferring the flat key", () => {
    const p = glassFromSettings({ appearance: { look: "liquid", glass: { style: "clear", reflection: { rim: 5 } } }, "appearance.glass.style": "regular" });
    expect([p.look, p.style, p.reflection.rim]).toEqual(["liquid", "regular", 5]);
    expect(glassFromSettings({ appearance: "dark" })).toEqual(GLASS_DEFAULTS);
  });

  it("names the preset the reflection values match", () => {
    expect(reflectionPreset(REFLECTION_PRESETS.off)).toBe("off");
    expect(reflectionPreset(REFLECTION_PRESETS.subtle)).toBe("subtle");
    expect(reflectionPreset(REFLECTION_PRESETS.reference)).toBe("reference");
    expect(reflectionPreset({ ...REFLECTION_PRESETS.reference, rim: 71 })).toBe("custom");
  });
});

describe("saving", () => {
  it("saves each change under its appearance key, clamped", async () => {
    setLook("liquid");
    setGlassTintStrength(180.4);
    setGlassClarity(-7.2);
    setGlassClarity(Number.NaN);
    setGlassWallpaper("  ");
    setGlassReflection({ rim: -5, angle: 400.6, follow: false });
    setGlassReflection({ sheen: Number.NaN });
    await flush();
    expect(lookPref.value).toBe("liquid");
    expect(glassTintStrength.value).toBe(100);
    expect(glassClarity.value).toBe(0);
    expect(glassReflection.value).toEqual({ ...REFLECTION_PRESETS.off, rim: 0, angle: 360, follow: false });
    expect(Object.assign({}, ...saved())).toEqual({
      "appearance.look": "liquid", "appearance.glass.tintStrength": 100, "appearance.glass.clarity": 0, "appearance.glass.wallpaper": null,
      "appearance.glass.reflection.rim": 0, "appearance.glass.reflection.angle": 360, "appearance.glass.reflection.follow": false,
    });
  });

  it("does not let a read that a local change overtook undo that change", async () => {
    const stale = glassSnapshot();
    setLook("liquid");
    syncGlassPrefs({ "appearance.look": "classic" }, stale);
    expect(lookPref.value).toBe("liquid");
    await flush();
    expect(server["appearance.look"]).toBe("liquid");
    syncGlassPrefs({ "appearance.look": "classic" }, glassSnapshot());
    expect(lookPref.value).toBe("classic");
  });
});

describe("the look actually shown", () => {
  it("is Liquid Glass only when picked, supported and transparency is not reduced", () => {
    syncGlassPrefs({ "appearance.look": "liquid" }, glassSnapshot());
    expect(effectiveLook.value).toBe("classic");
    setGlassSupported(true);
    expect(effectiveLook.value).toBe("liquid");
    reduceTransparency.value = true;
    expect(effectiveLook.value).toBe("classic");
    reduceTransparency.value = false;
    syncGlassPrefs({ "appearance.look": "classic" }, glassSnapshot());
    expect(effectiveLook.value).toBe("classic");
  });

  it("marks the shell's root and the apps' material field only under Liquid Glass", () => {
    const root = document.documentElement;
    expect(root.hasAttribute("data-material")).toBe(false);
    expect(materialField()).toEqual({});
    setGlassSupported(true);
    syncGlassPrefs({ "appearance.look": "liquid" }, glassSnapshot());
    expect(root.getAttribute("data-material")).toBe("liquid");
    expect(materialField()).toEqual({ material: "liquid" });
    reduceTransparency.value = true;
    expect(root.hasAttribute("data-material")).toBe(false);
    expect(materialField()).toEqual({});
  });
});
