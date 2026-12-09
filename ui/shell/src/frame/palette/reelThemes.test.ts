// Reel's Themes stop: which themes are listed, what a card shows, and what is painted while one is tried on.
import { afterEach, describe, expect, it } from "vitest";
import type { GalleryEntry } from "../../pages/themes/themesModel";
import { BUILTIN_PACKS, type ThemePack } from "../../state/themePack";
import { resetWipeForTest, WIPE_AUTO_SWEEP_MS, type WipeEnv } from "../../state/themeWipe";
import { keepThemeSteps, themePillText, themeRows, themeSwatch, tryOn } from "./reelThemes";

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
    expect(themePillText({ name: "Night", inUse: false }, false)).toBe("Trying Night · ↵ keep · esc put back");
    expect(themePillText({ name: "Night", inUse: true }, false)).toBe("Night is in use");
    expect(themePillText({ name: "Mini", inUse: false }, true)).toBe("↵ to switch to Mini");
    expect(themePillText(null, false)).toBe("No theme matches");
  });
});

describe("keeping a theme", () => {
  afterEach(() => resetWipeForTest());
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  /** A page with view transitions whose sweep we finish by hand. */
  function sweepPage() {
    const log: string[] = [];
    let ready!: () => void;
    const ends: (() => void)[] = [];
    const timings: number[] = [];
    const env: WipeEnv = {
      startViewTransition: (update) => {
        log.push("sweep starts");
        update();
        return { ready: new Promise<void>((r) => { ready = r; }), finished: new Promise<void>(() => {}) };
      },
      animate: (_p, _k, t) => {
        timings.push(Number(t.duration));
        const finished = new Promise<void>((r) => { ends.push(r); });
        return { finished, updatePlaybackRate() {}, cancel() {} };
      },
      reduced: () => false,
      width: () => 1000,
      mark: () => () => {},
    };
    return { env, log, timings, finish: async () => { ready(); await flush(); ends[0]?.(); await flush(); } };
  }
  const steps = (log: string[], ok = true) => ({
    paintOld: () => log.push("old"), paintNew: () => log.push("new"), save: () => { log.push("saved"); return ok; },
  });

  it("saves at once without the Theme wipe lab", async () => {
    const log: string[] = [];
    await expect(keepThemeSteps(steps(log), { wipe: false })).resolves.toBe(true);
    expect(log).toEqual(["saved"]);
  });

  it("with the wipe, goes back to the theme in use, sweeps the kept one in whole, and saves it when the line lands", async () => {
    const page = sweepPage();
    const kept = keepThemeSteps(steps(page.log), { wipe: true, env: page.env });
    expect(page.log).toEqual(["old", "sweep starts", "new"]);
    await page.finish();
    await expect(kept).resolves.toBe(true);
    expect(page.log).toEqual(["old", "sweep starts", "new", "saved"]);
    expect(page.timings[0]).toBe(WIPE_AUTO_SWEEP_MS);
  });

  it("says so when Mini could not use the theme after the sweep", async () => {
    const page = sweepPage();
    const kept = keepThemeSteps(steps(page.log, false), { wipe: true, env: page.env });
    await page.finish();
    await expect(kept).resolves.toBe(false);
  });

  it("with reduced motion, switches straight away even with the wipe on", async () => {
    const log: string[] = [];
    const env: WipeEnv = { ...sweepPage().env, reduced: () => true };
    await expect(keepThemeSteps(steps(log), { wipe: true, env })).resolves.toBe(true);
    expect(log).toEqual(["old", "new", "saved"]);
  });
});
