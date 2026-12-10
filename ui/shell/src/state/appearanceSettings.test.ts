// @vitest-environment happy-dom
// The appearance registry (state/appearanceSettings.ts): the records are sound, the types they give are the exact unions,
// the JSON Schema says what the records say, and index.html's pre-paint script, which cannot import the registry, reads
// the same keys, takes the same values, has the same defaults and writes the same attributes.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from "vitest";
import { must } from "../testSupport";
import { ACCENTS, ACCENT_KEY, TRANSPARENCY_LS, accentPref, isTransparency, transparencyFromSettings } from "./appearance";
import {
  APPEARANCE, APPEARANCE_SETTINGS, appearanceSchema,
  type Accent, type ColorFilter, type Contrast, type Density, type Targets, type Transparency, type WindowBackdrop,
} from "./appearanceSettings";
import type { Signal } from "@preact/signals";

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../index.html"), "utf8");
const head = must([...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])[0]); // the one in <head>
/** Run index.html's head script as the browser would. */
const runHead = (): void => { new Function(head)(); };
const dataAttrs = (): Record<string, string> => Object.fromEntries([...document.documentElement.attributes].filter((a) => a.name.startsWith("data-")).map((a) => [a.name, a.value]));
function reset(): void {
  for (const a of [...document.documentElement.attributes]) document.documentElement.removeAttribute(a.name);
  localStorage.clear();
}
beforeEach(reset);
afterEach(reset);

const uniq = (xs: readonly (string | null)[]) => new Set(xs).size === xs.length;

describe("the appearance registry", () => {
  it("uses each settings key, device copy and attribute once", () => {
    expect(uniq(APPEARANCE_SETTINGS.map((s) => s.key))).toBe(true);
    expect(uniq(APPEARANCE_SETTINGS.map((s) => s.ls))).toBe(true);
    expect(uniq(APPEARANCE_SETTINGS.map((s) => s.attr).filter((a) => a !== null))).toBe(true);
    for (const s of APPEARANCE_SETTINGS) {
      expect(s.key).toMatch(/^appearance\.[a-zA-Z]+$/);
      expect(s.ls).toMatch(/^mini\.[a-zA-Z]+$/);
    }
  });

  it("has a default that is one of the values, and no value twice", () => {
    for (const s of APPEARANCE_SETTINGS) {
      expect(s.values, s.key).toContain(s.default);
      expect(uniq(s.values), s.key).toBe(true);
    }
  });

  it("can only pre-paint a setting that has an attribute", () => {
    for (const s of APPEARANCE_SETTINGS) if (s.prePaint) expect(s.attr, s.key).not.toBeNull();
  });

  it("validates and reads every value, flat or nested, and nothing else", () => {
    for (const s of APPEARANCE_SETTINGS) {
      const child = s.key.slice("appearance.".length);
      for (const v of s.values) {
        expect(s.is(v), `${s.key} ${v}`).toBe(true);
        expect(s.fromSettings({ [s.key]: v })).toBe(v);
        expect(s.fromSettings({ appearance: { [child]: v } })).toBe(v);
      }
      for (const junk of ["nope", "", 7, null, undefined, [s.default], { v: s.default }]) {
        expect(s.is(junk), `${s.key} ${String(junk)}`).toBe(false);
        expect(s.fromSettings({ [s.key]: junk })).toBeNull();
      }
      expect(s.fromSettings(null)).toBeNull();
      expect(s.fromSettings([])).toBeNull();
      // The flat key wins; an invalid one falls through to the nested one.
      expect(s.fromSettings({ [s.key]: "nope", appearance: { [child]: s.default } })).toBe(s.default);
    }
  });

  it("has a colour row for every accent, in the registry's order", () => {
    expect(ACCENTS.map((a) => a.id)).toEqual([...APPEARANCE.accent.values]);
  });

  it("gives each setting its exact union, and appearance.ts the names it always exported", () => {
    expectTypeOf<Accent>().toEqualTypeOf<"system" | "blue" | "violet" | "pink" | "red" | "orange" | "green" | "graphite">();
    expectTypeOf<Density>().toEqualTypeOf<"comfortable" | "compact">();
    expectTypeOf<Transparency>().toEqualTypeOf<"system" | "reduced" | "full">();
    expectTypeOf<WindowBackdrop>().toEqualTypeOf<"none" | "mica" | "acrylic">();
    expectTypeOf<Contrast>().toEqualTypeOf<"system" | "more">();
    expectTypeOf<Targets>().toEqualTypeOf<"default" | "large">();
    expectTypeOf<ColorFilter>().toEqualTypeOf<"none" | "greyscale">();
    expectTypeOf(ACCENT_KEY).toEqualTypeOf<"appearance.accent">();
    expectTypeOf(TRANSPARENCY_LS).toEqualTypeOf<"mini.transparency">();
    expectTypeOf(accentPref).toEqualTypeOf<Signal<Accent>>();
    expectTypeOf(isTransparency).toEqualTypeOf<(v: unknown) => v is Transparency>();
    expectTypeOf(transparencyFromSettings).toEqualTypeOf<(s: unknown) => Transparency | null>();
    expect(ACCENT_KEY).toBe("appearance.accent");
    expect(TRANSPARENCY_LS).toBe("mini.transparency");
  });
});

