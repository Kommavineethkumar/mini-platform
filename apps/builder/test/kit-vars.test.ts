// The theme bridge and the prompt name CSS variables; the kit must define every one they rely on,
// or a generated app silently loses its colours. Reads the real ui/kit tokens.css.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { systemPrompt } from "../src/core/app/prompt";
import { BRIDGE_CSS, KIT_OWNED_VARS, KIT_VARS } from "../src/core/app/sanitize";

const tokensCss = readFileSync(new URL("../node_modules/@mini/kit/src/tokens.css", import.meta.url), "utf8");
const defined = new Set([...tokensCss.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const bridged = new Set([...BRIDGE_CSS.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const used = (css: string) => [...new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1] ?? ""))];

describe("kit variables", () => {
  it("every var(--x) in the bridge exists in tokens.css", () => {
    expect(used(BRIDGE_CSS).filter((v) => !defined.has(v))).toEqual([]);
  });

  it("every kit variable the engine relies on exists in tokens.css", () => {
    expect(KIT_VARS.filter((v) => !defined.has(v))).toEqual([]);
  });

  it("every colour name the prompt teaches is either a kit variable or set by the bridge", () => {
    const names = [...new Set([...systemPrompt().matchAll(/(--[a-z][\w-]*)/g)].map((m) => m[1] ?? ""))];
    expect(names.length).toBeGreaterThan(0);
    const owned = new Set<string>(KIT_OWNED_VARS);
    expect(names.filter((n) => !owned.has(n) && !bridged.has(n))).toEqual([]);
  });

  it("does not use --accent-wash anywhere", () => {
    expect(BRIDGE_CSS).not.toContain("--accent-wash");
    expect(systemPrompt()).not.toContain("--accent-wash");
  });
});
