import { describe, expect, it } from "vitest";
import { chooseIsland, islandSwitch, switchNotice, ISLAND_OFF_TEXT, ISLAND_ON_TEXT } from "./islandChoice";
import { ISLAND_ID, VOICE_ID, VOICE_ISLAND_ID } from "./island";

const app = (id: string, over: Partial<{ enabled: boolean; views: string[]; version: string }> = {}) => ({
  id, version: over.version ?? "1.0.0", enabled: over.enabled ?? true,
  manifest: { entry: { ui: "ui/index.html" }, views: (over.views ?? ["bar", "session"]).map((v) => ({ id: v, slots: ["topbar-island"] })) },
});

describe("which island is in the band", () => {
  it("uses the built-in island when nothing is installed", () => {
    expect(chooseIsland([], false).kind).toBe("builtin");
  });
  it("switches to the Island app as soon as it is installed; live once it has said hello", () => {
    const apps = [app(ISLAND_ID)];
    expect(chooseIsland(apps, false)).toMatchObject({ kind: "island", live: false });
    expect(chooseIsland(apps, true)).toMatchObject({ kind: "island", live: true, version: "1.0.0" });
  });
  it("goes back to the built-in island when Island is removed or turned off", () => {
    expect(chooseIsland([], true).kind).toBe("builtin");
    const off = chooseIsland([app(ISLAND_ID, { enabled: false })], false);
    expect(off.kind).toBe("builtin");
    expect(off.text).toMatch(/turned off/);
  });
  it("says so when Island is installed but has no bar view", () => {
    expect(chooseIsland([app(ISLAND_ID, { views: ["main"] })], false).text).toMatch(/cannot show/);
  });
  it("keeps the retired Voice Island until Island or Voice replaces it", () => {
    expect(chooseIsland([app(VOICE_ISLAND_ID)], false).kind).toBe("voice-island");
    expect(chooseIsland([app(VOICE_ISLAND_ID), app(ISLAND_ID)], true).kind).toBe("island");
    expect(chooseIsland([app(VOICE_ISLAND_ID), app(VOICE_ID)], false).kind).toBe("builtin");
  });
});

describe("the switch on install and uninstall", () => {
  it("detects install, removal and disabling", () => {
    expect(islandSwitch([], [app(ISLAND_ID)])).toBe("to-island");
    expect(islandSwitch([app(ISLAND_ID)], [])).toBe("to-builtin");
    expect(islandSwitch([app(ISLAND_ID)], [app(ISLAND_ID, { enabled: false })])).toBe("to-builtin");
    expect(islandSwitch([app(ISLAND_ID)], [app(ISLAND_ID, { version: "1.1.0" })])).toBeNull();
    expect(islandSwitch([], [app(VOICE_ID)])).toBeNull();
  });
  it("shows the first-use hint once, and always tells about going back", () => {
    expect(switchNotice("to-island", false)).toBe(ISLAND_ON_TEXT);
    expect(switchNotice("to-island", true)).toBeNull();
    expect(switchNotice("to-builtin", true)).toBe(ISLAND_OFF_TEXT);
    expect(switchNotice(null, false)).toBeNull();
  });
});
