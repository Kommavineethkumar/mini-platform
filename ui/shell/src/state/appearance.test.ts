// Accent, density, reduce transparency and Looks (state/appearance.ts): read back from the core settings flat or nested,
// anything invalid falls back, a choice is saved and not undone by an older copy, Looks are validated, capped and kept; and
// the accent colours in styles.css are the module's, readable in light and dark.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contrastRatio } from "@mini/kit";
import {
  ACCENTS, APPEARANCE_GRACE_MS, BUILTIN_LOOKS, LOOKS_KEY, LOOKS_MAX, accentFromSettings, accentPref, applyAppearance, contrastFromSettings, contrastPref, deleteLook, densityFromSettings, densityPref, looksFromSettings,
  parseLook, saveLook, setAccent, setAppearanceDepsForTests, setContrast, setDensity, setReduceTransparency, setTransparency, syncAppearance, transparencyFromSettings, transparencyPref, userLooks, type Look,
} from "./appearance";

const fields: Omit<Look, "id" | "name"> = { theme: "dark", accent: "pink", density: "compact", textSize: "large", motion: "reduced", tint: "green" };
let t = 1_000_000;
const save = vi.fn(async (_k: string, _v: unknown) => ({}));
beforeEach(() => {
  t = 1_000_000; save.mockClear();
  setAppearanceDepsForTests({ save, now: () => t });
  accentPref.value = "system"; densityPref.value = "comfortable"; transparencyPref.value = "system"; contrastPref.value = "system"; userLooks.value = [];
});
afterEach(() => { vi.restoreAllMocks(); });

describe("reading the core settings", () => {
  it("takes flat and nested keys and nothing invalid", () => {
    expect(accentFromSettings({ "appearance.accent": "violet" })).toBe("violet");
    expect(accentFromSettings({ appearance: { theme: "dark", accent: "green" } })).toBe("green");
    expect(accentFromSettings({ appearance: "dark" })).toBeNull(); // the theme stored as a string (HOST_API)
    expect(accentFromSettings({ "appearance.accent": "teal" })).toBeNull();
    expect(accentFromSettings({ "appearance.accent": 3 })).toBeNull();
    expect(accentFromSettings(null)).toBeNull();
    expect(densityFromSettings({ "appearance.density": "compact" })).toBe("compact");
    expect(densityFromSettings({ "appearance.density": "tiny" })).toBeNull();
    expect(transparencyFromSettings({ "appearance.transparency": "reduced" })).toBe("reduced");
    expect(transparencyFromSettings({ "appearance.transparency": "full" })).toBe("full");
    expect(transparencyFromSettings({ "appearance.transparency": "off" })).toBeNull();
    expect(transparencyFromSettings({ "appearance.transparency": true })).toBeNull();
    expect(contrastFromSettings({ "appearance.contrast": "more" })).toBe("more");
    expect(contrastFromSettings({ appearance: { contrast: "more" } })).toBe("more");
    expect(contrastFromSettings({ "appearance.contrast": "high" })).toBeNull();
    expect(contrastFromSettings({ "appearance.contrast": true })).toBeNull();
  });
});

