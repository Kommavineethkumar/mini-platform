// Widget themes (docs/design/liquid-glass-and-widget-themes.md § 2): the TypeScript side of `normalize_widget_style` in
// crates/mini-contract/src/widgets.rs. The cases are shared: the Rust side runs the same sdk/js/contract/widget-style.cases.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_WIDGET_STYLE, normalizeWidgetStyle, patchWidgetStyle, storableWidgetStyle, widgetPreset, widgetPresetIds, WIDGET_PRESETS, type WidgetStyle,
} from "@mini/types/widgets";

type Case = { name: string; input: unknown; expect: WidgetStyle };
const doc = JSON.parse(readFileSync(new URL("../contract/widget-style.cases.json", import.meta.url), "utf8")) as { presets: string[]; cases: Case[] };

describe("widget style: the cases the Rust side is checked against too", () => {
  it("has the whole table", () => expect(doc.cases.length).toBeGreaterThanOrEqual(20));
  it("names the registry's ids", () => expect(doc.presets).toEqual(widgetPresetIds()));
  for (const c of doc.cases) {
    it(c.name, () => {
      const got = normalizeWidgetStyle(c.input);
      expect(got).toEqual(c.expect);
      expect(normalizeWidgetStyle(got)).toEqual(got); // idempotent
    });
  }
});

describe("widget style: registry and helpers", () => {
  it("ships exactly one preset, glass, with light and dark token maps for the UI to fill", () => {
    expect(WIDGET_PRESETS).toHaveLength(1);
    expect(WIDGET_PRESETS[0]).toMatchObject({ id: "glass", name: "Liquid Glass" });
    expect(typeof WIDGET_PRESETS[0]!.tokens.light).toBe("object");
    expect(typeof WIDGET_PRESETS[0]!.tokens.dark).toBe("object");
  });
  it("an unknown preset id resolves to glass", () => {
    expect(widgetPreset("nope").id).toBe("glass");
    expect(widgetPreset(undefined).id).toBe("glass");
  });
  it("hands out a fresh object each time and the default is not mutated through it", () => {
    const a = normalizeWidgetStyle(undefined);
    a.mode = "dark";
    expect(normalizeWidgetStyle(undefined).mode).toBe("auto");
    expect(DEFAULT_WIDGET_STYLE.mode).toBe("auto");
  });
  it("is not fooled by an inherited property or a hostile JSON document", () => {
    const polluted = Object.create({ mode: "dark", tint: "warn" });
    expect(normalizeWidgetStyle(polluted)).toEqual({ preset: "glass", mode: "auto", split: true });
    const hostile = JSON.parse('{"__proto__":{"mode":"dark"},"mode":"light"}');
    expect(normalizeWidgetStyle(hostile).mode).toBe("light");
    expect(({} as { mode?: string }).mode).toBeUndefined();
  });
  it("stores nothing for the default and the normalized style otherwise", () => {
    expect(storableWidgetStyle(undefined)).toBeUndefined();
    expect(storableWidgetStyle({ mode: "bogus" })).toBeUndefined();
    expect(storableWidgetStyle({ mode: "dark" })).toEqual({ preset: "glass", mode: "dark", split: true });
  });
  it("patches over a style: left-out keys stay, null removes the tint, bad values are repaired", () => {
    const base = { preset: "glass", mode: "dark", tint: "ok", split: false };
    expect(patchWidgetStyle(base, { mode: "light" })).toEqual({ preset: "glass", mode: "light", tint: "ok", split: false });
    expect(patchWidgetStyle(base, { tint: null })).toEqual({ preset: "glass", mode: "dark", split: false });
    expect(patchWidgetStyle(base, { tint: "pink" })).toEqual({ preset: "glass", mode: "dark", split: false });
    expect(patchWidgetStyle(base, { mode: "sepia" }).mode).toBe("auto");
    expect(patchWidgetStyle(undefined, { split: false })).toEqual({ preset: "glass", mode: "auto", split: false });
  });
});
