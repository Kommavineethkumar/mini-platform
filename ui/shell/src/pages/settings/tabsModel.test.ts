// Settings › General › Tabs, the pure part: what the card shows from saved settings, and how a typed number is checked.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { STRIP_CHOICES, TAB_DEFAULTS, TAB_KEYS, TAB_LIMITS, checkWhole, tabValues } from "./tabsModel";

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

describe("checkWhole", () => {
  it("takes digits only, not exponent, hex or separator spellings", () => {
    for (const bad of ["1e2", "0x10", "1_0", "+5", "5.0", "1,5", "Infinity"]) {
      expect(checkWhole(bad, 365), bad).toMatchObject({ ok: false });
    }
    expect(checkWhole(" 042 ", 365)).toEqual({ ok: true, value: 42 });
  });

  it("accepts whole numbers from 0 up to the cap", () => {
    expect(checkWhole("7", 365)).toEqual({ ok: true, value: 7 });
    expect(checkWhole(0, 365)).toEqual({ ok: true, value: 0 });
    expect(checkWhole(365, 365)).toEqual({ ok: true, value: 365 });
    expect(checkWhole(" 12 ", 365)).toEqual({ ok: true, value: 12 });
  });

  it("rejects fractions, negatives, text and numbers past the cap, with one plain message", () => {
    for (const raw of ["1.5", "-1", "abc", "366", 1.5, -1, Number.NaN]) {
      expect(checkWhole(raw, 365), String(raw)).toEqual({ ok: false, message: "Enter a whole number from 0 to 365." });
    }
  });

  it("treats an empty field as nothing typed", () => {
    expect(checkWhole("", 365)).toBeUndefined();
    expect(checkWhole("  ", 365)).toBeUndefined();
    expect(checkWhole(null, 365)).toBeUndefined();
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

  it("caps the numbers at sensible limits", () => {
    expect(TAB_LIMITS).toEqual({ sleepAfterMinutes: 1440, tidyAfterDays: 365, maxLiveTabs: 200 });
  });
});