describe("choosing and syncing", () => {
  it("saves each choice under its own key, and ignores values that are not one", () => {
    setAccent("red"); setDensity("compact"); setTransparency("reduced"); setContrast("more");
    expect(save.mock.calls).toEqual([["appearance.accent", "red"], ["appearance.density", "compact"], ["appearance.transparency", "reduced"], ["appearance.contrast", "more"]]);
    setAccent("teal" as never); setDensity("huge" as never); setContrast("high" as never);
    expect(save).toHaveBeenCalledTimes(4);
    expect([accentPref.value, densityPref.value, transparencyPref.value, contrastPref.value]).toEqual(["red", "compact", "reduced", "more"]);
  });

  it("switches Reduce transparency off to what it was before: the system, or the person's Off", () => {
    setTransparency("system");
    setReduceTransparency(true);
    expect(transparencyPref.value).toBe("reduced");
    setReduceTransparency(false);
    expect(transparencyPref.value).toBe("system");
    setTransparency("full");
    setReduceTransparency(true);
    expect(transparencyPref.value).toBe("reduced");
    setReduceTransparency(false);
    expect(transparencyPref.value).toBe("full");
    setReduceTransparency(false); // already off: Off stays
    expect(transparencyPref.value).toBe("full");
    setTransparency("system");
  });
  it("keeps the choice on this device when the host refuses the key", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setAppearanceDepsForTests({ save: async () => { throw new Error("unknown key"); }, now: () => t });
    setAccent("green");
    await new Promise((r) => setTimeout(r, 0));
    expect(accentPref.value).toBe("green");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("applies another device's choice, but not over one just made here", () => {
    syncAppearance({ "appearance.accent": "pink", "appearance.density": "compact" });
    expect([accentPref.value, densityPref.value]).toEqual(["pink", "compact"]);
    setAccent("blue");
    syncAppearance({ "appearance.accent": "pink" }); // the older copy, before our save landed
    expect(accentPref.value).toBe("blue");
    t += APPEARANCE_GRACE_MS + 1;
    syncAppearance({ "appearance.accent": "pink" });
    expect(accentPref.value).toBe("pink");
  });

  it("syncs Increase contrast like the others: another device's choice, not over one just made here, never junk", () => {
    syncAppearance({ "appearance.contrast": "more" });
    expect(contrastPref.value).toBe("more");
    setContrast("system");
    syncAppearance({ "appearance.contrast": "more" }); // the older copy
    expect(contrastPref.value).toBe("system");
    t += APPEARANCE_GRACE_MS + 1;
    syncAppearance({ "appearance.contrast": "loud" });
    expect(contrastPref.value).toBe("system");
    syncAppearance({ appearance: { contrast: "more" } });
    expect(contrastPref.value).toBe("more");
  });

  it("leaves the choice alone when the host has nothing, or junk", () => {
    accentPref.value = "violet"; densityPref.value = "compact";
    syncAppearance({});
    syncAppearance({ "appearance.accent": "neon", "appearance.density": 7 });
    expect([accentPref.value, densityPref.value]).toEqual(["violet", "compact"]);
  });

  it("writes attributes on <html> only for what differs from the kit's defaults", () => {
    const attrs = new Map<string, string>();
    const doc = { documentElement: { setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k) } } as unknown as Document;
    applyAppearance("orange", "compact", "reduced", doc, "more");
    expect(Object.fromEntries(attrs)).toEqual({ "data-accent": "orange", "data-density": "compact", "data-transparency": "reduced", "data-contrast": "more" });
    applyAppearance("system", "comfortable", "system", doc, "system");
    expect(attrs.size).toBe(0);
    expect(() => applyAppearance("blue", "compact", "system", { documentElement: {} } as unknown as Document)).not.toThrow(); // a stubbed DOM
  });
});

