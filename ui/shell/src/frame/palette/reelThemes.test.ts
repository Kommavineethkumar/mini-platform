// Reel's Themes stop: which themes are listed, what a card shows, and what is painted while one is tried on.
import { formatShortcut } from "@mini/kit";
import { describe, expect, it } from "vitest";
import { formatShortcut } from "@mini/kit";
import type { GalleryEntry } from "../../pages/themes/themesModel";
import { BUILTIN_PACKS, type ThemePack } from "../../state/themePack";
import { themePillText, themeRows, themeSwatch, tryOn } from "./reelThemes";

const entry = (id: string | null, name: string, idea = ""): GalleryEntry => ({ id, tabId: `t-${id}`, name, frame: "classic", idea });
const LIST = [entry(null, "Mini", "Mini's own look"), entry("night", "Night", "Designed dark first"), entry("pencil", "Pencil", "A notebook page"), entry("mine", "Mine", "A theme added"), entry("shop", "Shop", "Installed one")];
const O = { inUse: "pencil", builtin: new Set(["night", "pencil"]), own: new Set(["mine"]) };

describe("theme rows", () => {
  it("lists every theme with nothing typed, each with where it comes from and the one in use marked", () => {
    const rows = themeRows(LIST, "", O);
    expect(rows.map((r) => [r.name, r.owner, r.inUse])).toEqual([
      ["Mini", "Mini's own", false], ["Night", "Ships with Mini", false], ["Pencil", "Ships with Mini", true], ["Mine", "Yours", false], ["Shop", "Installed", false],
    ]);
  });

  it("finds by every word in the name or the sentence about it", () => {
    expect(themeRows(LIST, "dark", O).map((r) => r.name)).toEqual(["Night"]);
    expect(themeRows(LIST, "NOTEBOOK page", O).map((r) => r.name)).toEqual(["Pencil"]);
    expect(themeRows(LIST, "zzz", O)).toEqual([]);
  });
});

describe("trying a theme on", () => {
  const night = BUILTIN_PACKS.find((p) => p.id === "night") as ThemePack;
  const other = BUILTIN_PACKS.find((p) => p.frame !== "classic" && p.id !== "night") as ThemePack;

  it("shows the theme's ground, surface, text and accent in the mode in use, and nothing for Mini's own", () => {
    expect(themeSwatch(night, "dark")).toEqual([night.dark.ground, night.dark.raised, night.dark.ink, night.dark.accent ?? night.dark.ink2]);
    expect(themeSwatch(null, "light")).toBeNull();
  });

  it("tries on only the colours, keeping the frame, options and layout the window has now and no stylesheet", () => {
    const fromMini = tryOn(night, null);
    expect(fromMini).toMatchObject({ kind: "paint", pack: { id: "night", frame: "classic", style: "", layout: {} } });
    const fromOther = tryOn(night, other);
    expect(fromOther).toMatchObject({ kind: "paint", pack: { id: "night", frame: other.frame, options: other.options, layout: other.layout, style: "" } });
    if (fromOther.kind === "paint") expect(fromOther.pack?.dark).toBe(night.dark);
  });

  it("tries Mini's own look on only from Mini's own frame", () => {
    expect(tryOn(null, null)).toEqual({ kind: "paint", pack: null });
    expect(tryOn(null, other)).toEqual({ kind: "skip" });
  });

  it("says what is being tried, what is in use, and how to keep it", () => {
    expect(themePillText({ name: "Night", inUse: false }, false)).toBe(`Trying Night · ${formatShortcut("Enter")} keep · esc put back`);
    expect(themePillText({ name: "Night", inUse: true }, false)).toBe("Night is in use");
    expect(themePillText({ name: "Mini", inUse: false }, true)).toBe(`${formatShortcut("Enter")} to switch to Mini`);
    expect(themePillText(null, false)).toBe("No theme matches");
  });
});

