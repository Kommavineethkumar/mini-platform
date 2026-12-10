import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_LOOK, LOOK_ACCENTS, LOOK_BACKDROPS, LOOK_DENSITIES, LOOK_MESSAGES, LOOK_SIDES, LOOK_WIDTHS, readLook } from "../src/core/look";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { settings: { key: string; options?: string[]; default?: unknown }[] };
const css = readFileSync(new URL("../src/ui/look.css", import.meta.url), "utf8");
const setting = (key: string) => manifest.settings.find((s) => s.key === key);

describe("the Agent's look", () => {
  it("reads as the default when nothing, or something unknown, is set", () => {
    expect(readLook(undefined)).toEqual(DEFAULT_LOOK);
    expect(readLook({ lookAccent: "plaid", lookWidth: 7, lookSide: null })).toEqual(DEFAULT_LOOK);
  });

  it("takes each choice from its setting", () => {
    expect(readLook({ lookBackdrop: "forest", lookAccent: "violet", lookWidth: "wide", lookDensity: "compact", lookMessages: "flat", lookSide: "right" }))
      .toEqual({ backdrop: "forest", accent: "violet", width: "wide", density: "compact", messages: "flat", side: "right" });
  });

  it("offers in Settings exactly the choices the app understands, with the same defaults", () => {
    const pairs: [string, readonly string[], string][] = [
      ["lookBackdrop", LOOK_BACKDROPS, DEFAULT_LOOK.backdrop], ["lookAccent", LOOK_ACCENTS, DEFAULT_LOOK.accent],
      ["lookWidth", LOOK_WIDTHS, DEFAULT_LOOK.width], ["lookDensity", LOOK_DENSITIES, DEFAULT_LOOK.density],
      ["lookMessages", LOOK_MESSAGES, DEFAULT_LOOK.messages], ["lookSide", LOOK_SIDES, DEFAULT_LOOK.side],
    ];
    for (const [key, all, d] of pairs) {
      expect(setting(key)?.options, key).toEqual([...all]);
      expect(setting(key)?.default, key).toBe(d);
    }
  });

  it("styles every choice that is not the default", () => {
    const attrs: [string, readonly string[], string][] = [
      ["accent", LOOK_ACCENTS, DEFAULT_LOOK.accent], ["width", LOOK_WIDTHS, DEFAULT_LOOK.width], ["density", LOOK_DENSITIES, DEFAULT_LOOK.density],
      ["messages", LOOK_MESSAGES, DEFAULT_LOOK.messages], ["side", LOOK_SIDES, DEFAULT_LOOK.side],
    ];
    for (const [attr, all, d] of attrs) for (const v of all) if (v !== d) expect(css, `${attr}=${v}`).toContain(`[data-ag-${attr}="${v}"]`);
  });
});