describe("Looks", () => {
  it("ships four built-ins", () => {
    expect(BUILTIN_LOOKS.map((l) => l.name)).toEqual(["Default", "Focus", "Presentation", "Night"]);
    expect(BUILTIN_LOOKS[1]).toMatchObject({ density: "compact", accent: "graphite" });
    expect(BUILTIN_LOOKS[2]).toMatchObject({ textSize: "larger", density: "comfortable", motion: "reduced" });
    expect(BUILTIN_LOOKS[3]).toMatchObject({ theme: "dark", accent: "orange" });
  });

  it("saves, renames by name, deletes, and keeps them in the core setting", () => {
    const a = saveLook("  Reading ", fields)!;
    expect(a).toMatchObject({ name: "Reading", ...fields });
    expect(save).toHaveBeenLastCalledWith(LOOKS_KEY, [a]);
    const b = saveLook("reading", { ...fields, accent: "blue" })!; // same name: updated, not doubled
    expect(b.id).toBe(a.id);
    expect(userLooks.value).toHaveLength(1);
    expect(userLooks.value[0]!.accent).toBe("blue");
    expect(saveLook("   ", fields)).toBeNull();
    expect(deleteLook("builtin:night")).toBe(false);
    expect(deleteLook(a.id)).toBe(true);
    expect(userLooks.value).toEqual([]);
    expect(save).toHaveBeenLastCalledWith(LOOKS_KEY, []);
    expect(deleteLook(a.id)).toBe(false);
  });

  it(`keeps at most ${LOOKS_MAX}`, () => {
    for (let i = 0; i < LOOKS_MAX; i++) { t++; expect(saveLook(`Look ${i}`, fields)).not.toBeNull(); }
    expect(saveLook("One more", fields)).toBeNull();
    expect(userLooks.value).toHaveLength(LOOKS_MAX);
    expect(saveLook("Look 3", { ...fields, theme: "light" })).not.toBeNull(); // updating one still works when full
  });

  it("reads only valid entries back, without duplicates or built-in ids, capped", () => {
    const ok = { id: "look-1", name: "Mine", ...fields };
    expect(parseLook(ok)).toEqual(ok);
    for (const bad of [{ ...ok, accent: "teal" }, { ...ok, name: "" }, { ...ok, name: "x".repeat(41) }, { ...ok, id: "builtin:default" }, { ...ok, id: "a b" }, { ...ok, textSize: 2 }, { ...ok, tint: "red" }, "Mine", null]) expect(parseLook(bad)).toBeNull();
    expect(looksFromSettings({ [LOOKS_KEY]: [ok, ok, { junk: 1 }] })).toEqual([ok]);
    expect(looksFromSettings({ appearance: { looks: [ok] } })).toEqual([ok]);
    expect(looksFromSettings({ [LOOKS_KEY]: "nope" })).toEqual([]);
    expect(looksFromSettings({ [LOOKS_KEY]: Array.from({ length: 12 }, (_, i) => ({ ...ok, id: `l${i}` })) })).toHaveLength(LOOKS_MAX);
  });

  it("follows the saved list from another window or device, and leaves it when the key is absent", () => {
    const ok = { id: "look-1", name: "Mine", ...fields };
    syncAppearance({ [LOOKS_KEY]: [ok] });
    expect(userLooks.value).toEqual([ok]);
    syncAppearance({});
    expect(userLooks.value).toEqual([ok]);
    syncAppearance({ [LOOKS_KEY]: 42 }); // junk reads as an empty list
    expect(userLooks.value).toEqual([]);
  });
});

describe("the accent colours (styles.css)", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf8");
  const GROUNDS = { light: ["#fafafb", "#f2f2f3", "#ffffff"], dark: ["#0c0c0e", "#111112", "#18181b"] }; // --ground, --side, --raised (kit tokens.css)
  for (const a of ACCENTS.filter((x) => x.id !== "system")) {
    it(`${a.id}: the module's colours, white text at 4.5:1 and 3:1 on every ground, in light and dark`, () => {
      expect(css).toContain(`:root[data-accent="${a.id}"] { --sys-accent: ${a.light}; --focus-ring: ${a.light}; }`);
      expect(css).toContain(`:root.dark[data-accent="${a.id}"] { --sys-accent: ${a.dark}; --focus-ring: ${a.dark}; }`);
      for (const theme of ["light", "dark"] as const) {
        const c = a[theme];
        expect(contrastRatio("#ffffff", c), `${theme} on-accent`).toBeGreaterThanOrEqual(4.5);
        for (const g of GROUNDS[theme]) expect(contrastRatio(c, g), `${theme} on ${g}`).toBeGreaterThanOrEqual(3);
      }
    });
  }

  it("compact density stays at 24 px or more, and only for a fine pointer", () => {
    // The step lives in the kit's tokens (apps follow it too); the shell keeps only its sidebar row rule.
    const kit = readFileSync(fileURLToPath(new URL("../../../kit/src/tokens.css", import.meta.url)), "utf8");
    const m = /:root\[data-density="compact"\]\[data-pointer="fine"\] \{([^}]*)\}/.exec(kit)!;
    expect(m).not.toBeNull();
    const vals = [...m[1]!.matchAll(/(--[\w-]+):\s*(\d+)px/g)];
    expect(vals.length).toBeGreaterThanOrEqual(8);
    for (const [, k, v] of vals) expect(Number(v), k).toBeGreaterThanOrEqual(24);
    expect(css).not.toMatch(/data-density="compact"\](?!\[data-pointer="fine"\])/);
    expect(kit).not.toMatch(/data-density="compact"\](?!\[data-pointer="fine"\])/);
    // A clear step, not 2 px: rows and buttons at least 4 px tighter than the fine-pointer 28 px.
    expect(m[1]).toMatch(/--row: 24px/);
    expect(m[1]).toMatch(/--hit: 24px/);
  });
});

