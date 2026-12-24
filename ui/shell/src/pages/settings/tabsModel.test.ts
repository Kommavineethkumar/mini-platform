// Settings › General › Tabs, the pure part: what the card shows from saved settings, and the choices it offers.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { COUNT_CHOICES, STRIP_CHOICES, TAB_DEFAULTS, TAB_KEYS, countOptions, tabValues } from "./tabsModel";

describe("tabValues", () => {
  it("shows the defaults for settings that were never saved", () => {
    expect(tabValues(undefined)).toEqual(TAB_DEFAULTS);
    expect(tabValues({})).toEqual(TAB_DEFAULTS);
  });

  it("shows what is saved and ignores keys the card does not own", () => {
    const v = tabValues({ tabStrip: "never", newTabsOnTop: true, sleepAfterMinutes: 10, maxLiveTabs: 0, homePage: "mini://newtab" });
    expect(v).toEqual({ ...TAB_DEFAULTS, tabStrip: "never", newTabsOnTop: true, sleepAfterMinutes: 10, maxLiveTabs: 0 });
  });

  it("falls back to the default for a value of the wrong kind", () => {
    const v = tabValues({ tabStrip: "sideways", newTabsOnTop: "yes", sleepAfterMinutes: "5", tidyAfterDays: -2, maxLiveTabs: Number.NaN });
    expect(v).toEqual(TAB_DEFAULTS);
  });
});

describe("the lists for the counts", () => {
  it("offer round numbers and end with Never, or No limit", () => {
    expect(countOptions("sleepAfterMinutes", 3).map((o) => o.label)).toEqual(["3 minutes", "5 minutes", "15 minutes", "30 minutes", "1 hour", "Never"]);
    expect(countOptions("tidyAfterDays", 0).map((o) => o.label)).toEqual(["7 days", "14 days", "30 days", "90 days", "Never"]);
    expect(countOptions("maxLiveTabs", 8).map((o) => o.label)).toEqual(["4 tabs", "8 tabs", "16 tabs", "32 tabs", "No limit"]);
  });

  it("keep a number that was set elsewhere, in its place", () => {
    expect(countOptions("sleepAfterMinutes", 7).map((o) => o.label)).toEqual(["3 minutes", "5 minutes", "7 minutes", "15 minutes", "30 minutes", "1 hour", "Never"]);
    expect(countOptions("tidyAfterDays", 1)[0]).toEqual({ value: "1", label: "1 day" });
    expect(countOptions("maxLiveTabs", 200).at(-2)).toEqual({ value: "200", label: "200 tabs" });
  });

  it("hold every default, so nothing looks changed at first", () => {
    for (const key of ["sleepAfterMinutes", "tidyAfterDays", "maxLiveTabs"] as const) expect(COUNT_CHOICES[key], key).toContain(TAB_DEFAULTS[key]);
  });
});

describe("the mirror of the Browser's manifest", () => {
  const manifest = JSON.parse(readFileSync(resolve(__dirname, "../../../../../apps/browser/manifest.json"), "utf8")) as { settings: { key: string; type: string; default: unknown; options?: string[] }[] };
  const def = (key: string) => manifest.settings.find((s) => s.key === key);

  it("has every key the card writes, with the same default and kind", () => {
    for (const key of TAB_KEYS) {
      const d = def(key);
      if (!d) throw new Error(`The Browser's manifest has no setting ${key}`);
      expect(d.default, key).toEqual(TAB_DEFAULTS[key]);
      expect(d.type, key).toBe(typeof TAB_DEFAULTS[key] === "string" ? "enum" : typeof TAB_DEFAULTS[key]);
    }
  });

  it("offers the same three strip choices as the Browser", () => {
    expect(STRIP_CHOICES.map((c) => c.value)).toEqual(def("tabStrip")?.options);
  });
});