describe("the appearance settings as a JSON Schema", () => {
  const schema = appearanceSchema();

  it("is a draft 2020-12 object schema that lets the other core settings through", () => {
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(true);
    expect(JSON.parse(JSON.stringify(schema))).toEqual(schema);
  });

  it("has one string enum per setting, with its values, default and description", () => {
    expect(Object.keys(schema.properties)).toEqual(APPEARANCE_SETTINGS.map((s) => s.key));
    for (const s of APPEARANCE_SETTINGS) {
      const p = must(schema.properties[s.key]);
      expect(p.type).toBe("string");
      expect(p.enum).toEqual([...s.values]);
      expect(p.default).toBe(s.default);
      expect(p.enum).toContain(p.default);
      expect(p.description.startsWith(s.description)).toBe(true);
    }
  });

  it("says where a setting applies when that is not everywhere", () => {
    expect(must(schema.properties["appearance.backdrop"]).description).toMatch(/Only on Windows\.$/);
    expect(must(schema.properties["appearance.accent"]).description).not.toMatch(/Only on/);
  });

  it("uses only keywords every validator knows", () => {
    const known = ["type", "enum", "default", "description"];
    for (const p of Object.values(schema.properties)) expect(Object.keys(p).every((k) => known.includes(k))).toBe(true);
  });
});

describe("index.html's pre-paint agrees with the registry", () => {
  // Read by the head script and kept elsewhere: the theme (state/store.ts), the pack (state/themePack.ts), the glass look (state/glass.ts).
  const OTHER_KEYS = ["mini.theme", "mini.themePack", "mini.packBoot", "mini.material"];
  const OTHER_ATTRS = ["data-material"];
  const painted = APPEARANCE_SETTINGS.filter((s) => s.prePaint);
  const unpainted = APPEARANCE_SETTINGS.filter((s) => !s.prePaint);

  it("reads the device copy of every pre-painted setting and of no other", () => {
    const read = [...head.matchAll(/localStorage\.getItem\("([^"]+)"\)/g)].map((m) => must(m[1])).filter((k) => !OTHER_KEYS.includes(k));
    expect(read.sort()).toEqual(painted.map((s) => s.ls).sort());
  });

  it("writes the attribute of every pre-painted setting and no other", () => {
    const written = [...head.matchAll(/setAttribute\("([^"]+)"/g)].map((m) => must(m[1])).filter((a) => !OTHER_ATTRS.includes(a));
    expect(written.sort()).toEqual(painted.map((s) => must(s.attr)).sort());
  });

  it("with nothing stored, writes nothing: its defaults are the registry's", () => {
    runHead();
    expect(dataAttrs()).toEqual({});
  });

  const stored = painted.flatMap((s) => [...s.values, "nope", 7, null].map((v) => ({ s, v })));
  it.each(stored)("$s.ls = $v: the attribute the bundle would write", ({ s, v }) => {
    localStorage.setItem(s.ls, JSON.stringify(v));
    runHead();
    expect(dataAttrs()).toEqual(s.is(v) && v !== s.default ? { [must(s.attr)]: v } : {});
  });

  it("takes every pre-painted setting at once", () => {
    const want: Record<string, string> = {};
    for (const s of painted) {
      const v = must(s.values.find((x) => x !== s.default));
      localStorage.setItem(s.ls, JSON.stringify(v));
      want[must(s.attr)] = v;
    }
    runHead();
    expect(dataAttrs()).toEqual(want);
  });

  it("leaves a setting that is not pre-painted alone", () => {
    for (const s of unpainted) for (const v of s.values) {
      reset();
      localStorage.setItem(s.ls, JSON.stringify(v));
      runHead();
      expect(dataAttrs(), `${s.ls} ${v}`).toEqual({});
    }
  });
});