describe("bigger targets and the colour filter (Accessibility that previews)", () => {
  it("read back flat or nested, nothing invalid", async () => {
    const { targetsFromSettings, colorFilterFromSettings } = await import("./appearance");
    expect(targetsFromSettings({ "appearance.targets": "large" })).toBe("large");
    expect(targetsFromSettings({ appearance: { targets: "huge" } })).toBeNull();
    expect(colorFilterFromSettings({ appearance: { colorFilter: "greyscale" } })).toBe("greyscale");
    expect(colorFilterFromSettings({ "appearance.colorFilter": "sepia" })).toBeNull();
  });
  it("are kept, saved, written onto <html> and followed from another device", async () => {
    const { setTargets, setColorFilter, targetsPref, colorFilterPref, applyAccessAttrs } = await import("./appearance");
    const attrs = new Map<string, string>();
    const doc = { documentElement: { setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k) } } as unknown as Document;
    applyAccessAttrs("large", "greyscale", doc);
    expect(Object.fromEntries(attrs)).toEqual({ "data-targets": "large", "data-filter": "greyscale" });
    applyAccessAttrs("default", "none", doc);
    expect(attrs.size).toBe(0);
    setTargets("large"); setColorFilter("greyscale");
    expect(save).toHaveBeenCalledWith("appearance.targets", "large");
    expect(save).toHaveBeenCalledWith("appearance.colorFilter", "greyscale");
    t += APPEARANCE_GRACE_MS + 1;
    syncAppearance({ "appearance.targets": "default", appearance: { colorFilter: "none" } });
    expect(targetsPref.value).toBe("default");
    expect(colorFilterPref.value).toBe("none");
    setTargets("nope" as never);
    expect(targetsPref.value).toBe("default");
  });
});

describe("the icon pack", () => {
  it("is kept, saved, not undone by an older copy, and followed from another device", async () => {
    const { setIconPack } = await import("./appearance");
    const { iconPack } = await import("./iconPacks");
    expect(iconPack.value).toBe("jelly");
    setIconPack("classic");
    expect(iconPack.value).toBe("classic");
    expect(save).toHaveBeenCalledWith("appearance.iconPack", "classic");
    syncAppearance({ "appearance.iconPack": "jelly" });
    expect(iconPack.value).toBe("classic");
    t += APPEARANCE_GRACE_MS + 1;
    syncAppearance({ appearance: { iconPack: "jelly" } });
    expect(iconPack.value).toBe("jelly");
  });
  it("takes no pack it does not know", async () => {
    const { setIconPack } = await import("./appearance");
    const { iconPack } = await import("./iconPacks");
    syncAppearance({ "appearance.iconPack": "neon" });
    setIconPack("neon" as never);
    expect(iconPack.value).toBe("jelly");
    expect(save).not.toHaveBeenCalled();
  });
});
