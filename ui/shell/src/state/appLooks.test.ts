// @vitest-environment happy-dom
// Per-app looks (`appearance.apps`, docs/design/quick-style/DESIGN.md): validation on read (junk included), the effective
// value, writing, the cap, and syncing from the core settings and other windows.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APP_LOOKS_KEY, APP_LOOKS_LS, APP_LOOKS_MAX, appLooks, appLooksFromSettings, effectiveLook, isAppId, lookMessages, parseAppLooks, resetAllAppLooks, resetAppLook, setAppLook } from "./appLooks";
import { ACCENTS, APPEARANCE_GRACE_MS, setAppearanceDepsForTests, syncAppearance } from "./appearance";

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

describe("effectiveLook and lookMessages", () => {
  const looks = { "dev.a.app": { accent: "pink" as const }, "dev.b.app": { contrast: "system" as const } };
  it("an override wins per field; everything else is the global choice", () => {
    expect(effectiveLook("dev.a.app", looks, "blue", "more")).toEqual({ accent: "pink", contrast: "more" });
    expect(effectiveLook("dev.b.app", looks, "blue", "more")).toEqual({ accent: "blue", contrast: "system" });
    expect(effectiveLook("dev.other.app", looks, "blue", "more")).toEqual({ accent: "blue", contrast: "more" });
  });
  it("turns into the two messages", () => {
    const pink = ACCENTS.find((a) => a.id === "pink")!;
    expect(lookMessages("dev.a.app", "dark", looks, "system", "system")).toEqual({ accent: { accent: pink.dark, onAccent: "#ffffff" }, contrast: { contrast: null } });
    expect(lookMessages("dev.b.app", "light", looks, "system", "more")).toEqual({ accent: { accent: null }, contrast: { contrast: null } });
    expect(lookMessages("dev.c.app", "light", looks, "system", "more")).toEqual({ accent: { accent: null }, contrast: { contrast: "more" } });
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
