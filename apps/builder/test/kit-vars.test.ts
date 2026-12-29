// The theme bridge, the kit, the app's style element and the prompt name CSS variables; something must define every one
// they rely on, or a generated app silently loses its colours or spacing. Reads the real ui/kit tokens.css.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_KIT_CSS } from "../src/core/app/kit";
import { ACCENTS, DEFAULT_STYLE, DENSITIES, LAYOUTS, frameFor, styleCss } from "../src/core/app/look";
import { systemPrompt } from "../src/core/app/prompt";
import { BRIDGE_CSS, KIT_OWNED_VARS, KIT_VARS } from "../src/core/app/sanitize";

const tokensCss = readFileSync(new URL("../node_modules/@mini/kit/src/tokens.css", import.meta.url), "utf8");
const defined = new Set([...tokensCss.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const declaredIn = (css: string) => new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const bridged = declaredIn(BRIDGE_CSS);
const used = (css: string) => [...new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1] ?? ""))];

describe("kit variables", () => {
  it("every var(--x) in the bridge exists in tokens.css", () => {
    expect(used(BRIDGE_CSS).filter((v) => !defined.has(v))).toEqual([]);
  });

  it("every kit variable the engine relies on exists in tokens.css", () => {
    expect(KIT_VARS.filter((v) => !defined.has(v))).toEqual([]);
  });

  it("every colour name the system prompt or a page structure teaches is either a kit variable or set by the bridge", () => {
    const names = [...new Set([...[systemPrompt(), ...LAYOUTS.map((layout) => frameFor({ ...DEFAULT_STYLE, layout }).markup)].join("\n").matchAll(/(--[a-z][\w-]*)/g)].map((m) => m[1] ?? ""))];
    const owned = new Set<string>(KIT_OWNED_VARS);
    // The kit's own: its tones, the ones the soft look makes from the app's colour, and how full a .meter-bar is, which the app sets.
    const kits = new Set([...declaredIn(APP_KIT_CSS), ...declaredIn(styleCss({ ...DEFAULT_STYLE, soft: true })), "--v"]);
    expect(names.filter((n) => !owned.has(n) && !bridged.has(n) && !kits.has(n))).toEqual([]);
  });

  it("every variable the kit reads is declared by the kit, every style, the bridge or tokens.css", () => {
    const styles = ACCENTS.flatMap((accent) => DENSITIES.map((density) => styleCss({ ...DEFAULT_STYLE, soft: true as const, accent, density })));
    for (const css of styles) {
      const known = new Set([...declaredIn(APP_KIT_CSS), ...declaredIn(css), ...bridged, ...defined, "--v", "--mini-saves"]);
      expect(used(APP_KIT_CSS).filter((v) => !known.has(v))).toEqual([]);
    }
  });

  it("does not use --accent-wash anywhere", () => {
    expect(BRIDGE_CSS).not.toContain("--accent-wash");
    expect(systemPrompt()).not.toContain("--accent-wash");
  });
});
