// @vitest-environment happy-dom
// Per-app looks (`appearance.apps`, docs/design/quick-style/DESIGN.md): validation on read (junk included), the effective
// value, writing, the cap, and syncing from the core settings and other windows.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markReady, registerFrame } from "../frame/bridge";
import { APP_LOOKS_KEY, APP_LOOKS_LS, APP_LOOKS_MAX, appTextSize, appearanceMessage, appLooks, appLooksFromSettings, effectiveLook, isAppId, lookMessages, parseAppLooks, resetAllAppLooks, resetAppLook, setAppLook, startAppLookBridge } from "./appLooks";
import { packById, setThemePack, userPacks } from "./themePack";
import { ACCENTS, APPEARANCE_GRACE_MS, densityPref, setAppearanceDepsForTests, syncAppearance, transparencyPref } from "./appearance";

let saved: [string, unknown][] = [];
let clock = 1_000_000;
beforeEach(() => {
  saved = [];
  clock += 60_000;
  setAppearanceDepsForTests({ save: async (k, v) => { saved.push([k, v]); return {}; }, now: () => clock });
  appLooks.value = {};
});
afterEach(() => { appLooks.value = {}; });

const many = (n: number, prefix = "dev.app") => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${prefix}${i}`, { accent: "pink" }]));

describe("isAppId", () => {
  it("takes manifest ids and refuses the shell's own, odd characters and lengths", () => {
    expect(isAppId("dev.mini.notes")).toBe(true);
    expect(isAppId("a-b.c9")).toBe(true);
    for (const bad of ["core", "ab", "Dev.Mini", "dev_mini", "dev mini", "__proto__", "x".repeat(101), "", 3, null]) expect(isAppId(bad), String(bad)).toBe(false);
  });
});

describe("parseAppLooks", () => {
  it("keeps valid fields of valid ids and drops the rest", () => {
    expect(parseAppLooks({
      "dev.mini.notes": { accent: "pink", contrast: "more", theme: "dark", extra: 1 },
      "dev.mini.browser": { accent: "teal", contrast: "more" },
      "dev.mini.mail": { accent: "teal", contrast: "less" }, // nothing valid left
      "core": { accent: "pink" },
      "Bad Id": { accent: "pink" },
      "dev.mini.cal": "pink",
      "dev.mini.todo": null,
    })).toEqual({ "dev.mini.notes": { accent: "pink", contrast: "more" }, "dev.mini.browser": { contrast: "more" } });
  });
  it("is {} for junk and keeps at most the cap", () => {
    for (const junk of [null, undefined, 3, "x", [], [{ accent: "pink" }], true]) expect(parseAppLooks(junk)).toEqual({});
    expect(Object.keys(parseAppLooks(many(APP_LOOKS_MAX + 10)))).toHaveLength(APP_LOOKS_MAX);
  });
  it("never reads an inherited property as a look", () => {
    expect(parseAppLooks(JSON.parse('{"__proto__": {"accent": "pink"}, "constructor": {"accent": "red"}}'))).toEqual({ constructor: { accent: "red" } });
    expect(effectiveLook("constructor", {}, "blue", "system")).toEqual({ accent: "blue", contrast: "system" });
  });
});

describe("appLooksFromSettings", () => {
  it("reads the flat and the nested key, and is undefined when absent", () => {
    expect(appLooksFromSettings({ [APP_LOOKS_KEY]: { "dev.x.y": { accent: "red" } } })).toEqual({ "dev.x.y": { accent: "red" } });
    expect(appLooksFromSettings({ appearance: { apps: { "dev.x.y": { contrast: "more" } } } })).toEqual({ "dev.x.y": { contrast: "more" } });
    expect(appLooksFromSettings({ [APP_LOOKS_KEY]: "junk" })).toEqual({});
    expect(appLooksFromSettings({ "appearance.accent": "pink" })).toBeUndefined();
    expect(appLooksFromSettings(null)).toBeUndefined();
  });
});

const nightPack = () => { const p = packById("night"); if (!p) throw new Error("the Night pack is missing"); return p; };

describe("effectiveLook and lookMessages", () => {
  const looks = { "dev.a.app": { accent: "pink" as const }, "dev.b.app": { contrast: "system" as const } };
  it("an override wins per field; everything else is the global choice", () => {
    expect(effectiveLook("dev.a.app", looks, "blue", "more")).toEqual({ accent: "pink", contrast: "more" });
    expect(effectiveLook("dev.b.app", looks, "blue", "more")).toEqual({ accent: "blue", contrast: "system" });
    expect(effectiveLook("dev.other.app", looks, "blue", "more")).toEqual({ accent: "blue", contrast: "more" });
  });
  it("turns into the messages, with no pack tokens while no pack is on", () => {
    const pink = ACCENTS.find((a) => a.id === "pink")!;
    const none = { pack: { tokens: null, layout: null, frame: null } };
    expect(lookMessages("dev.a.app", "dark", looks, "system", "system", null, false)).toEqual({ accent: { accent: pink.dark, onAccent: "#ffffff" }, contrast: { contrast: null }, ...none });
    expect(lookMessages("dev.b.app", "light", looks, "system", "more", null, false)).toEqual({ accent: { accent: null }, contrast: { contrast: null }, ...none });
    expect(lookMessages("dev.c.app", "light", looks, "system", "more", null, false)).toEqual({ accent: { accent: null }, contrast: { contrast: "more" }, ...none });
  });
  it("a theme pack sends its tokens, and its accent only where the accent is the system's", () => {
    const night = nightPack();
    const pink = ACCENTS.find((a) => a.id === "pink") ?? ACCENTS[0];
    const c = lookMessages("dev.c.app", "dark", looks, "system", "system", night, false);
    expect(c.accent).toEqual({ accent: night.dark.accent, onAccent: night.dark.onAccent });
    expect(c.pack.tokens).toMatchObject({ ground: night.dark.ground, ink: night.dark.ink, muted: night.dark.muted, "x-lamp": night.dark.x["x-lamp"], "r-md": expect.stringMatching(/px$/) });
    expect(c.pack.tokens).not.toHaveProperty("accent");
    // An app with its own accent keeps it over the pack.
    expect(lookMessages("dev.a.app", "dark", looks, "system", "system", night, false).accent).toEqual({ accent: pink.dark, onAccent: "#ffffff" });
    // So does a global choice.
    expect(lookMessages("dev.c.app", "light", looks, "blue", "system", night, false).accent).not.toEqual({ accent: night.light.accent, onAccent: night.light.onAccent });
    // Light and dark differ.
    expect(lookMessages("dev.c.app", "light", looks, "system", "system", night, false).pack.tokens).toMatchObject({ ground: night.light.ground });
  });
  it("the pack message sends no layout, even for a pack that names a field place", () => {
    const night = nightPack();
    expect(lookMessages("dev.c.app", "dark", looks, "system", "system", night, false).pack.layout).toBeNull();
    const low = { ...night, layout: { ...night.layout, field: "bottom" as const } };
    expect(lookMessages("dev.c.app", "dark", looks, "system", "system", low, false).pack.layout).toBeNull();
  });
  it("tells the app which frame is on: the pack's frame, or null with no pack", () => {
    const lamp = { ...nightPack(), frame: "lamp" as const };
    expect(lookMessages("dev.c.app", "dark", looks, "system", "system", lamp, false).pack.frame).toBe("lamp");
    expect(lookMessages("dev.c.app", "dark", looks, "system", "system", { ...lamp, frame: "classic" as const }, false).pack.frame).toBe("classic");
    expect(lookMessages("dev.c.app", "dark", looks, "system", "system", null, false).pack.frame).toBeNull();
  });
  it("Increase contrast keeps the kit's greys, and Liquid Glass keeps its surfaces unless the pack is solid", () => {
    const night = nightPack();
    const more = lookMessages("dev.c.app", "dark", looks, "system", "more", night, false).pack.tokens ?? {};
    expect(more).not.toHaveProperty("muted");
    expect(more).not.toHaveProperty("faint");
    expect(more).toHaveProperty("ink");
    expect(lookMessages("dev.c.app", "dark", looks, "system", "system", night, true).pack.tokens).toHaveProperty("ground"); // Night is solid
    const any = { ...night, material: "any" as const };
    const glass = lookMessages("dev.c.app", "dark", looks, "system", "system", any, true).pack.tokens ?? {};
    expect(glass).not.toHaveProperty("ground");
    expect(glass).not.toHaveProperty("side");
    expect(glass).toHaveProperty("ink");
    expect(lookMessages("dev.c.app", "dark", looks, "system", "system", any, false).pack.tokens).toHaveProperty("ground");
  });

});

describe("setAppLook, resetAppLook, resetAllAppLooks", () => {
  it("sets fields, clears them with null, drops an empty app, and saves the core setting and the device copy", () => {
    expect(setAppLook("dev.mini.notes", { accent: "pink" })).toBe(true);
    expect(setAppLook("dev.mini.notes", { contrast: "more" })).toBe(true);
    expect(appLooks.value).toEqual({ "dev.mini.notes": { accent: "pink", contrast: "more" } });
    expect(saved.at(-1)).toEqual([APP_LOOKS_KEY, { "dev.mini.notes": { accent: "pink", contrast: "more" } }]);
    expect(JSON.parse(localStorage.getItem(APP_LOOKS_LS)!)).toEqual({ "dev.mini.notes": { accent: "pink", contrast: "more" } });
    setAppLook("dev.mini.notes", { accent: null });
    expect(appLooks.value).toEqual({ "dev.mini.notes": { contrast: "more" } });
    setAppLook("dev.mini.notes", { contrast: null });
    expect(appLooks.value).toEqual({});
  });
  it("refuses bad ids and values without saving", () => {
    expect(setAppLook("core", { accent: "pink" })).toBe(false);
    expect(setAppLook("dev.mini.notes", { accent: "teal" as never })).toBe(false);
    expect(setAppLook("dev.mini.notes", { contrast: "less" as never })).toBe(false);
    expect(saved).toEqual([]);
  });
  it("at the cap a new app first drops apps that are no longer installed, else is refused", () => {
    appLooks.value = parseAppLooks(many(APP_LOOKS_MAX));
    expect(setAppLook("dev.new.app", { accent: "red" })).toBe(false);
    expect(setAppLook("dev.app3", { accent: "red" })).toBe(true); // an existing one still changes
    expect(setAppLook("dev.new.app", { accent: "red" }, ["dev.app0", "dev.new.app"])).toBe(true);
    expect(Object.keys(appLooks.value).sort()).toEqual(["dev.app0", "dev.new.app"]);
  });
  it("resets one app or all of them", () => {
    setAppLook("dev.a.app", { accent: "pink" });
    setAppLook("dev.b.app", { contrast: "more" });
    expect(resetAppLook("dev.zz.app")).toBe(false);
    expect(resetAppLook("dev.a.app")).toBe(true);
    expect(appLooks.value).toEqual({ "dev.b.app": { contrast: "more" } });
    resetAllAppLooks();
    expect(appLooks.value).toEqual({});
    expect(saved.at(-1)).toEqual([APP_LOOKS_KEY, {}]);
  });
});

describe("syncing", () => {
  it("takes the saved map from the core settings, validated, but not right after a choice made here", () => {
    syncAppearance({ [APP_LOOKS_KEY]: { "dev.x.app": { accent: "green" }, "nope": 1 } });
    expect(appLooks.value).toEqual({ "dev.x.app": { accent: "green" } });
    setAppLook("dev.y.app", { accent: "red" });
    syncAppearance({ [APP_LOOKS_KEY]: {} });
    expect(appLooks.value).toEqual({ "dev.x.app": { accent: "green" }, "dev.y.app": { accent: "red" } });
    clock += APPEARANCE_GRACE_MS + 1;
    syncAppearance({ [APP_LOOKS_KEY]: {} });
    expect(appLooks.value).toEqual({});
  });
  it("an absent key keeps what this window has", () => {
    appLooks.value = { "dev.x.app": { accent: "green" } };
    syncAppearance({ "appearance.accent": "pink" });
    expect(appLooks.value).toEqual({ "dev.x.app": { accent: "green" } });
  });
  it("another window of this profile (the storage event), junk read as none", () => {
    window.dispatchEvent(new StorageEvent("storage", { key: APP_LOOKS_LS, newValue: JSON.stringify({ "dev.x.app": { contrast: "more" } }) }));
    expect(appLooks.value).toEqual({ "dev.x.app": { contrast: "more" } });
    window.dispatchEvent(new StorageEvent("storage", { key: APP_LOOKS_LS, newValue: "{not json" }));
    expect(appLooks.value).toEqual({});
  });
});

describe("the frame an app hears", () => {
  it("two packs that differ only in their frame make `pack` messages that differ; the same pack twice makes equal ones", () => {
    const night = nightPack();
    const lamp = { ...night, frame: "lamp" as const };
    const classic = { ...night, frame: "classic" as const };
    const pack = (p: typeof night) => JSON.stringify(lookMessages("dev.c.app", "dark", {}, "system", "system", p, false).pack);
    expect(pack(lamp)).not.toBe(pack(classic));
    expect(pack(lamp)).toBe(pack({ ...lamp }));
  });

  it("the bridge posts a new `pack` when only the frame changes, and nothing when the look is unchanged", () => {
    const night = nightPack();
    userPacks.value = [{ ...night, id: "t-lamp", frame: "lamp" as const }, { ...night, id: "t-classic", frame: "classic" as const }];
    const posted: { type?: string; frame?: unknown; tokens?: unknown }[] = [];
    const win = { postMessage: (m: { type?: string; frame?: unknown; tokens?: unknown }) => { posted.push(m); } } as unknown as Window;
    const { ctx, unregister } = registerFrame({ itemId: "i1", appId: "dev.c.app", win, hostOrigin: "", handler: () => {} });
    const packs = () => posted.filter((m) => m.type === "pack");
    try {
      setThemePack("t-lamp");
      startAppLookBridge(signal<"light" | "dark">("dark"));
      markReady(ctx);
      expect(packs().map((m) => m.frame)).toEqual(["lamp"]);
      appLooks.value = { "dev.other.app": { accent: "pink" } };
      expect(packs()).toHaveLength(1);
      setThemePack("t-classic");
      expect(packs().map((m) => m.frame)).toEqual(["lamp", "classic"]);
      expect(packs()[1]?.tokens).toEqual(packs()[0]?.tokens);
      appLooks.value = {};
      expect(packs()).toHaveLength(2);
    } finally {
      unregister();
      setThemePack(null);
      userPacks.value = [];
    }
  });
});

describe("Text size, density and Reduce transparency reach apps", () => {
  it("appearanceMessage: null at the defaults, the multiplier and the two words otherwise", () => {
    expect(appearanceMessage("default", "comfortable", "system")).toEqual({ textScale: null, density: null, transparency: null });
    expect(appearanceMessage("larger", "compact", "reduced")).toEqual({ textScale: 1.3, density: "compact", transparency: "reduced" });
    expect(appearanceMessage("default", "comfortable", "full")).toEqual({ textScale: null, density: null, transparency: "full" });
    expect(appearanceMessage("small", "comfortable", "system").textScale).toBe(0.9);
    expect(appearanceMessage("large", "comfortable", "system").textScale).toBe(1.15);
  });

  it("the bridge posts `appearance` when one of them changes, and only then", () => {
    const posted: { type?: string; textScale?: unknown; density?: unknown; transparency?: unknown }[] = [];
    const win = { postMessage: (m: (typeof posted)[number]) => { posted.push(m); } } as unknown as Window;
    const { ctx, unregister } = registerFrame({ itemId: "i2", appId: "dev.d.app", win, hostOrigin: "", handler: () => {} });
    const sent = () => posted.filter((m) => m.type === "appearance");
    try {
      startAppLookBridge(signal<"light" | "dark">("dark"));
      markReady(ctx);
      expect(sent()).toHaveLength(0);
      appTextSize.value = "larger";
      expect(sent().at(-1)).toMatchObject({ textScale: 1.3, density: null, transparency: null });
      densityPref.value = "compact";
      transparencyPref.value = "reduced";
      expect(sent().at(-1)).toMatchObject({ textScale: 1.3, density: "compact", transparency: "reduced" });
      const n = sent().length;
      appLooks.value = { "dev.other.app": { accent: "pink" } };
      expect(sent()).toHaveLength(n);
    } finally {
      unregister();
      appTextSize.value = "default"; densityPref.value = "comfortable"; transparencyPref.value = "system"; appLooks.value = {};
    }
  });
});
